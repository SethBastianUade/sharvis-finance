// Thin fetch wrapper: JSON in/out, same-origin cookie, errors thrown as {status, error}. A 401 anywhere sends the app to Login.
import { cacheKey, CACHE_PREFIX, fitsCache, foreignKeys, isCacheable, isEditing, isFresh, type Latest, staleThenable, trackLatest } from "../shared/clientCache";
export type Currency = "ARS" | "USD";
export interface Account {
  id: number;
  name: string;
  kind: string;
  bucket: string | null;
  currency: Currency;
  closingDay: number | null;
  closingWeekday: number | null;
  dueOffsetDays: number | null;
  paysFromAccountId: number | null;
  active: boolean;
}
export interface Statement { month: string; closingDate: string; dueDate: string; overridden: boolean }
export interface Group { id: number; name: string; essential: boolean }
export interface Concept { id: number; name: string; groupId: number; kind: "gasto" | "ingreso" | "reintegro"; active: boolean; appliesNextMonth: boolean; accountIds: number[] }
export interface GroupTotal { groupId: number; name: string; essential: boolean; myShareCents: number; cashCents: number }
export interface Summary {
  month: string;
  today: string;
  /** The user has recorded at least one gasto or ingreso; until then Inicio shows the first steps. */
  started: boolean;
  kpis: {
    disponibleCents: number;
    invertidoCents: number;
    prestadoCents: number;
    gastoCents: number;
    gastoPrevCents: number;
    gastoChangeBp: number | null;
    gastoRealChangeBp: number | null;
    consumisteCents: number;
    consumoChangeBp: number | null;
    consumoRealChangeBp: number | null;
    cpi: { pctBp: number; kind: "real" | "rem" } | null;
    ingresosCents: number;
    finDeMes: { cents: number; kind: "real" | "proyectado" };
    inflationAdjust: InflationAdjust;
    /** Some amount of this month was inflated by the user's setting. */
    adjusted: boolean;
    /** Current month only: month-to-date against the previous month to the same day. */
    toDate: null | {
      day: string; prevDay: string;
      consumisteCents: number; consumistePrevCents: number;
      gastoCents: number; gastoPrevCents: number;
    };
  };
  summary: {
    ingresosCents: number;
    reintegrosCents: number;
    consumisteCents: number;
    gastosMyShareCents: number;
    gastosCashCents: number;
    essentialMyShareCents: number;
    groups: GroupTotal[];
    netCents: number;
  };
}
/** Each month on its own: what comes in, what goes out (card dues apart) and what is left that month. Not cumulative. */
export interface Projection {
  months: {
    month: string; ingresosCents: number; egresosCents: number; cardDuesCents: number; netCents: number; negative: boolean;
    /** What inflating recurring amounts added to the net (0 when off); `inflationMissing`: a month had no data. */
    inflationDeltaCents: number; inflationMissing: boolean;
  }[];
  inflationAdjust: InflationAdjust;
}
/** "Te alcanza" (GET /runway): scenario A month by month, and coverage with no income (scenario B). */
export interface Runway {
  today: string;
  closedMonths: string[];
  inflationAdjust: InflationAdjust;
  disponibleCents: number;
  levelCents: number;
  months: { month: string; ingresosCents: number; cuotasCents: number; essentialCents: number; balanceCents: number }[];
  runsOutMonth: string | null;
  coverageMonths: number | null;
  coverageDate: string | null;
}
export type InflationAdjust = "none" | "gastos" | "ingresos" | "ambos";
export interface Balances {
  accounts: { id: number; name: string; kind: string; bucket: string | null; currency: Currency; balanceCents: number; investedCents?: number; /** Invertido only: cash without positions, in the account's currency. */ cashCents?: number }[];
  cards: { id: number; name: string; debtCents: number; nextDueDate: string | null; nextDueCents: number; paysFromAccountId: number | null }[];
  buckets: { disponible: number; invertido: number; prestado: number };
  totalDisponibleCents: number;
  cardsPendingCents: number;
  availableAfterCardsCents: number;
}
export interface InflationState {
  source: string;
  checkedAt: string | null;
  error: string | null;
  rows: { month: string; kind: "real" | "rem"; pctBp: number; source: "bcra" | "manual" }[];
}
export interface Movement {
  id: number;
  kind: "gasto" | "ingreso" | "transfer" | "ajuste";
  status: "real" | "previsto";
  date: string;
  cashDate: string;
  accountId: number;
  accountName: string;
  toAccountId: number | null;
  toAccountName: string | null;
  conceptId: number | null;
  conceptName: string | null;
  groupName: string | null;
  amountCents: number;
  myShareCents: number | null;
  currency: Currency;
  /** Card purchase made in dollars: the USD amount (cents) behind amountCents, and the rate it was valued at. */
  origCurrency?: "USD" | null;
  origAmountCents?: number | null;
  fxRateE6?: number | null;
  seriesId: number | null;
  seriesIndex: number | null;
  seriesTotal: number | null;
  seriesKind: "cuotas" | "repeticion" | null;
  note: string | null;
  source: string;
}

/** Agenda: a stored row (id) or a virtual occurrence of a monthly series (id null). */
export interface AgendaRow {
  id: number | null;
  kind: Movement["kind"];
  status: "real" | "previsto";
  date: string;
  cashDate: string;
  accountId: number;
  toAccountId: number | null;
  amountCents: number;
  myShareCents: number | null;
  currency: Currency;
  origCurrency?: "USD" | null;
  origAmountCents?: number | null;
  seriesId: number | null;
  seriesIndex: number | null;
  seriesTotal: number | null;
  seriesKind: "cuotas" | "repeticion" | null;
  conceptId: number | null;
  conceptName: string | null;
  groupName: string | null;
  note: string | null;
  virtual?: true;
  /** Set on a pending stored row whose omission cannot be undone. */
  skipFinal?: true;
  /** Set when the amount was inflated by the user's setting: the amount before. */
  nominalCents?: number;
  inflationMissing?: boolean;
}
export interface Line {
  key: string;
  type: "statement" | "movement";
  cashDate: string;
  accountId: number;
  rows: AgendaRow[];
  effectCents: number;
  pendingCents: number;
  pending: boolean;
  overdue: boolean;
  /** Confirmed ahead of its date (real, dated after today). */
  early: boolean;
  /** Card statements: what is still unpaid, and whether it is fully paid. */
  outstandingCents?: number;
  totalCents?: number;
  paid?: boolean;
}
export interface Due {
  today: string;
  until: string;
  openingCents: number;
  overdue: Line[];
  pendienteCents: number;
  days: { date: string; lines: Line[]; balanceCents: number }[];
  firstNegative: string | null;
  endCents: number;
  /** Omitted months of monthly series that can still be undone. */
  skipped: Skipped[];
}
export interface History {
  month: string;
  from: string;
  until: string;
  openingCents: number;
  days: Due["days"];
  inCents: number;
  outCents: number;
  endCents: number;
}
export interface SkipRef { seriesId: number; seriesIndex: number }
export interface Skipped extends SkipRef { date: string; cashDate: string; conceptName: string | null; note: string | null; amountCents: number; kind: Movement["kind"] }
export interface Weeks {
  month: string;
  today: string;
  openingCents: number;
  blocks: { from: string; to: string; inCents: number; outCents: number; pendingCents: number; endCents: number; lines: Line[] }[];
}

export class ApiError extends Error {
  constructor(public status: number, public error: string) {
    super(error);
  }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);
let onRetry = () => {};
export const setRetryHandler = (fn: () => void) => (onRetry = fn);
let onStale = (_stale: boolean) => {};
/** Told when a cached screen could not be refreshed (true), or a later fetch or write made that moot (false). */
export const setStaleHandler = (fn: (stale: boolean) => void) => (onStale = fn);
let refreshes = 0;
let failedAt = 0; // only a request started after the last failure clears the notice, not a sibling of the failed one
const failed = new Set<string>(); // endpoints: opening some other uncached detail must not hide the notice
/** Re-mounts the current screen, so it fetches again. */
export const retry = () => onRetry();

// Stale-while-revalidate for GETs, persisted in localStorage per user: a hit answers at once and refetches in the
// background; if the data changed, the handlers of the original call run again with the fresh data (in place, no
// re-mount: see staleThenable). Any
// successful write, logout or 401 drops everything, so a saved change is never hidden behind stale data.
let cacheUser: number | null = null;
let epoch = 0; // bumped on every clear: a response that started before it must not repopulate the cache
const storageKeys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!);
function clearCache() {
  epoch++;
  onStale(false); // what is fetched from here on is fresh
  try {
    storageKeys().filter((k) => k.startsWith(CACHE_PREFIX)).forEach((k) => localStorage.removeItem(k));
  } catch { /* private mode: nothing was stored */ }
}
function setCacheUser(id: number) {
  cacheUser = id;
  try {
    foreignKeys(storageKeys(), id).forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}
function readCache(key: string): { v: unknown } | null {
  try {
    const raw = localStorage.getItem(key);
    const e = raw ? JSON.parse(raw) : null;
    if (e && isFresh(e.t, Date.now()) && "v" in e) return { v: e.v };
    if (raw) localStorage.removeItem(key);
  } catch { /* corrupt or unavailable: go to the network */ }
  return null;
}
function writeCache(key: string, json: string) {
  if (!fitsCache(json)) return;
  try {
    localStorage.setItem(key, `{"t":${Date.now()},"v":${json}}`);
  } catch { /* quota: skip */ }
}

async function request<T>(path: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  // A body cut off by a navigation must fail, not turn into {} and get cached.
  const data = await res.json().catch((e) => {
    if (res.ok) throw e;
    return {};
  });
  if (!res.ok) {
    if (res.status === 401) {
      cacheUser = null;
      clearCache();
      // A wrong password on /login or /password is a 401 too, but there the session is still fine.
      if (path !== "/login" && path !== "/password") onUnauthorized();
    }
    // Never show a bare HTTP code: a server error without a message gets a plain sentence.
    const msg = (data as { error?: string }).error ?? (res.status >= 500 ? "Algo falló en el servidor. Probá de nuevo en un rato." : "No se pudo completar. Probá de nuevo.");
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

async function write<T>(path: string, method: string, body?: unknown): Promise<T> {
  const data = await request<T>(path, method, body);
  if (path === "/logout") cacheUser = null;
  clearCache();
  return data;
}

// Not async: that would wrap the staleThenable in a promise that settles once, and no screen would see the refresh.
export function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const method = init?.method ?? "GET";
  if (method !== "GET") return write<T>(path, method, init?.body);
  const user = cacheUser;
  const key = user !== null && isCacheable(method, path) ? cacheKey(user, path) : null;
  const hit = key ? readCache(key) : null;
  const ep = epoch;
  const fetched = request<T>(path, method).then((data) => {
    if (path === "/me") setCacheUser((data as unknown as { id: number }).id);
    else if (key && ep === epoch && user === cacheUser) writeCache(key, JSON.stringify(data));
    return data;
  });
  const endpoint = path.split("?")[0]!;
  const started = ++refreshes;
  if (!hit) {
    fetched.then(() => ep === epoch && started > failedAt && failed.has(endpoint) && onStale(false), () => {});
    return trackLatest(fetched, latest);
  }
  const at = location.pathname + location.search;
  const screen = location.pathname; // not the query: Gastos rewrites ?month= on the same screen
  // A 401 or a write bumps the epoch, so neither shows the notice.
  fetched.then(
    () => ep === epoch && started > failedAt && onStale(false),
    () => {
      if (ep !== epoch || screen !== location.pathname) return;
      failedAt = refreshes;
      failed.add(endpoint);
      onStale(true);
    },
  );
  // Same screen still open and not mid-edit (a form or sheet would be clobbered; the cache already holds the fresh
  // data for the next visit). Changed responses are applied together, 100 ms after the first, so the screen settles once.
  return staleThenable(hit.v as T, fetched, () => ep === epoch && at === location.pathname + location.search && !isEditing(location.pathname, document.activeElement?.tagName, !!document.querySelector("dialog[open]")), (run) => {
    pending.push(run);
    flushTimer ??= setTimeout(() => ((flushTimer = undefined), pending.splice(0).forEach((f) => f())), 100);
  }, latest);
}
const latest: Latest = new WeakMap();
let flushTimer: ReturnType<typeof setTimeout> | undefined;
const pending: (() => void)[] = [];

export const unskip = (k: SkipRef) => api<{ deleted: number }>(`/agenda/skip?seriesId=${k.seriesId}&seriesIndex=${k.seriesIndex}`, { method: "DELETE" });

export const errText = (e: unknown) => (e instanceof ApiError ? e.error : "No se pudo conectar con el servidor");

export type PositionType = "cedear" | "accion" | "letra" | "bono" | "cripto" | "otro";
export interface InvPosition {
  id: number; accountId: number; accountName: string; type: PositionType; ticker: string; currency: Currency;
  quantityE8: number; avgPriceE6: number; refPriceE6: number | null; refDate: string | null;
  priceMode: "auto" | "manual"; manualPriceE6: number | null; bookedCents: number | null;
  priceE6: number | null; priceFrom: "auto" | "manual" | null; priceAsOf: string | null;
  valueCents: number | null; costCents: number | null; resultCents: number | null; resultBp: number | null; refBp: number | null;
}
export interface Investments {
  positions: InvPosition[];
  accounts: { id: number; name: string; currency: Currency; active: boolean; cashCents: number; totalCents: number }[];
  totalCents: number;
  totalUsdCents: number | null;
  mep: { priceE6: number; fetchedAt: string } | null;
  checkedAt: string | null;
  error: string | null;
  sources: string;
}

/** GET /fx/oficial: the official dollar (retail sell), ARS per USD. */
export interface FxRate { rate: number; rateE6: number; date: string; source: string }

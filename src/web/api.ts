// Thin fetch wrapper: JSON in/out, same-origin cookie, errors thrown as {status, error}. A 401 anywhere sends the app to Login.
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
export interface Concept { id: number; name: string; groupId: number; kind: "gasto" | "ingreso" | "reintegro"; active: boolean }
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
  amountCents: number;
  myShareCents: number | null;
  currency: Currency;
  seriesId: number | null;
  seriesIndex: number | null;
  seriesTotal: number | null;
  seriesKind: "cuotas" | "repeticion" | null;
  note: string | null;
  source: string;
}

export class ApiError extends Error {
  constructor(public status: number, public error: string) {
    super(error);
  }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init?.method ?? "GET",
    credentials: "same-origin",
    headers: init?.body !== undefined ? { "content-type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== "/login") onUnauthorized();
    throw new ApiError(res.status, (data as { error?: string }).error ?? `Error ${res.status}`);
  }
  return data as T;
}

export const errText = (e: unknown) => (e instanceof ApiError ? e.error : "No se pudo conectar con el servidor");

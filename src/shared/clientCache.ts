// Pure rules of the browser-side GET cache (src/web/api.ts does the localStorage I/O).
export const CACHE_PREFIX = "sharvis:cache:";
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_ENTRY_CHARS = 200_000;
/** Auth endpoints never get cached. */
const NEVER = new Set(["/login", "/logout", "/password", "/me"]);

export const cacheKey = (userId: number, path: string) => `${CACHE_PREFIX}${userId}:${path}`;
export const userPrefix = (userId: number) => `${CACHE_PREFIX}${userId}:`;
export const isCacheable = (method: string, path: string) => method === "GET" && !NEVER.has(path.split("?")[0]!);
export const isFresh = (t: unknown, now: number) => typeof t === "number" && t <= now && now - t < MAX_AGE_MS;
export const fitsCache = (json: string) => json.length <= MAX_ENTRY_CHARS;
/** Keys of other users (or of nobody) that must go when `userId` logs in. */
export const foreignKeys = (keys: string[], userId: number) => keys.filter((k) => k.startsWith(CACHE_PREFIX) && !k.startsWith(userPrefix(userId)));
/** The user is mid-edit (form route, a field focused or a sheet open): a refresh must not re-mount the screen. */
export const isEditing = (pathname: string, activeTag: string | undefined, dialogOpen: boolean) =>
  dialogOpen || pathname.startsWith("/cargar") || ["INPUT", "TEXTAREA", "SELECT"].includes(activeTag ?? "");

/**
 * A cache hit: a promise that answers `cached` now and, when the background refetch really differs, calls every
 * handler given to `then` once more with the fresh data (so the screen's own setState runs again, no re-mount).
 * Handlers run through `defer` so several changed responses can settle in one paint; `canNotify` is checked then.
 */
export function staleThenable<T>(cached: T, fetched: Promise<T>, canNotify: () => boolean, defer: (run: () => void) => void): Promise<T> {
  const p = Promise.resolve(cached);
  const then = p.then.bind(p);
  const changed = fetched.then((d) => (JSON.stringify(d) !== JSON.stringify(cached) ? { d } : null), () => null); // failed refresh: keep what is shown
  p.then = ((ok?: (v: T) => unknown, err?: (e: unknown) => unknown) => {
    if (ok) void changed.then((c) => c && defer(() => canNotify() && void ok(c.d)));
    return then(ok, err);
  }) as typeof p.then;
  return p;
}

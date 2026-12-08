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

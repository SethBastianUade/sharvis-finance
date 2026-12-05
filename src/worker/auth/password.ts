// Password and token hashing with WebCrypto only, so the same code runs in the Worker and in the Node set-password script.

// Fits the Workers free plan's 10 ms CPU budget (≈7 ms measured locally); the pepper and a long passphrase make up for it.
export const PBKDF2_ITERATIONS = 50_000;

const enc = new TextEncoder();

const toB64 = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function randomB64(bytes = 16): string {
  return toB64(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function hashPassword(password: string, saltB64: string, iterations: number, pepper: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password + pepper), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fromB64(saltB64), iterations }, key, 256);
  return toB64(bits);
}

/** Compares without leaking where the first difference is. */
export function constantTimeEqual(a: string, b: string): boolean {
  const x = enc.encode(a), y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export async function verifyPassword(
  password: string,
  stored: { passwordHash: string; salt: string; iterations: number },
  pepper: string,
): Promise<boolean> {
  return constantTimeEqual(await hashPassword(password, stored.salt, stored.iterations, pepper), stored.passwordHash);
}

/** Session tokens are random; only their SHA-256 is stored, so a leaked table cannot be replayed as cookies. */
export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function newSessionToken(): string {
  return randomB64(32).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

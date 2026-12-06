// POST /api/password on the real Hono app over the real migrations.
import type { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { hashPassword, sha256Hex } from "../src/worker/auth/password";
import { app } from "../src/worker/index";
import { d1, migratedDb } from "./d1-shim";

let db: DatabaseSync;
const env = () => ({ DB: d1(db), AUTH_PEPPER: "pepper" });
const OLD = "old-password-123";
const NEW = "new-password-456";
const SALT = "AAAAAAAAAAAAAAAAAAAAAA==";

const call = async (token: string | null, path: string, body: unknown) => {
  const res = await app.request(
    `http://app.test/api${path}`,
    { method: "POST", headers: { "content-type": "application/json", ...(token ? { cookie: `sid=${token}` } : {}) }, body: JSON.stringify(body) },
    env(),
  );
  return { status: res.status, body: (await res.json()) as any };
};
const change = (currentPassword: string, newPassword: string, token = "here") => call(token, "/password", { currentPassword, newPassword });
const failures = () => (db.prepare("SELECT count(*) AS n FROM login_attempts WHERE success = 0 AND email = 'u@x.test'").get() as { n: number }).n;
const sessionsLeft = () => (db.prepare("SELECT token_hash FROM sessions ORDER BY token_hash").all() as { token_hash: string }[]).map((r) => r.token_hash);

describe("change password", () => {
  beforeEach(async () => {
    db = migratedDb();
    db.prepare("INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (1, 'u@x.test', ?, ?, 1000)").run(await hashPassword(OLD, SALT, 1000, "pepper"), SALT);
    db.prepare("INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (2, 'other@x.test', 'h', ?, 1)").run(SALT);
    for (const [token, user] of [["here", 1], ["phone", 1], ["laptop", 1], ["someone-else", 2]] as const) {
      db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, '2999-01-01T00:00:00Z')").run(await sha256Hex(token), user);
    }
  });

  it("needs a session", async () => {
    expect((await change(OLD, NEW, "nope")).status).toBe(401);
  });

  it("rejects a wrong current password with 401 and records the attempt", async () => {
    const r = await change("not-the-password", NEW);
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/actual/);
    expect(failures()).toBe(1);
    expect(sessionsLeft()).toHaveLength(4); // nothing else changed
  });

  it("rejects a short or unchanged new password with 400", async () => {
    expect((await change(OLD, "short")).status).toBe(400);
    expect((await change(OLD, OLD)).status).toBe(400);
    expect(failures()).toBe(0);
  });

  it("changes the hash with a new salt, so only the new password logs in", async () => {
    const r = await change(OLD, NEW);
    expect(r).toEqual({ status: 200, body: { ok: true } });
    const row = db.prepare("SELECT password_hash, salt, iterations FROM users WHERE id = 1").get() as { password_hash: string; salt: string; iterations: number };
    expect(row.salt).not.toBe(SALT);
    expect(row.iterations).toBe(50_000);
    expect((await call(null, "/login", { email: "u@x.test", password: OLD })).status).toBe(401);
    expect((await call(null, "/login", { email: "u@x.test", password: NEW })).status).toBe(200);
  });

  it("logs out the user's other sessions and keeps this one and other users'", async () => {
    await change(OLD, NEW);
    expect(sessionsLeft()).toEqual([await sha256Hex("here"), await sha256Hex("someone-else")].sort());
    expect((await call("here", "/logout", {})).status).toBe(200);
  });

  it("returns 429 after 5 wrong current passwords in 15 minutes, even with the right one", async () => {
    for (let i = 0; i < 5; i++) expect((await change("wrong-guess", NEW)).status).toBe(401);
    expect((await change(OLD, NEW)).status).toBe(429);
    expect((await call(null, "/login", { email: "u@x.test", password: OLD })).status).toBe(429); // shared with login
  });
});

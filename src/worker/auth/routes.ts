import { and, eq, gt, gte, lt, sql } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { loginAttempts, sessions, users } from "../db/schema";
import { db, type AppEnv } from "../env";
import { hashPassword, newSessionToken, PBKDF2_ITERATIONS, sha256Hex, verifyPassword } from "./password";

const COOKIE = "sid";
const SESSION_DAYS = 30;
const MAX_FAILS = 5;
const FAIL_WINDOW_MIN = 15;

const isoIn = (ms: number) => new Date(Date.now() + ms).toISOString().slice(0, 19) + "Z";
const DAY = 86_400_000;

export const auth = new Hono<AppEnv>();

const loginBody = z.object({ email: z.string().trim().toLowerCase().email().max(200), password: z.string().min(1).max(500) });

auth.post("/login", async (c) => {
  const parsed = loginBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Email y contraseña requeridos" }, 400);
  const d = db(c);
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  const since = isoIn(-FAIL_WINDOW_MIN * 60_000);

  // Failures are counted per email and per IP: guessing one account's password is capped, and so is one client
  // trying many accounts, while a tester's typos never lock the owner out.
  const email = parsed.data.email;
  const fails = await d
    .select({
      byEmail: sql<number>`coalesce(sum(${loginAttempts.email} = ${email}), 0)`,
      byIp: sql<number>`coalesce(sum(${loginAttempts.ip} = ${ip}), 0)`,
    })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.success, false), gte(loginAttempts.attemptedAt, since)))
    .get();
  if (Math.max(fails?.byEmail ?? 0, fails?.byIp ?? 0) >= MAX_FAILS) {
    return c.json({ error: `Demasiados intentos. Probá en ${FAIL_WINDOW_MIN} minutos.` }, 429);
  }

  const user = await d.select().from(users).where(eq(users.email, email)).get();
  // Hash even when the email is unknown, so response time does not reveal which emails exist.
  const ok = user
    ? await verifyPassword(parsed.data.password, user, c.env.AUTH_PEPPER)
    : (await hashPassword(parsed.data.password, "AAAAAAAAAAAAAAAAAAAAAA==", PBKDF2_ITERATIONS, c.env.AUTH_PEPPER), false);
  if (!ok || !user) {
    await d.insert(loginAttempts).values({ ip, email, success: false });
    return c.json({ error: "Email o contraseña incorrectos" }, 401);
  }

  const token = newSessionToken();
  await d.batch([
    d.insert(sessions).values({
      tokenHash: await sha256Hex(token),
      userId: user.id,
      expiresAt: isoIn(SESSION_DAYS * DAY),
      userAgent: c.req.header("user-agent")?.slice(0, 200) ?? null,
    }),
    d.insert(loginAttempts).values({ ip, email, success: true }),
    // Housekeeping so these tables never grow: expired sessions and attempts older than a day.
    d.delete(sessions).where(lt(sessions.expiresAt, isoIn(0))),
    d.delete(loginAttempts).where(lt(loginAttempts.attemptedAt, isoIn(-DAY))),
  ]);
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "Strict",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
  return c.json({ email: user.email });
});

auth.post("/logout", async (c) => {
  const token = getCookie(c, COOKIE);
  if (token) await db(c).delete(sessions).where(eq(sessions.tokenHash, await sha256Hex(token)));
  deleteCookie(c, COOKIE, { path: "/", secure: true });
  return c.json({ ok: true });
});

/** Rejects requests without a live session. Extends the session at most once a day, so writes stay rare. */
export const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, COOKIE);
  if (!token) return c.json({ error: "No autenticado" }, 401);
  const d = db(c);
  const hash = await sha256Hex(token);
  const row = await d
    .select({ userId: sessions.userId, expiresAt: sessions.expiresAt, email: users.email })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hash), gt(sessions.expiresAt, isoIn(0))))
    .get();
  if (!row) return c.json({ error: "No autenticado" }, 401);
  if (row.expiresAt < isoIn((SESSION_DAYS - 1) * DAY)) {
    await d.update(sessions).set({ expiresAt: isoIn(SESSION_DAYS * DAY) }).where(eq(sessions.tokenHash, hash));
  }
  c.set("user", { id: row.userId, email: row.email });
  await next();
};

auth.get("/me", (c) => c.json(c.get("user")));

import { asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { ACCOUNT_KINDS, accounts as t, BUCKETS, CURRENCIES } from "../db/schema";
import { db, type AppEnv } from "../env";
import { fail, idParam, parseBody } from "../http";

const cols = {
  id: t.id, name: t.name, kind: t.kind, bucket: t.bucket, currency: t.currency,
  closingDay: t.closingDay, dueDay: t.dueDay, paysFromAccountId: t.paysFromAccountId, active: t.active,
};
const day = z.number().int().min(1).max(31).nullable();
// The card-vs-bucket shape is enforced by the accounts_card_shape CHECK; its failure maps to a readable 400.
const body = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(ACCOUNT_KINDS),
  bucket: z.enum(BUCKETS).nullable().optional(),
  currency: z.enum(CURRENCIES).optional(),
  closingDay: day.optional(),
  dueDay: day.optional(),
  paysFromAccountId: z.number().int().positive().nullable().optional(),
});
const patch = body.partial().extend({ active: z.boolean().optional() });

/** A card is paid from a real active account, never from another card (that would hide where the money leaves). */
async function checkPayer(c: Parameters<typeof db>[0], paysFromAccountId: number | null | undefined) {
  if (paysFromAccountId == null) return;
  const payer = await db(c).select({ kind: t.kind, active: t.active }).from(t).where(eq(t.id, paysFromAccountId)).get();
  if (!payer || !payer.active || payer.kind === "tarjeta") throw fail(400, "La cuenta de pago tiene que ser una cuenta activa que no sea tarjeta");
}

export const accounts = new Hono<AppEnv>()
  .get("/", async (c) => c.json(await db(c).select(cols).from(t).orderBy(asc(t.name))))
  .post("/", async (c) => {
    const data = await parseBody(c, body);
    await checkPayer(c, data.paysFromAccountId);
    const [row] = await db(c).insert(t).values(data).returning(cols);
    return c.json(row, 201);
  })
  .patch("/:id", async (c) => {
    const id = idParam(c);
    const data = await parseBody(c, patch);
    if (data.paysFromAccountId === id) throw fail(400, "Una tarjeta no puede pagarse a sí misma");
    await checkPayer(c, data.paysFromAccountId);
    const [row] = Object.keys(data).length
      ? await db(c).update(t).set(data).where(eq(t.id, id)).returning(cols)
      : await db(c).select(cols).from(t).where(eq(t.id, id));
    if (!row) throw fail(404, "Cuenta inexistente");
    return c.json(row);
  });

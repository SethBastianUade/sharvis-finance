import { and, asc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { accounts, CONCEPT_KINDS, conceptAccounts as ca, groups, concepts as t } from "../db/schema";
import { db, uid, type AppEnv } from "../env";
import { fail, idParam, parseBody } from "../http";

const cols = { id: t.id, name: t.name, groupId: t.groupId, kind: t.kind, active: t.active, appliesNextMonth: t.appliesNextMonth };
const body = z.object({
  name: z.string().trim().min(1).max(80),
  groupId: z.number().int().positive(),
  kind: z.enum(CONCEPT_KINDS),
  appliesNextMonth: z.boolean().optional(),
  // Accounts the concept is restricted to; empty = every account. Under D1's 100 bound params per insert.
  accountIds: z.array(z.number().int().positive()).max(30).optional(),
});
const patch = body.partial().extend({ active: z.boolean().optional() });

/** A concept can only hang from one of the user's own groups. */
async function checkGroup(c: Parameters<typeof db>[0], groupId: number | undefined) {
  if (groupId === undefined) return;
  const g = await db(c).select({ id: groups.id }).from(groups).where(and(eq(groups.id, groupId), eq(groups.userId, uid(c)))).get();
  if (!g) throw fail(400, "Grupo inexistente");
}

/** Linked account ids must all be the user's own. */
async function checkAccounts(c: Parameters<typeof db>[0], ids: number[] | undefined) {
  if (!ids?.length) return;
  const own = await db(c).select({ id: accounts.id }).from(accounts).where(and(inArray(accounts.id, ids), eq(accounts.userId, uid(c))));
  if (own.length !== new Set(ids).size) throw fail(400, "Cuenta inexistente");
}

/** Replaces a concept's links (one batch, so it never ends half-linked). */
function relink(c: Parameters<typeof db>[0], conceptId: number, ids: number[]) {
  const d = db(c), userId = uid(c);
  const unique = [...new Set(ids)];
  const del = d.delete(ca).where(and(eq(ca.conceptId, conceptId), eq(ca.userId, userId)));
  return unique.length ? d.batch([del, d.insert(ca).values(unique.map((accountId) => ({ userId, conceptId, accountId })))]) : del;
}

async function linksOf(c: Parameters<typeof db>[0], conceptId?: number) {
  const rows = await db(c).select({ conceptId: ca.conceptId, accountId: ca.accountId }).from(ca)
    .where(conceptId === undefined ? eq(ca.userId, uid(c)) : and(eq(ca.userId, uid(c)), eq(ca.conceptId, conceptId)));
  const by = new Map<number, number[]>();
  for (const r of rows) by.set(r.conceptId, [...(by.get(r.conceptId) ?? []), r.accountId]);
  return by;
}

export const concepts = new Hono<AppEnv>()
  .get("/", async (c) => {
    const [rows, links] = await Promise.all([db(c).select(cols).from(t).where(eq(t.userId, uid(c))).orderBy(asc(t.name)), linksOf(c)]);
    return c.json(rows.map((r) => ({ ...r, accountIds: links.get(r.id) ?? [] })));
  })
  .post("/", async (c) => {
    const { accountIds = [], ...data } = await parseBody(c, body);
    await checkGroup(c, data.groupId);
    await checkAccounts(c, accountIds);
    const [row] = await db(c).insert(t).values({ ...data, userId: uid(c) }).returning(cols);
    if (accountIds.length) await relink(c, row!.id, accountIds);
    return c.json({ ...row, accountIds: [...new Set(accountIds)] }, 201);
  })
  .patch("/:id", async (c) => {
    const mine = and(eq(t.id, idParam(c)), eq(t.userId, uid(c)));
    const { accountIds, ...data } = await parseBody(c, patch);
    await checkGroup(c, data.groupId);
    await checkAccounts(c, accountIds);
    const [row] = Object.keys(data).length
      ? await db(c).update(t).set(data).where(mine).returning(cols)
      : await db(c).select(cols).from(t).where(mine);
    if (!row) throw fail(404, "Concepto inexistente");
    if (accountIds) await relink(c, row.id, accountIds);
    return c.json({ ...row, accountIds: (await linksOf(c, row.id)).get(row.id) ?? [] });
  });

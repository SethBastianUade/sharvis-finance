import { and, asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { CONCEPT_KINDS, groups, concepts as t } from "../db/schema";
import { db, uid, type AppEnv } from "../env";
import { fail, idParam, parseBody } from "../http";

const cols = { id: t.id, name: t.name, groupId: t.groupId, kind: t.kind, active: t.active, appliesNextMonth: t.appliesNextMonth };
const body = z.object({
  name: z.string().trim().min(1).max(80),
  groupId: z.number().int().positive(),
  kind: z.enum(CONCEPT_KINDS),
  appliesNextMonth: z.boolean().optional(),
});
const patch = body.partial().extend({ active: z.boolean().optional() });

/** A concept can only hang from one of the user's own groups. */
async function checkGroup(c: Parameters<typeof db>[0], groupId: number | undefined) {
  if (groupId === undefined) return;
  const g = await db(c).select({ id: groups.id }).from(groups).where(and(eq(groups.id, groupId), eq(groups.userId, uid(c)))).get();
  if (!g) throw fail(400, "Grupo inexistente");
}

export const concepts = new Hono<AppEnv>()
  .get("/", async (c) => c.json(await db(c).select(cols).from(t).where(eq(t.userId, uid(c))).orderBy(asc(t.name))))
  .post("/", async (c) => {
    const data = await parseBody(c, body);
    await checkGroup(c, data.groupId);
    const [row] = await db(c).insert(t).values({ ...data, userId: uid(c) }).returning(cols);
    return c.json(row, 201);
  })
  .patch("/:id", async (c) => {
    const mine = and(eq(t.id, idParam(c)), eq(t.userId, uid(c)));
    const data = await parseBody(c, patch);
    await checkGroup(c, data.groupId);
    const [row] = Object.keys(data).length
      ? await db(c).update(t).set(data).where(mine).returning(cols)
      : await db(c).select(cols).from(t).where(mine);
    if (!row) throw fail(404, "Concepto inexistente");
    return c.json(row);
  });

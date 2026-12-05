import { asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { groups as t } from "../db/schema";
import { db, type AppEnv } from "../env";
import { fail, idParam, parseBody } from "../http";

const cols = { id: t.id, name: t.name, essential: t.essential };
const body = z.object({ name: z.string().trim().min(1).max(80), essential: z.boolean().optional() });

export const groups = new Hono<AppEnv>()
  .get("/", async (c) => c.json(await db(c).select(cols).from(t).orderBy(asc(t.name))))
  .post("/", async (c) => {
    const [row] = await db(c).insert(t).values(await parseBody(c, body)).returning(cols);
    return c.json(row, 201);
  })
  .patch("/:id", async (c) => {
    const id = idParam(c);
    const data = await parseBody(c, body.partial());
    const [row] = Object.keys(data).length
      ? await db(c).update(t).set(data).where(eq(t.id, id)).returning(cols)
      : await db(c).select(cols).from(t).where(eq(t.id, id));
    if (!row) throw fail(404, "Grupo inexistente");
    return c.json(row);
  });

// Per-user preferences. Today only how the projection treats inflation.
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { ADJUST_MODES } from "../../shared/inflation";
import { userSettings as t } from "../db/schema";
import { db, uid, type AppEnv } from "../env";
import { parseBody } from "../http";

const put = z.object({ inflationAdjust: z.enum(ADJUST_MODES) });

export const settings = new Hono<AppEnv>()
  .get("/", async (c) => {
    const row = await db(c).select({ inflationAdjust: t.inflationAdjust }).from(t).where(eq(t.userId, uid(c))).get();
    return c.json(row ?? { inflationAdjust: "none" });
  })
  .put("/", async (c) => {
    const body = await parseBody(c, put);
    await db(c).insert(t).values({ userId: uid(c), ...body }).onConflictDoUpdate({ target: t.userId, set: body });
    return c.json(body);
  });

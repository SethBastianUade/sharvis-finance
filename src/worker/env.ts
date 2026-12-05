import type { Context } from "hono";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./db/schema";

export type AppEnv = {
  Bindings: Env;
  Variables: { user: { id: number; email: string } };
};

export const db = (c: Context<AppEnv>) => drizzle(c.env.DB, { schema });

/** The signed-in user's id: every query on user-owned tables filters by it, every insert sets it. */
export const uid = (c: Context<AppEnv>) => c.get("user").id;

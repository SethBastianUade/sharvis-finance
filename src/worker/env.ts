import type { Context } from "hono";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./db/schema";

export type AppEnv = {
  Bindings: Env;
  Variables: { user: { id: number; email: string } };
};

export const db = (c: Context<AppEnv>) => drizzle(c.env.DB, { schema });

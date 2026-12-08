// Request parsing and error mapping shared by every route. Errors always go out as { error } in Spanish.
import type { Context, ErrorHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { z } from "zod";

export const fail = (status: 400 | 404 | 409 | 503, message: string) => new HTTPException(status, { message });

export async function parseBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  const r = schema.safeParse(await c.req.json().catch(() => null));
  if (!r.success) throw fail(400, r.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ` : "") + i.message).join("; "));
  return r.data;
}

export function idParam(c: Context): number {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) throw fail(400, "Id inválido");
  return id;
}

const CHECK_MESSAGES: Record<string, string> = {
  accounts_card_shape: "Una tarjeta necesita día de cierre, días hasta el vencimiento y cuenta de pago, y no lleva bolsillo; las demás cuentas llevan bolsillo y nada de eso",
  movements_kind_shape: "La combinación de tipo, cuenta destino y concepto no es válida",
  movements_amount_sign: "El monto debe ser mayor a cero",
  movements_share: "Mi parte debe estar entre 0 y el monto",
  positions_quantity: "La cantidad tiene que ser mayor a cero",
  positions_prices: "Revisá los precios: tienen que ser mayores a cero",
  positions_manual: "Con precio manual, cargá el precio actual",
  card_statements_order: "El vencimiento tiene que ser después del cierre",
};

/** Turns D1 constraint failures into 400/409 instead of a bare 500. */
export const onError: ErrorHandler = (err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message || (err.status === 403 ? "Origen no permitido" : "Error") }, err.status);
  // Drizzle wraps the D1 error, so the SQLite message may be on the cause.
  const msg = `${err.message} ${(err as { cause?: Error }).cause?.message ?? ""}`;
  if (msg.includes("UNIQUE constraint failed")) return c.json({ error: "Ya existe uno con ese nombre" }, 409);
  const check = /CHECK constraint failed: (\w+)/.exec(msg);
  if (check) return c.json({ error: CHECK_MESSAGES[check[1]!] ?? "Datos inválidos" }, 400);
  if (msg.includes("FOREIGN KEY constraint failed")) return c.json({ error: "Hace referencia a algo que no existe" }, 400);
  console.error(err);
  return c.json({ error: "Error interno" }, 500);
};

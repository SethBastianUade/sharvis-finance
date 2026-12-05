# Sharvis Finance

App web personal de finanzas (gastos, cuotas de tarjeta, vencimientos y proyección ajustada por inflación), mobile-first, para un solo usuario.

**Stack:** Cloudflare Workers (plan gratuito) · Hono · D1 (SQLite) · Drizzle ORM + drizzle-kit · Preact + Vite (servido como Workers Static Assets) · Vitest.

## Estado

| Etapa | Estado |
|---|---|
| (a) Scaffolding, esquema y migraciones | ✅ |
| (b) Login + CRUD de movimientos, cuentas y conceptos | pendiente |
| (c) Import de la planilla histórica | pendiente |
| (d) Resumen y proyecciones | pendiente |
| (e) Vencimientos y semana a semana | pendiente |
| (f) Deploy | pendiente |

## Setup local

Requisitos: Node 22+ (probado con 26 LTS).

```bash
npm install
npm run db:migrate:local   # crea la D1 local en .wrangler/ y aplica migrations/
npm run dev                # compila el frontend y levanta wrangler dev en http://localhost:8787
```

Para trabajar el frontend con recarga en caliente, con `npm run dev` corriendo en otra terminal:

```bash
npm run dev:web            # Vite en http://localhost:5173, con /api redirigido a :8787
```

Otros comandos:

```bash
npm test                   # Vitest (incluye las restricciones del esquema contra SQLite real)
npm run typecheck
npm run cf-typegen         # regenera worker-configuration.d.ts si cambia wrangler.jsonc
```

## Migraciones

El esquema vive en [`src/worker/db/schema.ts`](src/worker/db/schema.ts). Después de cambiarlo:

```bash
npm run db:generate        # drizzle-kit escribe el SQL nuevo en migrations/ (revisalo antes de aplicarlo)
npm run db:migrate:local   # lo aplica a la D1 local
npm run db:migrate:remote  # lo aplica a la D1 de Cloudflare (etapa f)
```

Wrangler registra qué migraciones ya se aplicaron en la tabla `d1_migrations`, así que cada comando aplica solo las nuevas.

## Import de la planilla

Pendiente (etapa c). La planilla (`*.xlsx`) y el SQL que genere el script están en `.gitignore`: el repo es público y esos archivos tienen datos personales.

## Deploy

Pendiente (etapa f). En resumen: `wrangler d1 create sharvis-finance`, copiar el `database_id` a `wrangler.jsonc`, `npm run db:migrate:remote`, cargar los secrets y `npm run deploy`.

## Decisiones de diseño

- **Montos en centavos (enteros)** y fechas ISO 8601 como texto. Cada movimiento tiene `date` (cuándo pasó) y `cash_date` (cuándo se mueve la plata: en tarjeta es el vencimiento del resumen).
- **Restricciones en la base, no solo en el código.** Las reglas del dominio son `CHECK` de SQLite (una tarjeta tiene cierre y vencimiento, una transferencia va a otra cuenta, "mi parte" no supera el total). A diferencia de JPA/Hibernate, acá no hay validación del ORM al persistir: Drizzle es un query builder tipado, así que la base es la última barrera. Ojo: en SQLite un `CHECK` que da `NULL` cuenta como válido, por eso las columnas opcionales llevan `IS NOT NULL` explícito.
- **Sin transacciones interactivas.** D1 no tiene `@Transactional`; la unidad atómica es `db.batch()`. Una compra en cuotas se inserta en un solo batch.
- **Preact en lugar de React:** misma API (hooks, JSX) en unos 4 KB, y `preact/compat` permite usar componentes React como el carrusel de Inicio.
- **Login propio** (sin Cloudflare Access), de un solo usuario contra D1: sesión en cookie `HttpOnly`, límite de intentos y chequeo de `Origin`. Se implementa en la etapa (b).

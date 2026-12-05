# Sharvis Finance

App web personal de finanzas (gastos, cuotas de tarjeta, vencimientos y proyección ajustada por inflación), mobile-first, para un solo usuario.

**Stack:** Cloudflare Workers (plan gratuito) · Hono · D1 (SQLite) · Drizzle ORM + drizzle-kit · Preact + Vite (servido como Workers Static Assets) · Vitest.

## Estado

| Etapa | Estado |
|---|---|
| (a) Scaffolding, esquema y migraciones | ✅ |
| (b) Login + CRUD de movimientos, cuentas y conceptos | ✅ |
| (c) Import de la planilla histórica | pendiente |
| (d) Resumen y proyecciones | pendiente |
| (e) Vencimientos y semana a semana | pendiente |
| (f) Deploy | pendiente |

## Setup local

Requisitos: Node 22+ (probado con 26 LTS).

```bash
npm install
cp .dev.vars.example .dev.vars   # y reemplazá change-me por: openssl rand -base64 32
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

## Usuario y contraseña

No hay registro ni "olvidé mi contraseña": el único usuario se crea (o se le cambia la contraseña) desde la terminal. El script pide la contraseña sin mostrarla (mínimo 12 caracteres), la hashea con el mismo código que usa el Worker y borra las sesiones abiertas de ese usuario.

```bash
npm run set-password -- vos@ejemplo.com             # D1 local, toma AUTH_PEPPER de .dev.vars
AUTH_PEPPER=... npm run set-password -- vos@ejemplo.com --remote   # D1 de Cloudflare, mismo pepper que el secret
```

`AUTH_PEPPER` es un secreto que se suma a cada contraseña antes de hashearla: si se filtrara la base, los hashes no sirven sin él. En local vive en `.dev.vars` (en `.gitignore`); en Cloudflare se carga con `wrangler secret put AUTH_PEPPER` (etapa f).

## API

Todo bajo `/api`, JSON en camelCase, errores como `{ "error": "..." }`. Salvo las públicas, todas piden la cookie de sesión (si no, 401).

| Ruta | Qué hace |
|---|---|
| `POST /login`, `POST /logout` | Públicas. Login con email y contraseña; logout borra la sesión |
| `GET /health` | Pública. Chequeo de que la D1 responde |
| `GET /me` | Usuario de la sesión |
| `GET`, `POST /accounts` · `PATCH /accounts/:id` | Cuentas y tarjetas (se desactivan, no se borran) |
| `GET`, `POST /groups` · `PATCH /groups/:id` | Grupos de conceptos |
| `GET`, `POST /concepts` · `PATCH /concepts/:id` | Conceptos (gasto, ingreso o reintegro) |
| `GET /movements?month=YYYY-MM` | Lista del mes (o `from`/`to`), con filtros `kind`, `status`, `accountId`, `q` |
| `POST /movements` | Crea un movimiento; con `installments` arma las cuotas y con `repeat` la repetición |
| `PATCH`, `DELETE /movements/:id?scope=one\|future` | Edita o borra solo ese, o ese y los siguientes de la serie |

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
- **Login propio** (sin Cloudflare Access), de un solo usuario contra D1. Es lo que en Spring Security sería un `formLogin` con `JdbcUserDetailsManager`, pero escrito a mano en unas 100 líneas porque en Workers no hay framework de seguridad:
  - **Contraseña con PBKDF2-SHA256 a 50.000 iteraciones**, sal por usuario y pepper. Es menos de lo que se recomienda hoy (600k), pero el plan gratuito da 10 ms de CPU por request y 50k ya ronda los 7 ms. El pepper y una contraseña larga compensan. bcrypt/argon2 no están en WebCrypto.
  - **Sesiones en D1, no JWT.** La cookie lleva un token al azar y la base guarda solo su SHA-256. Así el logout y el cambio de contraseña cortan las sesiones al instante (un JWT sigue valiendo hasta que vence). La sesión se extiende como mucho una vez por día para no escribir en D1 en cada request.
  - **CSRF:** la cookie es `SameSite=Strict` y además el middleware `csrf` de Hono rechaza formularios de otro origen. Es el equivalente al `CsrfFilter` de Spring, pero por chequeo de `Origin` en lugar de token, que alcanza porque la API solo acepta JSON del mismo origen.
  - **Límite de intentos:** 5 logins fallidos en 15 minutos bloquean el login, contados globalmente (no por IP) porque hay un solo usuario.
- **La moneda sale de la cuenta.** Un movimiento hereda la moneda de su cuenta; por ahora no hay transferencias entre cuentas de distinta moneda.

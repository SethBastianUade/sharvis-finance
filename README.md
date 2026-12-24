# Sharvis Finance

App web personal de finanzas (gastos, cuotas de tarjeta, vencimientos y proyección ajustada por inflación), mobile-first, multiusuario (cada usuario ve solo sus datos).

**Stack:** Cloudflare Workers (plan gratuito) · Hono · D1 (SQLite) · Drizzle ORM + drizzle-kit · Preact + Vite (servido como Workers Static Assets) · Vitest.

## Estado

| Etapa | Estado |
|---|---|
| (a) Scaffolding, esquema y migraciones | ✅ |
| (b) Login + CRUD de movimientos, cuentas y conceptos | ✅ |
| (c) Import de la planilla histórica | ✅ |
| (d) Resumen, proyección e inflación | ✅ |
| (e) Vencimientos y semana a semana | ✅ |
| (f) Deploy | ✅ (falta que cargues el secret y tu usuario: ver [Deploy](#deploy)) |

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

## Usuarios

La app es multiusuario: cada usuario ve solo sus cuentas, movimientos y configuración. No hay registro ni "olvidé mi contraseña": los usuarios se crean (o se les resetea la contraseña) desde la terminal. Una vez adentro, cada uno puede cambiar la suya en Ajustes → Cuenta → Cambiar contraseña (pide la actual y cierra la sesión en los otros dispositivos). El script hashea la contraseña con el mismo código que usa el Worker y borra las sesiones abiertas de ese usuario.

```bash
npm run set-password -- vos@ejemplo.com                     # D1 local, toma AUTH_PEPPER de .dev.vars; pide la contraseña sin mostrarla (mín. 12)
AUTH_PEPPER=... npm run set-password -- vos@ejemplo.com --remote   # D1 de Cloudflare, mismo pepper que el secret
AUTH_PEPPER=... npm run set-password -- otro@ejemplo.com --remote --random   # genera una contraseña fuerte y la muestra una vez
```

- **Usuario nuevo con plantilla:** si el email no existía, arranca con grupos y conceptos típicos sin montos (Vivienda, Servicios, Supermercado, Transporte, Salud, Educación, Ocio, Compras, Sueldo, Reintegros…) y una cuenta Efectivo ([`scripts/lib/template.ts`](scripts/lib/template.ts)). Cada parte se inserta solo si el usuario no tiene ninguna, así que volver a correr el script sobre un usuario existente solo cambia la contraseña.
- **`--random`:** 24 caracteres al azar (unos 144 bits), para dar acceso a alguien que prueba la app.

`AUTH_PEPPER` es un secreto que se suma a cada contraseña antes de hashearla: si se filtrara la base, los hashes no sirven sin él. En local vive en `.dev.vars` (en `.gitignore`); en Cloudflare es un secret del Worker (ver [Deploy](#deploy)).

**Caché del cliente:** los GET se guardan en `localStorage` (`sharvis:cache:<userId>:<ruta>`, hasta 7 días y 200 KB por entrada) y las pantallas se pintan al instante mientras se actualizan de fondo. Se borra entera al cerrar sesión, ante cualquier 401, al cambiar de usuario y después de cada escritura exitosa. Nunca se guardan `/login`, `/logout`, `/password` ni `/me`.

## API

Todo bajo `/api`, JSON en camelCase, errores como `{ "error": "..." }`. Salvo las públicas, todas piden la cookie de sesión (si no, 401).

| Ruta | Qué hace |
|---|---|
| `POST /login`, `POST /logout` | Públicas. Login con email y contraseña; logout borra la sesión |
| `GET /health` | Pública. Chequeo de que la D1 responde |
| `GET /me` | Usuario de la sesión |
| `POST /password` | Cambia la contraseña: `{ currentPassword, newPassword }` (nueva de 12 a 500 caracteres y distinta de la actual). Actual incorrecta: 401 y cuenta como intento fallido (429 con 5 en 15 minutos, igual que el login). Rehashea con sal nueva y borra las otras sesiones del usuario; la actual sigue |
| `GET`, `POST /accounts` · `PATCH /accounts/:id` | Cuentas y tarjetas (se desactivan, no se borran) |
| `POST /accounts/:id/balance` | Corrige el saldo: `{ balanceCents }` (con signo, en la moneda de la cuenta) crea un ajuste por la diferencia con fecha de hoy. En una cuenta de inversión es su efectivo, sin las posiciones |
| `GET /accounts/:id/statements?from=YYYY-MM&count=N` | Próximos resúmenes de una tarjeta: cierre y vencimiento por regla o corregidos (`overridden`) |
| `PUT`, `DELETE /accounts/:id/statements/:month` | Corrige un resumen con las fechas reales, o lo vuelve a la regla; las cuotas se reacomodan |
| `GET`, `POST /groups` · `PATCH /groups/:id` | Grupos de conceptos |
| `GET`, `POST /concepts` · `PATCH /concepts/:id` | Conceptos (gasto, ingreso o reintegro), con `accountIds` (cuentas a las que se restringe; vacío = todas). Reemplazar `accountIds` reemplaza los vínculos; cada cuenta tiene que ser del usuario |
| `GET /movements?month=YYYY-MM` | Lista del mes (o `from`/`to`), con filtros `kind`, `status`, `accountId`, `q` (concepto o nota, sin distinguir mayúsculas ni acentos; sin `month`/`from`/`to` busca en todos los meses) y `limit` (1 a 500) |
| `POST /movements` | Crea un movimiento; con `installments` arma las cuotas y con `repeat` la repetición |
| `PATCH`, `DELETE /movements/:id?scope=one\|future` | Edita o borra solo ese, o ese y los siguientes de la serie |
| `GET /summary?month=YYYY-MM[&accountId=]` | Indicadores de Inicio y resumen del mes (Consumiste, Pagás, Ingresos, grupos); con `accountId`, solo los movimientos de esa cuenta. `started` es falso hasta el primer gasto o ingreso: mientras tanto Inicio muestra "Empezá en 3 pasos" (cuentas con su saldo de hoy como ajuste, tarjeta opcional, primer movimiento), que se puede saltar |
| `GET /projection?months=12` | Lo que queda cada mes por separado (nominal): `{months:[{month, ingresosCents, egresosCents, cardDuesCents, netCents, negative}]}` |
| `GET /runway` | "Te alcanza hasta": Disponible de hoy, nivel esencial, mes a mes a 24 meses (`months`), primer mes en negativo (`runsOutMonth`) y meses de cobertura sin cobrar (`coverageMonths`, `coverageDate`) |
| `GET /balances` | Saldo de cada cuenta, deuda y próximo vencimiento de cada tarjeta, Disponible total, lo que falta pagar de tarjetas y lo que queda después |
| `GET /inflation` · `POST /inflation/refresh` | Inflación guardada, fuente, última consulta y último error; actualizar ahora |
| `PUT /inflation` | Carga a mano un mes (`pctBp` en puntos básicos) o lo quita (`pctBp: null`) |
| `GET /agenda/due?until=AAAA-MM-DD` | Vencidos sin confirmar y lo que vence hasta `until` (por defecto, fin del mes que viene), con el Disponible después de cada día |
| `GET /agenda/history?month=YYYY-MM` | Historial de un mes pasado (o del actual hasta hoy): lo que pasó día por día, con el Disponible real después de cada día y lo que entró, salió y quedó |
| `GET /agenda/weeks?month=YYYY-MM` | El mes en cuatro bloques (1–7, 8–14, 15–21, 22–fin) con Entra / Sale / Queda |
| `POST /agenda/confirm` | Confirma lo previsto: una fila (`{type:"row", id}`), un mes de una serie mensual (`{type:"virtual", seriesId, seriesIndex}`), ambos con `amountCents`, `date` y `accountId` opcionales, o el pago de un resumen de tarjeta (`{type:"statement", accountId, dueDate, fromAccountId?, amountCents?, date?}`: sale de `fromAccountId`, por defecto la cuenta que paga la tarjeta; sin monto paga lo que falta) |
| `POST /agenda/skip` · `DELETE /agenda/skip?seriesId=&seriesIndex=` | Omite lo previsto ("no pasó este mes") o deshace la omisión de un mes de una serie |
| `GET /fx/oficial` | Dólar oficial (venta, dolarapi.com): `{rate, rateE6, date, source}`; para convertir consumos en dólares de tarjeta |
| `GET /investments` | Inversiones: posiciones valuadas (precio, valor en pesos, resultado contra el promedio en $ y %, contra la referencia en %), efectivo y total de cada cuenta de Invertido, total en pesos y en USD al MEP, MEP, última actualización y último error |
| `POST /investments` | Agrega una posición (`type` cedear/accion/letra/bono/cripto/otro, `ticker`, `quantityE8`, `avgPriceE6`, `priceMode`, `manualPriceE6?`, `refPriceE6?`, `refDate?`; precios × 10⁶) con `funding: {mode:"account", fromAccountId, date}` (crea la transferencia), `{mode:"cash"}` (se paga con el efectivo de la cuenta de la inversión) o `{mode:"none"}` ("ya la tenía"). Si ya hay una posición del mismo tipo, ticker y moneda en esa cuenta, se suma a ella (200, `merged: true`) |
| `GET /investments/instruments?type=` | Tickers que lista data912 para ese tipo (cripto: los conocidos de CoinGecko; otro: ninguno), para el buscador de Nuevo movimiento. Cacheado 6 h en la Cache API; si la fuente falla devuelve `tickers: []` y se escribe a mano |
| `PATCH`, `DELETE /investments/:id` | Edita cantidad, precio promedio, modo de precio, precio manual o referencia; o borra la posición |
| `POST /investments/refresh` | Actualiza la caché de precios ahora (como mucho una vez cada 30 s) y devuelve lo mismo que `GET /investments` |

## Migraciones

El esquema vive en [`src/worker/db/schema.ts`](src/worker/db/schema.ts). Después de cambiarlo:

```bash
npm run db:generate        # drizzle-kit escribe el SQL nuevo en migrations/ (revisalo antes de aplicarlo)
npm run db:migrate:local   # lo aplica a la D1 local
npm run db:migrate:remote  # lo aplica a la D1 de Cloudflare (etapa f)
```

Wrangler registra qué migraciones ya se aplicaron en la tabla `d1_migrations`, así que cada comando aplica solo las nuevas.

**Una migración aplicada no se edita: se agrega otra.** Igual que con Flyway, `0000_init.sql` ya pudo correr en alguna base, y Wrangler no la vuelve a ejecutar aunque cambie; un cambio de esquema siempre es un archivo nuevo (`0001_…`, `0002_…`). Lo que sí se puede hacer es retocar a mano el SQL que genera drizzle-kit *antes* de aplicarlo, mientras el snapshot de `migrations/meta/` siga coincidiendo con `schema.ts`. Pasó con `0001_card_closing_rule.sql`: drizzle-kit quería reconstruir `accounts` (crear una tabla nueva, copiar y borrar la vieja) para cambiar el `CHECK`, pero en D1 las foreign keys están siempre activas y borrar una tabla a la que apuntan los movimientos falla. Se reemplazó por `ALTER TABLE … RENAME COLUMN` y `ADD COLUMN`, que no tocan la tabla.

## Inflación automática

Un **Cron Trigger** (`triggers.crons` en `wrangler.jsonc`, todos los días a las 13:00 UTC) consulta la [API de estadísticas del BCRA](https://api.bcra.gob.ar/estadisticas/v4.0/monetarias), sin clave:

- **Variable 27, inflación mensual:** el IPC del INDEC, guardado como `real`.
- **Variable 29, mediana del REM para los próximos 12 meses:** la expectativa interanual. El BCRA no publica por API el camino mensual del REM, así que se convierte a su equivalente mensual, (1 + a)^(1/12) − 1, y se usa para los 12 meses siguientes al último IPC publicado (`rem`).

Diario porque el INDEC publica a mitad de mes y el REM sale los primeros días: así cada dato entra a más tardar al día siguiente, por 2 subrequests y casi ninguna fila escrita (un valor que no cambió no se reescribe).

**Ajuste por usuario** (Ajustes → Inflación: Ninguno / Solo gastos / Solo ingresos / Ambos, `inflationAdjust` en `GET/PUT /settings`, tabla `user_settings`). Por defecto no se ajusta nada. Si se activa, solo las ocurrencias **futuras** de series "todos los meses" del tipo elegido suben: el monto de la última fila guardada de la serie se capitaliza mes a mes, desde el mes siguiente hasta el de la ocurrencia, con la tasa de cada mes (carga manual > IPC real > REM), redondeando a centavos al final. Un mes sin dato cuenta 0% y se marca "sin dato". Cuotas, previstos puntuales y filas reales nunca cambian. Inicio, Proyección y Agenda muestran "ajustado por inflación" junto a lo que cambió.

**Nominal | Pesos de hoy** (preferencia única en Ajustes → Inflación, "Mostrar montos en"; las pantallas afectadas muestran un aviso "En pesos de hoy · cambiar"; por usuario, `amountsView` en `GET/PUT /settings`, columna `user_settings.amounts_view`). No cambia ningún dato, solo cómo se muestran los totales, y se convierte en el navegador con la misma tabla de `GET /inflation` (`toTodayPesos` en [`src/shared/inflation.ts`](src/shared/inflation.ts)), así todas las pantallas usan la misma regla:
- un monto de un mes pasado se multiplica por (1 + tasa) de cada mes siguiente hasta el actual;
- uno de un mes futuro se divide por la inflación esperada desde el actual hasta su mes;
- la tasa de cada mes es la misma que en el ajuste: carga manual > IPC real > REM. Un mes sin dato cuenta 0% y se marca "sin dato".

Los totales convertidos llevan "en pesos de hoy". A diferencia de "Ajustar por inflación", que cambia los montos nominales proyectados de los recurrentes, esto solo cambia la vista. Los porcentajes contra el mes anterior siguen en nominal; en el mes en curso comparan hasta el mismo día.

Si la API falla, quedan los datos anteriores y el error se muestra en Ajustes → Inflación. Ahí también está "Actualizar ahora" y se puede cargar un mes a mano. Un valor cargado a mano nunca lo pisa la actualización automática; si lo quitás, vuelve el publicado.

Para probar el cron en local, `wrangler dev --test-scheduled` y después:

```bash
curl "http://localhost:8787/cdn-cgi/handler/scheduled?cron=0+13+*+*+*"
```

## Import de la planilla

Un script local lee la planilla con SheetJS y genera un `.sql` que después se aplica con Wrangler. La planilla, el mapeo y el SQL generado están en `.gitignore`: el repo es público y esos archivos tienen datos personales.

```bash
# 1. Dejá la planilla (.xlsx) en la raíz del proyecto
cp import/mapping.example.json import/mapping.json   # y completalo con tus hojas, filas y tarjetas
npm run import                                       # o: npm run import -- otra-planilla.xlsx --email dueño@ejemplo.com
# 2. Revisá import/out/review.md (filas no importadas y conciliación de cada resumen)
node node_modules/wrangler/bin/wrangler.js d1 execute DB --local --file import/out/import.sql
# 3. Cuando se vea bien en la app local, lo mismo con --remote (etapa f)
```

Qué hace:

- **Hojas mensuales** (patrón `sheets.economia`): un movimiento por fila y por mes en la cuenta `accounts.bank`, el día 1 del mes. Cada fila de la planilla se resuelve con `rows` en el mapeo: `gasto`, `ingreso`, `reintegro` (los negativos que son plata que vuelve), `skip` (totales y fórmulas) o `review` (va a la lista "a revisar" sin importarse). Una fila que no está en el mapeo también va a revisar. El sueldo de cada mes entra el último día del mes, salvo que el mapeo diga cuándo se cobra: con `salary.payDay` y `salary.monthOffset` (por ejemplo 2 y 1, el sueldo de noviembre entra el 2 de diciembre). Las columnas al lado del sueldo siguen fechadas a fin de mes. A partir de `salary.seriesFrom` se guarda como repetición mensual sin fin.
- **Signos:** en la grilla mensual la plata que entra es negativa (baja el gasto del mes), igual que los reintegros; en las columnas al lado del sueldo, positiva. Un signo que no cuadra va a revisar.
- **Cuentas:** `accounts.bank` recibe las filas que no son de tarjeta y paga las tarjetas; `accounts.others` se crean vacías (billeteras, broker…). Cada tarjeta lleva su regla de cierre (`closingDay`, `closingWeekday`, `dueOffsetDays`), la misma que en Ajustes. `ignoreCells` (`"Hoja!A1"`) deja afuera celdas puntuales sin mandarlas a revisar.
- **Hojas de tarjeta** (patrón `sheets.cards`): cada bloque es un resumen. Su mes sale de los títulos (los años escritos a mano se usan solo como ancla), la tarjeta de la etiqueta del TOTAL, y los bloques cuyo título incluye `card.thirdPartyTitle` son compras de terceros: salen por el total pero "mi parte" es 0 (con `card.thirdPartyCard` se fuerza la tarjeta si la etiqueta del bloque no es la real). Las cuotas de una misma compra se agrupan en una serie: la posición de cada cuota es la cantidad de resúmenes desde el primero, así que un contador que la planilla no avanzó queda igual en orden, y lo que pasa del total de cuotas se descarta y va a revisar. Cada cuota se paga en el vencimiento del resumen en el que está copiada. Las fechas de compra de la planilla no son confiables, así que la compra queda fechada dentro de su primer resumen: el día después del cierre anterior, o el 1 del mes si ese cierre cayó antes.
- **Un resumen repetido** en dos hojas se toma de la hoja del año en que se paga, que es la que suman las hojas mensuales.
- **De un usuario:** todo lo importado queda a nombre del usuario de `--email` (sin `--email`, del primer usuario, el dueño de la app). El usuario tiene que existir antes de aplicar el SQL.
- **Idempotente:** el SQL empieza borrando lo que ese usuario tenga con `source='import'` (y sus series que quedan vacías), así que se puede regenerar y aplicar las veces que haga falta. Cuentas, grupos y conceptos se crean con `INSERT OR IGNORE` por nombre dentro del usuario, así que reusa los que ya existan.
- **No importa saldos de apertura:** los cargás a mano desde la app.
- **El concepto del sueldo** (`salary.concept`) queda marcado con "cuenta el mes siguiente" (ver Resumen y proyección), salvo con `salary.appliesNextMonth: false`: si se cobra a principio del mes siguiente, la fecha ya lo pone en el mes que paga.

## Agenda: vencimientos y semana a semana

Una pestaña del menú con dos vistas. Las dos usan la misma regla que los saldos y la proyección de Inicio: **en el saldo está solo lo confirmado (`real`)**; lo previsto cuya fecha ya pasó es un *vencido* que todavía no está en el saldo, y se cuenta como si pasara hoy. En pantalla los estados son tres: **Hecho ✓** (`real`), **Por pagar / Por cobrar** (`previsto` futuro, sin etiqueta en Agenda) y **Vencido** (`previsto` con fecha pasada, en rojo); "≈" antes de un monto marca un estimado de una serie mensual.

- **Vencimientos.** Arriba, los vencidos sin confirmar y su total pendiente. Después, todo lo que vence de hoy a fin del mes que viene, agrupado por día y con el Disponible que queda después de cada uno; se marca el primer día en negativo.
  - **Confirmar** (tocando el movimiento) lo pasa a real; antes se puede corregir el monto, la fecha y la cuenta. **Omitir** lo marca como que no pasó: deja de estar pendiente y sale de la proyección.
  - **Historial y más meses.** Por defecto se ven el mes actual y el siguiente. "‹ Ver <mes>" arriba suma meses anteriores con lo que ya pasó (`GET /agenda/history`, uno por mes, incluidos los resúmenes pagados); el mes actual aparece "hasta hoy", con lo confirmado de hoy. "Ver <mes> ›" abajo extiende los vencimientos hacia adelante. El rango vive en la URL (`/agenda?desde=AAAA-MM&hasta=AAAA-MM`), así que Atrás y recargar funcionan; "Volver a hoy" vuelve al rango por defecto.
  - **Una tarjeta es un renglón por resumen** ("Visa · vence 8 ene"). Al tocarlo se ven las compras y cuotas de ese resumen. "Pagar" registra el pago desde la cuenta que elijas (por defecto, la que paga la tarjeta), por todo lo que falta o por una parte, y confirma lo previsto del resumen. Hasta que se paga, el resumen pesa por todo lo que debe en su vencimiento (o hoy, si ya venció).
- **Semana a semana.** El mes en cuatro bloques (1–7, 8–14, 15–21 y 22 a fin de mes) con lo que entra y sale del Disponible y lo que queda al final de cada bloque, arrastrado del anterior. Los meses pasados arrancan del saldo real; los que vienen, del Disponible que va quedando en Vencimientos. Lo pendiente de una fecha que ya pasó se lista en su bloque marcado como vencido, pero se suma en el bloque de hoy, igual que en Vencimientos.

**Las repeticiones "todos los meses" no generan filas por adelantado.** Se guarda lo que se creó o confirmó; cada otro mes, desde el primero guardado, es una ocurrencia *virtual* que se calcula al leer (`expandSeries` en [`src/shared/summary.ts`](src/shared/summary.ts)), con la fecha contada desde el primer mes y el monto del último confirmado. Confirmar una ocurrencia inserta su fila real; omitirla la anota en `series_skips`; borrar un solo mes desde Movimientos también lo anota, para que no vuelva a aparecer como pendiente.

## Cobertura: "te alcanza hasta"

Una carta del carrusel de Inicio y la pantalla `/cobertura` ([`src/shared/runway.ts`](src/shared/runway.ts)). Se cuenta por mes, no por día: todo lo de un mes pesa junto y el mes actual entero.

- **Nivel esencial** = promedio de los 3 últimos meses cerrados de gastos reales en grupos esenciales, por `cash_date` y por el total pagado (las compras con tarjeta cuentan en el grupo de su concepto, el mes en que vence el resumen).
- **Con lo que cobrás (A):** saldo₀ = Disponible de hoy (real); cada mes, saldo += ingresos previstos (filas previstas + repeticiones virtuales, ajustadas por inflación si Ajustes lo dice; sin reintegros) − nivel esencial − cuotas de tarjeta ya comprometidas de compras **no** esenciales (las de esenciales ya están en el nivel). Se informa el primer mes con saldo < 0 en 24 meses, o "más de 24 meses".
- **Sin cobrar (B):** Disponible ÷ nivel esencial, con un decimal, y la fecha equivalente (hoy + meses × 30,44 días). Con nivel 0: "sin límite".

## Conceptos por cuenta

Un concepto puede restringirse a algunas cuentas (Ajustes → Conceptos → Cuentas; tabla `concept_accounts`, migración `0011`, solo `CREATE TABLE`). En Nuevo movimiento cada cuenta ofrece **solo sus conceptos propios si tiene alguno** (Amex → "Gastos de tarjeta", sin UADE); una cuenta sin conceptos propios ofrece **los que no están restringidos a ninguna cuenta** (nunca los de otra). Regla pura en `conceptsForAccount` ([`src/shared/entry.ts`](src/shared/entry.ts)), con tests. Cambiar de cuenta descarta un concepto que la nueva no ofrece; si ofrece uno solo, queda elegido.

## Inversiones

Pantalla `/inversiones` (desde la carta Invertido de Inicio y desde Cuentas → Invertido): total en pesos y en USD al MEP, posiciones agrupadas por tipo y el efectivo que quedó en cada cuenta. Lógica pura en [`src/shared/investments.ts`](src/shared/investments.ts).

**Modelo** (migración `0008`, solo `CREATE TABLE`; `0009` pasa los precios a 6 decimales; `0010` agrega el tipo bono; `0012`, el tipo acción):
- `positions` (por usuario): cuenta de Invertido donde está (broker o billetera), `type` (cedear, accion, letra, bono, cripto, otro), `ticker`, `currency` (CEDEAR, acción, letra y bono en pesos, cripto en USD, "otro" a elección), `quantity_e8`, `avg_price_e6`, `ref_price_e6` + `ref_date` (precio de referencia), `price_mode` (auto / manual), `manual_price_e6`, `booked_cents`.
- `prices` (global, como `inflation`): último precio de cada `(source, ticker)` (`price_e6`) con `fetched_at`. El MEP es la fila `(dolarapi, MEP)`, en pesos por dólar × 10⁶.
- **Cantidad entera escalada por 10⁸** (`quantity_e8`): exacta hasta el satoshi, se suma y compara como cualquier entero, igual que los centavos; un decimal en texto obligaría a parsear en cada cuenta. Cantidad × precio se multiplica con BigInt (una letra de millones de VN pasa 2⁵³).
- **Precios enteros escalados por 10⁶** (`*_e6`) en la moneda de la posición, por unidad; las letras y los bonos, por 100 VN, como cotizan. Hasta 6 decimales exactos: USDT 0,9992 → 999.200, una letra a 107,825 → 107.825.000; la caché guarda el precio de la API con esa precisión. Cantidad × precio (× MEP) se calcula con BigInt y se redondea a centavos una sola vez, mitad para arriba; valores, costos y `booked_cents` siguen en centavos. Los precios unitarios se muestran con los decimales que tengan (mínimo 2); los totales, con 2. `0009` renombró las columnas (`RENAME COLUMN` conserva NOT NULL y los CHECK, sin reconstruir) y multiplicó lo que había por 10⁴. `0010` sí reconstruye `positions` para sumar `bono` al CHECK del tipo (SQLite no cambia un CHECK de otra forma): es seguro en D1 porque ninguna tabla tiene una foreign key hacia `positions`, así que borrar la vieja no choca con las foreign keys siempre activas (lo que impidió reconstruir `accounts` en `0001`); copia ids y fechas tal cual. `0012` repite la misma reconstrucción para sumar `accion`.

**Precio actual:** en manual, siempre el que cargó el usuario; la actualización automática nunca lo toca. En automático, el de la caché; si el ticker no tiene precio automático, el manual (si hay) o "sin precio". Una posición nueva en automático cuyo ticker no está en la caché la actualiza en el momento.

**Fuentes** (sin clave; probadas con curl, todas responden 200 en ≈0,2 s):

| Fuente | Endpoint | Campos usados |
|---|---|---|
| data912 | `/live/arg_cedears` | lista de `{symbol, c, px_bid, px_ask, …}`: `c` (último operado), o el promedio de `px_bid`/`px_ask` si `c` es 0 |
| data912 | `/live/arg_stocks` | lo mismo, para las acciones argentinas (GGAL, YPFD, PAMP), por unidad |
| data912 | `/live/arg_notes` | lo mismo; las letras cotizan **por 100 VN** (S29E7 `c: 107.8`) |
| data912 | `/live/arg_bonds` | lo mismo, para los bonos (Boncaps, soberanos en pesos): también **por 100 VN** (AE38 `c: 110750`, T30A7 `c: 141.45`) |
| CoinGecko | `/api/v3/simple/price?ids=bitcoin,tether&vs_currencies=usd` | `{bitcoin: {usd}}`; el ticker se traduce a id (BTC→bitcoin, USDT→tether…; otro se prueba tal cual). Pide un `User-Agent` descriptivo: sin él responde 403 |
| dolarapi | `/v1/dolares/bolsa` | `venta` (MEP) y `fechaActualizacion` |

Se actualiza en el mismo cron diario que la inflación y con "Actualizar precios": como mucho 5 subrequests (endpoints masivos, muy lejos de los 50 del plan gratuito), y se guardan solo los tickers que alguien tiene en automático. Si una fuente falla quedan sus últimos precios con su fecha y el error se muestra en la pantalla; las demás se actualizan igual.

**Pesos:** todo se muestra en pesos; lo que cotiza en USD se pasa al MEP del día. Por posición: valor hoy, resultado contra el precio promedio ($ y %) y contra el de referencia (%).

**Cómo se pagó y el total sin doble conteo.** Al agregar una posición se elige:
- **Sale de una cuenta:** se crea una transferencia (real, en pesos) de una cuenta de Disponible a la cuenta de la inversión por cantidad × precio promedio (al MEP de hoy si es en USD), y ese monto queda en `booked_cents`.
- **Ya la tenía:** no se mueve plata (`booked_cents` NULL).

Regla: **efectivo de una cuenta de Invertido = saldo de sus movimientos − Σ `booked_cents` de sus posiciones**, o sea lo que quedó sin invertir, y **la cuenta vale su efectivo + el valor de mercado de sus posiciones**. El bucket Invertido (Cuentas, la carta del carrusel, `/balances` y `/summary`) es la suma de eso. La transferencia suma al efectivo y el costo de la compra lo resta, así que la misma plata no se cuenta dos veces (`investedByAccount`, con tests). Una posición sin precio cuenta a su costo. Editar cantidad o precio promedio de una posición pagada "desde una cuenta" mueve la diferencia de costo entre el efectivo y la posición (comprar más usa el efectivo del broker; vender parte devuelve su costo); borrarla devuelve el costo al efectivo y la transferencia queda en Movimientos. Si el saldo del broker ya incluía tenencias cargadas como "Ya la tenía", corregilo con un ajuste en la cuenta.

**Comprar desde Nuevo movimiento.** Un gasto en una cuenta de Invertido (ej. IOL) es una compra: tipo, instrumento (buscador con los tickers de data912, o a mano), cantidad, precio y con qué se paga. "Efectivo en IOL" no crea movimiento: el costo sale del efectivo de la cuenta (`booked_cents`), como cuando se suma a una posición pagada desde una cuenta; una cuenta de Disponible crea la transferencia y la compra en el mismo batch. Si la posición ya existe se suma: cantidad + cantidad, precio promedio ponderado por cantidad (`averagePrice`) y `booked_cents` + el costo nuevo (una compra "ya la tenía" no suma costo). "No es una compra" vuelve al gasto común (comisiones, impuestos). Las acciones locales no tienen tipo propio todavía: van como "otro" con precio manual.

**Queda para después:** historial de compras y ventas por lote (hoy solo se edita cantidad y precio promedio), cambiar la cuenta, el tipo o la moneda de una posición, y "otro" con precio automático.

## Consumos en dólares (tarjeta)

Un gasto en una tarjeta puede cargarse en dólares (Nuevo movimiento → selector ARS / US$): Google US$ 4,88, Heroku US$ 6, etc. Se guarda en dólares y la app lo pasa a pesos **al dólar oficial** (siempre oficial, nunca MEP ni blue).

- **Datos** (`0013_usd_card_purchases`, solo `ADD COLUMN`): `movements.orig_currency` (`'USD'`), `orig_amount_cents` (centavos de dólar) y `fx_rate_e6` (pesos por dólar × 10⁶, entero exacto como los precios). `amount_cents` sigue siendo el valor en pesos, así que resúmenes, Agenda y saldos no cambian. Las listas muestran el monto en dólares junto al de pesos.
- **Cotización:** dolarapi.com `/v1/dolares/oficial`, campo `venta` (oficial minorista). Se guarda en `prices` como `(dolarapi, OFICIAL)` y el cron diario la actualiza junto con los demás precios. `GET /fx/oficial` → `{rate, rateE6, date, source}`: usa la guardada si tiene menos de 6 h, si no la busca de nuevo, y si la fuente falla devuelve la última guardada (503 si nunca hubo una).
- **Conversión:** pesos = round(dólares × cotización de hoy), a centavos, al crear o al editar el monto en dólares.
- **Actualización y congelado:** mientras el resumen no venció ni se pagó, el cron diario (`0 13 * * *`) vuelve a valuar el consumo con la última cotización (`amount_cents` y `my_share_cents`, que mantiene su proporción), así que el total del resumen sigue al dólar. Se congela al pasar el vencimiento (el día del vencimiento todavía se actualiza) o cuando el resumen se pagó (`followsRate` en [`src/shared/fx.ts`](src/shared/fx.ts), con tests).
- **API:** `POST /movements` con `origCurrency: "USD"` y `origAmountCents` en lugar de `amountCents`; solo gastos de una tarjeta, monto positivo. Sin cuotas (se cargan en un solo pago; las repeticiones mensuales sí valen). `PATCH` edita `origAmountCents`; el monto en pesos de un consumo en dólares no se edita.

## Deploy

La app corre en Cloudflare Workers (plan gratuito) con su base D1 `sharvis-finance`. Cada push a `main` se publica solo vía Workers Builds.

### Primera vez (ya hecho)

```bash
npx wrangler login                                   # OAuth en el navegador
npx wrangler d1 create sharvis-finance               # copiar el database_id a wrangler.jsonc
npm run db:migrate:remote                            # aplica migrations/ a la D1 remota
npm run import                                       # genera import/out/import.sql desde la planilla
npx wrangler d1 execute DB --remote --file import/out/import.sql
```

El `database_id` no es secreto: identifica la base, pero sin credenciales de la cuenta no sirve para nada, por eso está en `wrangler.jsonc` en el repo público.

### Secret y usuario (lo corrés vos)

1. Generar el pepper de producción, guardarlo en `.dev.vars.production` (en `.gitignore`) y cargarlo como secret del Worker, sin que pase por la pantalla:

   ```bash
   P=$(openssl rand -base64 32); printf 'AUTH_PEPPER=%s\n' "$P" > .dev.vars.production; printf '%s' "$P" | npx wrangler secret put AUTH_PEPPER; unset P
   ```

   **`.dev.vars.production` es la única copia del pepper de producción.** Guardalo también en tu gestor de contraseñas. Cloudflare no deja leer un secret una vez cargado: si perdés el archivo, `set-password` no puede generar un hash válido y hay que crear un pepper nuevo y volver a poner la contraseña.

2. Crear tu usuario (pide la contraseña sin mostrarla):

   ```bash
   AUTH_PEPPER="$(cut -d= -f2- .dev.vars.production)" npm run set-password -- vos@ejemplo.com --remote
   ```

### Workers Builds (Cloudflare → Worker → Settings → Build)

| Campo | Valor |
|---|---|
| Directorio raíz | `/` |
| Comando de build | `npm run build:web` |
| Comando de deploy | `npx wrangler d1 migrations apply DB --remote && npx wrangler deploy` |
| Deploy de otras ramas | `npx wrangler versions upload` |

Las migraciones van antes del deploy porque Cloudflare no las aplica solo; `migrations apply` es idempotente (solo corre las que no están en `d1_migrations`). **Todo push a `main` va a producción.** Para probar algo sin publicarlo, usá otra rama: queda como versión subida pero no activa.

El cron de inflación y precios (`triggers.crons` en `wrangler.jsonc`) corre todos los días a las 13:00 UTC.

### Volver atrás

```bash
npx wrangler deployments list        # versiones publicadas
npx wrangler rollback                # vuelve el código a la versión anterior
npx wrangler d1 time-travel info DB  # la D1 guarda 30 días de historia
npx wrangler d1 time-travel restore DB --timestamp=2026-12-05T20:00:00Z
```

Frente a un jar de Spring Boot en una VM: no hay que guardar el jar anterior ni coordinar el reinicio, cada deploy es una versión inmutable y el rollback es instantáneo. La base se restaura a un punto en el tiempo sin dumps propios. Un rollback de código **no** deshace migraciones: si una migración rompe algo, hay que restaurar la D1 con Time Travel o escribir una migración nueva que lo corrija.

## Decisiones de diseño

- **Montos en centavos (enteros)** y fechas ISO 8601 como texto. Cada movimiento tiene `date` (cuándo pasó) y `cash_date` (cuándo se mueve la plata: en tarjeta es el vencimiento del resumen).
- **Restricciones en la base, no solo en el código.** Las reglas del dominio son `CHECK` de SQLite (una tarjeta tiene cierre y vencimiento, una transferencia va a otra cuenta, "mi parte" no supera el total). A diferencia de JPA/Hibernate, acá no hay validación del ORM al persistir: Drizzle es un query builder tipado, así que la base es la última barrera. Ojo: en SQLite un `CHECK` que da `NULL` cuenta como válido, por eso las columnas opcionales llevan `IS NOT NULL` explícito.
- **Sin transacciones interactivas.** D1 no tiene `@Transactional`; la unidad atómica es `db.batch()`. Una compra en cuotas se inserta en un solo batch.
- **Cierre de tarjeta por regla, corregible por resumen.** Muchos bancos no cierran un día fijo: por ejemplo, cierran el último jueves del mes y vencen unos días después (8 la Visa, 13 la Amex). Cada tarjeta guarda esa regla (`closing_day`, `closing_weekday`, `due_offset_days`) y [`src/shared/cards.ts`](src/shared/cards.ts) calcula de ahí el cierre y vencimiento de cada mes; con día de la semana, si `closing_day` es 7 o 20 el cierre es ese día de la semana más cercano a esa fecha, y si no, el último del mes (nunca pasa al mes siguiente). Cambiar la regla solo rige desde el resumen abierto (o el siguiente, si con la regla nueva ya habría cerrado): las fechas viejas de los anteriores quedan guardadas en `card_statements`. Cuando el resumen real trae otras fechas, se cargan en Ajustes → Próximos resúmenes o en el detalle de la tarjeta (misma tabla), y al guardar se recalcula el `cash_date` de los movimientos de ese resumen en adelante y se reescriben solo los que cambian. Una compra entra al primer resumen que cierra ese día o después.
- **El import genera SQL en lugar de llamar a la API.** Son unas 600 filas: por la API serían cientos de requests (cada uno con su sesión, su validación y su propio límite de 10 ms de CPU) y no habría forma de volver atrás si se corta a la mitad. Un `.sql` se aplica de una vez con `wrangler d1 execute`, entra holgado en el límite de 100.000 filas escritas por día, se puede leer y diffear antes de aplicarlo y es reproducible: la misma planilla y el mismo mapeo dan el mismo archivo. Es lo que en Spring sería un script de Flyway con datos en vez de un `CommandLineRunner` que llama a los services.
- **Resumen por mes, saldo por fecha de pago.**
  - El resumen mensual (Inicio) sigue a la planilla para ingresos, "Pagás" y el resultado: cada movimiento cuenta en el mes de su `cash_date`, así que las compras con tarjeta caen en el mes en que vence el resumen.
  - Los conceptos marcados "cuenta el mes siguiente" (el sueldo cobrado a fin de mes) se corren un mes: el sueldo de noviembre aparece en el resumen de diciembre, que es el mes que paga.
  - Los saldos (Disponible, Invertido, Prestado) no se corren: usan la fecha real.
  - Los gastos del mes son dos números con una sola definición (`monthlySummary`), iguales en Inicio, Gastos, Movimientos y el detalle de cada tarjeta:
    - **Consumiste**: los gastos por fecha de compra (`date`). Una compra en cuotas cuenta entera el mes en que se hizo. Los grupos de Gastos y de Inicio siguen este número.
    - **Pagás**: los gastos por mes de `cash_date`; cada cuota cuenta el mes en que vence su resumen.
    - Los dos cuentan solo "mi parte", incluyen lo hecho y lo previsto (también las ocurrencias virtuales de los gastos mensuales) y dejan afuera transferencias (los pagos de resúmenes también, así una cuota no se cuenta dos veces), ajustes y reintegros, que se muestran aparte.
    - El total pagado (con la parte de otros) se muestra aparte y es el que usa el resultado del mes y la Proyección ("Sale").
  - Ingresos excluye los reintegros, que se muestran por separado.
  - El resultado del mes es ingresos + reintegros − total pagado. Transferencias y ajustes no cuentan.
  - Por eso, en los meses con compras de terceros o devoluciones dentro de un resumen, el total pagado y los reintegros dan más que en la planilla, que los neteaba; "mi parte" y el resultado coinciden.
- **La tarjeta es una cuenta de deuda, y el pago es una transferencia explícita.**
  - Una compra con tarjeta suma deuda en la tarjeta y no toca ninguna cuenta; la tarjeta no está en ningún bucket y no entra en el Disponible.
  - Pagar un resumen es una transferencia de una cuenta a la tarjeta, ligada al resumen por `statement_due_date` (tarjeta + vencimiento). Es la única transferencia permitida hacia una tarjeta, y solo se hace desde Agenda.
  - ¿Por qué no descontar sola la compra de la cuenta que paga, como antes? Porque la tarjeta se paga con la plata de todas las cuentas: hasta que pagás no se sabe de cuál sale, y un débito automático contra una cuenta fija la dejaba en negativo mientras las otras tenían plata. Con el pago explícito cada cuenta muestra lo que tiene de verdad, se puede pagar en partes y desde cuentas distintas, y queda registrado qué resumen se pagó. `pays_from_account_id` quedó solo como la cuenta sugerida.
  - El Disponible total es la suma de las cuentas disponibles. Lo que falta pagar de los resúmenes (vencidos y el próximo) se muestra aparte y se resta del total en su vencimiento, en Agenda y en la proyección.
  - La migración `0005` no movió ningún saldo: cada resumen vencido hasta el 5/12/2026 recibió su pago ("Pago resumen (histórico)") desde la cuenta que paga la tarjeta, por el total de sus compras reales, que es lo que la regla vieja ya había descontado. El import genera los mismos pagos.
- **La proyección es nominal y muestra cada mes por separado.**
  - Cada mes muestra lo que entra, lo que sale (los resúmenes de tarjeta en su mes de vencimiento) y lo que queda: ingresos + reintegros − egresos de ese mes, sin arrastrar el anterior. Lo previsto que ya venció cuenta en el mes actual. Las cuotas por vencer y las repeticiones sin fin se guardan una vez y se expanden mes a mes.
  - No se infla ningún monto. Ajustar sueldo y gastos por una inflación esperada mezcla un supuesto con tus datos, y el error se acumula 12 meses.
  - La inflación se muestra solo como referencia ("gastaste 0,9% más que el mes pasado, ajustado por inflación").
  - Todo en pesos: las cuentas en USD quedan afuera de los totales hasta que haga falta un tipo de cambio.
- **Ocurrencias virtuales en lugar de filas pregeneradas.** En una app Spring lo habitual sería un job que crea las filas de los próximos meses. Acá no: una serie sin fin no tiene "próximos meses" finitos, cada fila pregenerada gasta del cupo de 100.000 filas escritas por día de D1, y cuando cambia el monto (te aumentan el alquiler) habría que buscar y reescribir todas las filas futuras. Con ocurrencias virtuales solo se escribe lo que pasó de verdad; lo que viene se calcula en cada lectura a partir de la última fila confirmada, así que un monto corregido ya se refleja en todos los meses siguientes.
- **Cron Triggers en lugar de `@Scheduled`.** En Spring, `@Scheduled(cron = …)` corre dentro de la JVM que ya está levantada. Un Worker no está corriendo entre requests: Cloudflare lo despierta a la hora del cron y llama a su handler `scheduled()`, con el mismo límite de CPU que un request (el tiempo esperando la API del BCRA no cuenta). No hay que cuidar que dos instancias no corran el mismo job: hay una sola invocación por disparo.
- **Preact en lugar de React:** misma API (hooks, JSX) en unos 4 KB, y `preact/compat` permite usar componentes React como el carrusel de Inicio.
- **Login propio** (sin Cloudflare Access), contra la tabla de usuarios en D1. Es lo que en Spring Security sería un `formLogin` con `JdbcUserDetailsManager`, pero escrito a mano en unas 100 líneas porque en Workers no hay framework de seguridad:
  - **Contraseña con PBKDF2-SHA256 a 50.000 iteraciones**, sal por usuario y pepper. Es menos de lo que se recomienda hoy (600k), pero el plan gratuito da 10 ms de CPU por request y 50k ya ronda los 7 ms. El pepper y una contraseña larga compensan. bcrypt/argon2 no están en WebCrypto.
  - **Sesiones en D1, no JWT.** La cookie lleva un token al azar y la base guarda solo su SHA-256. Así el logout y el cambio de contraseña cortan las sesiones al instante (un JWT sigue valiendo hasta que vence). La sesión se extiende como mucho una vez por día para no escribir en D1 en cada request.
  - **CSRF:** la cookie es `SameSite=Strict` y además el middleware `csrf` de Hono rechaza formularios de otro origen. Es el equivalente al `CsrfFilter` de Spring, pero por chequeo de `Origin` en lugar de token, que alcanza porque la API solo acepta JSON del mismo origen.
  - **Límite de intentos:** 5 logins fallidos en 15 minutos bloquean ese email (venga de donde venga) y esa IP (para cualquier email). Así nadie prueba contraseñas sin límite, y los errores de tipeo de un usuario no bloquean a otro. Poner mal la contraseña actual al cambiarla suma a la misma cuenta, así una sesión robada no sirve para adivinarla.
  - **Cambio de contraseña:** pide la actual aunque haya sesión, usa sal nueva y las iteraciones vigentes, y cierra las demás sesiones del usuario (las de otros dispositivos) dejando la del que la cambió.
- **Multiusuario en una sola base.** Cada tabla con datos de un usuario (cuentas, grupos, conceptos, series, movimientos, correcciones de resumen, meses omitidos, posiciones) tiene `user_id`, y cada consulta filtra por el usuario de la sesión. La inflación, la caché de precios y el estado del cron son de todos. En Spring esto se suele resolver con `@TenantId` o un `@Filter` de Hibernate que agrega el `WHERE` solo; con Drizzle no hay esa capa, así que el filtro es explícito en cada ruta, y cada id que llega en un body (cuenta, concepto, grupo, cuenta de pago, serie) se busca dentro del usuario antes de usarlo: un id ajeno da 404/400 como si no existiera. Eso es la defensa contra IDOR, y [`test/tenancy.test.ts`](test/tenancy.test.ts) corre la app real con dos usuarios para comprobarlo. La migración `0004` agrega la columna nullable (SQLite no deja agregar una foreign key `NOT NULL`), asigna todo lo existente al primer usuario y usa triggers para que nunca quede `NULL`; los nombres pasan a ser únicos por usuario.
- **La moneda sale de la cuenta.** Un movimiento hereda la moneda de su cuenta; por ahora no hay transferencias entre cuentas de distinta moneda.

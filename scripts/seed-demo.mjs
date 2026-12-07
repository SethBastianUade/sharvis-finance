// Fills a demo user with fictional data through the public API, so every domain rule applies (cuotas, card due
// dates, series, statement payments). Refuses to run if the user already has any account besides Efectivo.
//
//   BASE=https://… EMAIL=demo@example.com PASSWORD=… node scripts/seed-demo.mjs
//
// Create the user first with `npm run set-password -- demo@example.com --remote --random` (it seeds the template).
// To re-seed, wipe that user's rows in D1 (see README → Usuarios) and run this again.

const { BASE, EMAIL, PASSWORD } = process.env;
if (!BASE || !EMAIL || !PASSWORD) throw new Error("Faltan BASE, EMAIL o PASSWORD");

let cookie = "";
async function api(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { "content-type": "application/json", origin: BASE, cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(data)} ${body ? JSON.stringify(body) : ""}`);
  return data;
}

const pesos = (n) => Math.round(n * 100);
const pad = (n) => String(n).padStart(2, "0");
// Today in Argentina, like the Worker's todayAR().
const today = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const [ty, tm, td] = today.split("-").map(Number);
/** Date `k` months from the current one (k ≤ 0 is the past), day clamped to 28. */
const dateAt = (k, day) => {
  const d = new Date(Date.UTC(ty, tm - 1 + k, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(Math.min(day, 28))}`;
};
const MONTHS = [-4, -3, -2, -1, 0];

await api("POST", "/login", { email: EMAIL, password: PASSWORD });

const existing = await api("GET", "/accounts");
if (existing.some((a) => a.name !== "Efectivo")) {
  console.error("Este usuario ya tiene datos (cuentas además de Efectivo): no hago nada.");
  process.exit(1);
}

const concepts = await api("GET", "/concepts");
const concept = (name) => {
  const c = concepts.find((x) => x.name === name);
  if (!c) throw new Error(`Falta el concepto ${name} de la plantilla`);
  return c.id;
};

const counts = { accounts: 0, movements: 0, confirmed: 0, statementsPaid: 0, positions: 0 };
const account = async (a) => (counts.accounts++, (await api("POST", "/accounts", a)).id);
const banco = await account({ name: "Banco", kind: "banco", bucket: "disponible" });
const billetera = await account({ name: "Billetera virtual", kind: "billetera", bucket: "disponible" });
// Same default rule as the Ajustes form: closes the last Thursday of the month, due 8 days later.
const visa = await account({ name: "Tarjeta Visa demo", kind: "tarjeta", closingDay: 25, closingWeekday: 4, dueOffsetDays: 8, paysFromAccountId: banco });
const broker = await account({ name: "Broker demo", kind: "broker", bucket: "invertido" });

const mov = async (m) => {
  const status = m.status ?? (m.date > today ? "previsto" : "real");
  const r = await api("POST", "/movements", { ...m, status, amountCents: pesos(m.amount), amount: undefined });
  counts.movements += r.ids.length;
  return r;
};

// Opening balances, on the first day of the first month.
const start = dateAt(-4, 1);
await mov({ kind: "ajuste", date: start, accountId: banco, amount: 450_000, note: "Saldo inicial" });
await mov({ kind: "ajuste", date: start, accountId: billetera, amount: 120_000, note: "Saldo inicial" });

// Endless monthly series; the past months are confirmed below from Agenda's overdue list.
await mov({ kind: "ingreso", date: dateAt(-4, 2), accountId: banco, conceptId: concept("Sueldo"), amount: 1_200_000, repeat: { mode: "monthly" }, note: "Sueldo" });
await mov({ kind: "gasto", date: dateAt(-4, 5), accountId: banco, conceptId: concept("Alquiler"), amount: 380_000, repeat: { mode: "monthly" } });

// Small deterministic jitter so months don't look copy-pasted.
const jitter = (base, k, i = 0) => Math.round(base * (1 + (((k * 7 + i * 13) % 11) - 5) / 50));
for (const k of MONTHS) {
  const g = (day, accountId, name, amount, extra = {}) => mov({ kind: "gasto", date: dateAt(k, day), accountId, conceptId: concept(name), amount, ...extra });
  await g(8, banco, "Luz", jitter(28_000, k));
  await g(10, banco, "Gas", jitter(18_000, k, 1));
  await g(12, banco, "Internet", 24_000);
  await g(14, billetera, "Celular", 16_500);
  for (const [i, day] of [3, 10, 17, 24].entries()) await g(day, i % 2 ? billetera : visa, "Supermercado", jitter(62_000, k, i));
  await g(6, billetera, "Transporte público", jitter(14_000, k, 2));
  await g(19, visa, "Nafta", jitter(38_000, k, 3));
  await g(13, billetera, "Salidas", jitter(35_000, k, 4));
  await g(26, visa, "Salidas", jitter(42_000, k, 5));
  await g(1, visa, "Suscripciones", 9_900, { note: "Streaming" });
  await g(4, visa, "Suscripciones", 5_500, { note: "Música" });
  await mov({ kind: "transfer", date: dateAt(k, 3), accountId: banco, toAccountId: billetera, amount: 150_000, note: "Para gastos del mes" });
}
// Card specials: a purchase in 6 cuotas and a dinner shared 50/50.
await mov({ kind: "gasto", date: dateAt(-3, 15), accountId: visa, conceptId: concept("Ropa"), amount: 270_000, installments: 6, note: "Campera (6 cuotas)" });
await mov({ kind: "gasto", date: dateAt(-1, 21), accountId: visa, conceptId: concept("Salidas"), amount: 96_000, share: { mode: "pct", value: 50 }, note: "Cena compartida" });
// One expected one-off next month.
await mov({ kind: "gasto", date: dateAt(1, 15), accountId: banco, conceptId: concept("Regalos"), amount: 60_000, status: "previsto", note: "Regalo de cumpleaños" });

// Agenda: confirm past months of the series and pay every past-due card statement from Banco on its due date.
const due = await api("GET", "/agenda/due");
for (const line of due.overdue.sort((a, b) => a.cashDate.localeCompare(b.cashDate))) {
  if (line.type === "statement") {
    await api("POST", "/agenda/confirm", { type: "statement", accountId: line.accountId, dueDate: line.cashDate, fromAccountId: banco, date: line.cashDate });
    counts.statementsPaid++;
  } else if (line.key.startsWith("v:")) {
    const [, seriesId, seriesIndex] = line.key.split(":").map(Number);
    await api("POST", "/agenda/confirm", { type: "virtual", seriesId, seriesIndex });
    counts.confirmed++;
  }
}

// Investments already held (no funding transfer). Prices × 1e6; letras/bonos per 100 VN, cripto in USD.
const e = (n, scale) => Math.round(n * scale);
const position = async (p) => (counts.positions++, api("POST", "/investments", { accountId: broker, funding: { mode: "none" }, ...p }));
await position({ type: "cedear", ticker: "SPY", quantityE8: e(15, 1e8), avgPriceE6: e(19_500, 1e6), priceMode: "auto" });
await position({ type: "bono", ticker: "AL30", quantityE8: e(300, 1e8), avgPriceE6: e(80_000, 1e6), priceMode: "auto" });
await position({ type: "cripto", ticker: "BTC", quantityE8: e(0.004, 1e8), avgPriceE6: e(40_000, 1e6), priceMode: "auto" });
await position({ type: "otro", ticker: "MONEYMARKET", quantityE8: e(250_000, 1e8), avgPriceE6: e(1, 1e6), priceMode: "manual", manualPriceE6: e(1.035, 1e6) });
await api("POST", "/investments/refresh").catch((e) => console.warn("No se pudieron actualizar precios:", e.message));

console.log("Listo:", counts);

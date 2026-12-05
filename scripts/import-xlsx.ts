// Turns the spreadsheet into import/out/import.sql (+ review.md). Usage: npm run import -- [file.xlsx]
// Then: wrangler d1 execute DB --local --file import/out/import.sql  (and --remote once it looks right).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { todayAR } from "../src/shared/dates.ts";
import { formatMoney } from "../src/shared/money.ts";
import { buildImport, toReviewMd, toSql, type Mapping, type Sheet } from "./lib/import-core.ts";

const file = process.argv[2] ?? readdirSync(".").find((f) => f.endsWith(".xlsx"));
if (!file) {
  console.error("No encontré ningún .xlsx en la carpeta. Uso: npm run import -- <archivo.xlsx>");
  process.exit(1);
}
let mapping: Mapping;
try {
  mapping = JSON.parse(readFileSync("import/mapping.json", "utf8"));
} catch {
  console.error("Falta import/mapping.json: copiá import/mapping.example.json y completalo con tus filas.");
  process.exit(1);
}

const wb = XLSX.read(readFileSync(file), { cellDates: true, cellFormula: true });
const sheets: Sheet[] = wb.SheetNames.map((name) => {
  const ws = wb.Sheets[name]!;
  const range = XLSX.utils.decode_range(ws["!ref"] ?? "A1:A1");
  const rows: Sheet["rows"] = [];
  for (let r = 0; r <= range.e.r; r++) {
    rows[r] = [];
    for (let c = 0; c <= range.e.c; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (!cell || cell.v === undefined) continue;
      const v = cell.v instanceof Date ? cell.v.toISOString().slice(0, 10) : typeof cell.v === "boolean" ? null : cell.v;
      rows[r]![c] = { v, formula: !!cell.f };
    }
  }
  return { name, rows };
});

const res = buildImport(sheets, mapping, todayAR());
mkdirSync("import/out", { recursive: true });
writeFileSync("import/out/import.sql", toSql(res, mapping));
writeFileSync("import/out/review.md", toReviewMd(res, (c) => formatMoney(c)));

const count = (pick: (m: (typeof res.movements)[number]) => string) =>
  Object.entries(res.movements.reduce<Record<string, number>>((acc, m) => ((acc[pick(m)] = (acc[pick(m)] ?? 0) + 1), acc), {}))
    .sort()
    .map(([k, n]) => `${k}: ${n}`)
    .join(", ");
console.log(`Movimientos: ${res.movements.length} (series: ${res.series.length})`);
console.log(`  por año (fecha de caja): ${count((m) => m.cashDate.slice(0, 4))}`);
console.log(`  por tipo: ${count((m) => `${m.kind}/${m.status}`)}`);
console.log(`  por cuenta: ${count((m) => m.account)}`);
const off = res.reconciliation.filter((r) => r.totalCents !== null && r.totalCents !== r.sumCents).length;
console.log(`A revisar: ${res.review.length} · resúmenes con diferencia: ${off}/${res.reconciliation.length}`);
console.log("Escribí import/out/import.sql y import/out/review.md");

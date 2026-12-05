// Starter data for a new user: typical groups and concepts (no amounts) and a cash account. Each insert runs only
// while the user has none of that kind, so re-running set-password on an existing user changes nothing.
const q = (s: string) => `'${s.replaceAll("'", "''")}'`;

const GROUPS: [name: string, essential: boolean][] = [
  ["Vivienda", true], ["Servicios", true], ["Supermercado", true], ["Transporte", true], ["Salud", true], ["Educación", true],
  ["Ocio", false], ["Compras", false], ["Ingresos", false], ["Reintegros", false],
];

const CONCEPTS: [name: string, group: string, kind: "gasto" | "ingreso" | "reintegro", appliesNextMonth?: boolean][] = [
  ["Alquiler", "Vivienda", "gasto"], ["Expensas", "Vivienda", "gasto"],
  ["Luz", "Servicios", "gasto"], ["Gas", "Servicios", "gasto"], ["Agua", "Servicios", "gasto"], ["Internet", "Servicios", "gasto"], ["Celular", "Servicios", "gasto"],
  ["Supermercado", "Supermercado", "gasto"],
  ["Nafta", "Transporte", "gasto"], ["Transporte público", "Transporte", "gasto"],
  ["Prepaga", "Salud", "gasto"], ["Farmacia", "Salud", "gasto"],
  ["Cursos", "Educación", "gasto"],
  ["Salidas", "Ocio", "gasto"], ["Delivery", "Ocio", "gasto"], ["Suscripciones", "Ocio", "gasto"], ["Viajes", "Ocio", "gasto"],
  ["Ropa", "Compras", "gasto"], ["Regalos", "Compras", "gasto"],
  ["Sueldo", "Ingresos", "ingreso", true], ["Otros ingresos", "Ingresos", "ingreso"],
  ["Reintegros", "Reintegros", "reintegro"],
];

/** Statements that seed the template for the user with `email`. */
export function templateSql(email: string): string[] {
  const u = `(SELECT id FROM users WHERE email = ${q(email)})`;
  const none = (table: string) => `NOT EXISTS (SELECT 1 FROM ${table} WHERE user_id = ${u})`;
  // Multi-row VALUES, not UNION ALL: D1 caps compound SELECTs at a few terms, VALUES lists are exempt.
  const values = (rows: string[]) => `(VALUES ${rows.map((r) => `(${r})`).join(", ")})`;
  return [
    `INSERT INTO groups (user_id, name, essential) SELECT ${u}, column1, column2 FROM ${values(GROUPS.map(([n, e]) => `${q(n)}, ${e ? 1 : 0}`))} WHERE ${none("groups")};`,
    `INSERT INTO concepts (user_id, name, group_id, kind, applies_next_month) SELECT ${u}, c.column1, g.id, c.column3, c.column4 FROM ${values(
      CONCEPTS.map(([n, g, k, next]) => `${q(n)}, ${q(g)}, ${q(k)}, ${next ? 1 : 0}`),
    )} c JOIN groups g ON g.user_id = ${u} AND g.name = c.column2 WHERE ${none("concepts")};`,
    `INSERT INTO accounts (user_id, name, kind, bucket, currency) SELECT ${u}, 'Efectivo', 'efectivo', 'disponible', 'ARS' WHERE ${none("accounts")};`,
  ];
}

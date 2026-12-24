import { describe, expect, it } from "vitest";
import { accountIcon, movementIcon } from "../src/web/icons";

const gasto = (conceptName: string | null, groupName: string | null = null) => movementIcon({ kind: "gasto", conceptName, groupName });

describe("movementIcon", () => {
  it("goes by kind for everything but expenses", () => {
    expect(movementIcon({ kind: "transfer" })).toBe("transfer");
    expect(movementIcon({ kind: "ajuste" })).toBe("adjust");
    expect(movementIcon({ kind: "ingreso", conceptName: "Alquiler" })).toBe("income");
  });
  it("matches words ignoring case and accents, plurals included", () => {
    expect(gasto("Almacén")).toBe("cart");
    expect(gasto("Médico")).toBe("health");
    expect(gasto("Expensas")).toBe("house");
    expect(gasto("Suscripciones")).toBe("repeat");
    expect(gasto("Gas")).toBe("bolt");
  });
  it("does not match inside other words", () => {
    expect(gasto("Gastos varios")).toBe("tag");
    expect(gasto("Gastos de tarjeta")).toBe("card");
    expect(gasto("Luzca")).toBe("tag");
    expect(gasto("Barbería")).toBe("tag");
  });
  it("tries the concept before the group, then falls back to tag", () => {
    expect(gasto("Nafta", "Salidas")).toBe("car");
    expect(gasto("Varios", "Transporte")).toBe("bus");
    expect(gasto(null)).toBe("tag");
  });
});

it("accountIcon maps each kind", () => {
  expect(["banco", "billetera", "efectivo", "broker", "prestamos", "tarjeta"].map(accountIcon)).toEqual(["bank", "wallet", "cash", "chart", "people", "card"]);
});

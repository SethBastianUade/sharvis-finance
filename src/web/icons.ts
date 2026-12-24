// Which icon a row gets, guessed from generic household words in the concept (then group) name.
import { fold } from "../shared/text";
import type { IconName } from "./components/Icon";

// Order matters: the first rule that matches wins, so "nafta con tarjeta" is a car and "tarjeta" comes last.
const RULES: [IconName, string][] = [
  ["cart", "supermercado|super|almacen|verduleria|carniceria|panaderia|kiosco|mercado|compra"],
  ["house", "alquiler|expensa|hogar|casa|vivienda|mueble|ferreteria"],
  ["car", "nafta|gasoil|combustible|peaje|estacionamiento|cochera|auto|moto|patente|mecanico"],
  ["bus", "colectivo|subte|transporte|tren|uber|taxi|cabify|boleto"],
  ["glass", "salida|bar|boliche|trago|cerveza"],
  ["food", "restaurante|restaurant|delivery|comida|almuerzo|cena|cafe|cafeteria|vianda"],
  ["phone", "celular|telefono|telefonia"],
  ["wifi", "internet|wifi|cable"],
  ["bolt", "luz|gas|agua|electricidad|servicio"],
  ["health", "farmacia|prepaga|medico|medica|salud|obra social|dentista|odontologo|remedio|terapia|psicologo|gimnasio|gym"],
  ["book", "curso|facultad|universidad|colegio|escuela|libro|libreria|educacion|estudio|cuota escolar"],
  ["shirt", "ropa|calzado|zapatilla|indumentaria"],
  ["gift", "regalo|cumpleano|donacion"],
  ["plane", "viaje|vacacion|hotel|vuelo|pasaje|turismo"],
  ["repeat", "suscripcion|suscripciones|streaming|abono|membresia"],
  ["bank", "impuesto|monotributo|banco|comision|interes|intereses|seguro"],
  ["card", "tarjeta"],
];
const MATCHERS = RULES.map(([icon, words]) => [icon, new RegExp(`\\b(?:${words})(?:e?s)?\\b`)] as const);

export function movementIcon(m: { kind: "gasto" | "ingreso" | "transfer" | "ajuste"; conceptName?: string | null; groupName?: string | null }): IconName {
  if (m.kind === "transfer") return "transfer";
  if (m.kind === "ajuste") return "adjust";
  if (m.kind === "ingreso") return "income";
  for (const name of [m.conceptName, m.groupName]) {
    const text = fold(name ?? "");
    const hit = MATCHERS.find(([, re]) => re.test(text));
    if (hit) return hit[0];
  }
  return "tag";
}

const ACCOUNTS: Record<string, IconName> = { banco: "bank", billetera: "wallet", efectivo: "cash", broker: "chart", prestamos: "people", tarjeta: "card" };
export const accountIcon = (kind: string): IconName => ACCOUNTS[kind] ?? "wallet";

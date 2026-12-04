import type { RemitoIssuer } from "@/lib/remitos";

export type QuoteStatus = "borrador" | "enviado" | "aceptado" | "rechazado" | "anulado";
/** Estado que se muestra: "vencido" sale de la fecha de validez, no se guarda. */
export type QuoteShown = QuoteStatus | "vencido";

export const QUOTE_STATUS: Record<QuoteShown, { label: string; tone: "neutral" | "info" | "accent" | "danger" | "warn" }> = {
  borrador: { label: "Borrador", tone: "neutral" },
  enviado: { label: "Enviado", tone: "info" },
  aceptado: { label: "Aceptado", tone: "accent" },
  rechazado: { label: "Rechazado", tone: "danger" },
  vencido: { label: "Vencido", tone: "warn" },
  anulado: { label: "Anulado", tone: "neutral" },
};

export const EVENT_TEXT: Record<string, string> = {
  creado: "Presupuesto creado", editado: "Se modificó", enviado: "Marcado como enviado", visto: "El cliente abrió el link",
  aceptado: "Aceptado", rechazado: "Rechazado", anulado: "Anulado", reabierto: "Volvió a borrador", duplicado: "Duplicado de otro presupuesto",
  remito: "Se hizo el remito", importado: "Traído del cotizador anterior", impreso: "Impreso / descargado en PDF", nota: "Nota",
};

export const quoteLabel = (n: number | null) => (n ? `P-${String(n).padStart(4, "0")}` : "P-____");

export const todayBA = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

export function shownStatus(q: { status: string; valid_until: string | null }, today = todayBA()): QuoteShown {
  if ((q.status === "borrador" || q.status === "enviado") && q.valid_until && q.valid_until < today) return "vencido";
  return q.status as QuoteStatus;
}

export type QuoteLine = { description: string; detail: string; quantity: number; unit: string; unit_price: number; cost?: number | null };

export function quoteTotals(lines: QuoteLine[], ivaPct: number) {
  const subtotal = round2(lines.reduce((a, l) => a + (Number(l.quantity) || 0) * (Number(l.unit_price) || 0), 0));
  const iva = round2(subtotal * (Number(ivaPct) || 0) / 100);
  const withCost = lines.filter((l) => l.cost !== null && l.cost !== undefined && !Number.isNaN(Number(l.cost)));
  const cost = withCost.length ? round2(withCost.reduce((a, l) => a + (Number(l.quantity) || 0) * Number(l.cost), 0)) : null;
  const costedSales = round2(withCost.reduce((a, l) => a + (Number(l.quantity) || 0) * (Number(l.unit_price) || 0), 0));
  return { subtotal, iva, total: round2(subtotal + iva), cost, margin: cost !== null && costedSales > 0 ? (costedSales - cost) / costedSales : null };
}
const round2 = (n: number) => Math.round(n * 100) / 100;

export type QuoteSheetData = {
  number: number | null;
  issuedOn: string;               // YYYY-MM-DD
  validUntil: string | null;
  recipient: { name: string; address: string; iva: string; cuit: string; attention: string };
  reference: string;
  items: QuoteLine[];
  ivaPct: number;
  showIva: boolean;
  notes: string;
  paymentTerms: string;
  deliveryTerms: string;
  footer: string;
  issuer: RemitoIssuer;
  status?: QuoteShown;
};

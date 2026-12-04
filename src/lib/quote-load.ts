import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RemitoIssuer } from "@/lib/remitos";
import { qrSvg as makeQr } from "@/lib/qr";
import { appOrigin, loadQrSettings } from "@/lib/remito-load";
import { shownStatus, type QuoteLine, type QuoteSheetData } from "@/lib/quotes";

export type QuoteRow = {
  id: string; org_id: string; number: number; issued_on: string; valid_until: string | null; status: string;
  customer_id: string | null; recipient_name: string; recipient_address: string | null; recipient_cuit: string | null; recipient_iva: string | null; attention: string | null;
  reference: string | null; notes: string | null; payment_terms: string | null; delivery_terms: string | null;
  iva_pct: number; show_iva: boolean; subtotal: number; iva_amount: number; total: number; cost_total: number | null;
  public_token: string; views: number; last_view_at: string | null; sent_at: string | null; decided_at: string | null; decision_note: string | null;
  remito_id: string | null; purchase_order_id: string | null; created_at: string; updated_at: string;
};
export type QuoteItemRow = { id: string; line_no: number; description: string; detail: string | null; quantity: number; unit: string | null; unit_price: number; cost: number | null; price_list_id: string | null };
export type QuoteEventRow = { id: string; kind: string; note: string | null; actor: string | null; created_at: string; created_by: string | null };

export async function loadIssuer(sb: SupabaseClient, org: string): Promise<RemitoIssuer> {
  const { data: set } = await sb.from("remito_settings").select("*").eq("org_id", org).maybeSingle();
  return {
    name: set?.issuer_name ?? "Ibarra Insumos", address: set?.address_line ?? "", phones: set?.phones_line ?? "", iva: set?.iva_condition ?? "",
    cuit: set?.cuit ?? "", iibb: set?.iibb ?? "", start: set?.start_date ?? "", whatsapp: set?.whatsapp ?? null,
  };
}

export type QuoteSettings = { next_number: number; valid_days: number; iva_pct: number; payment_terms: string; delivery_terms: string; footer: string };
export const QUOTE_SETTINGS_DEFAULT: QuoteSettings = {
  next_number: 1, valid_days: 15, iva_pct: 21, payment_terms: "Transferencia bancaria. Pago a convenir.",
  delivery_terms: "Entrega en 48 a 72 hs hábiles en CABA.", footer: "Precios expresados en pesos argentinos. Sujetos a disponibilidad de stock al momento de confirmar.",
};
export async function loadQuoteSettings(sb: SupabaseClient, org: string): Promise<QuoteSettings> {
  const { data } = await sb.from("quote_settings").select("next_number, valid_days, iva_pct, payment_terms, delivery_terms, footer").eq("org_id", org).maybeSingle();
  return { ...QUOTE_SETTINGS_DEFAULT, ...(data ?? {}), iva_pct: Number(data?.iva_pct ?? 21) } as QuoteSettings;
}

export const toLines = (items: QuoteItemRow[]): QuoteLine[] =>
  items.map((i) => ({ description: i.description, detail: i.detail ?? "", quantity: Number(i.quantity), unit: i.unit ?? "", unit_price: Number(i.unit_price), cost: i.cost === null ? null : Number(i.cost) }));

export function sheetFrom(q: QuoteRow, items: QuoteItemRow[], issuer: RemitoIssuer, footer: string): QuoteSheetData {
  return {
    number: q.number, issuedOn: q.issued_on, validUntil: q.valid_until,
    recipient: { name: q.recipient_name, address: q.recipient_address ?? "", iva: q.recipient_iva ?? "", cuit: q.recipient_cuit ?? "", attention: q.attention ?? "" },
    reference: q.reference ?? "", items: toLines(items), ivaPct: Number(q.iva_pct), showIva: q.show_iva, notes: q.notes ?? "",
    paymentTerms: q.payment_terms ?? "", deliveryTerms: q.delivery_terms ?? "", footer, issuer, status: shownStatus(q),
  };
}

export const quotePublicUrl = async (token: string) => `${await appOrigin()}/q/${token}`;

/** Todo lo de un presupuesto: datos, renglones, historial, hoja lista para imprimir y QR al link del cliente. */
export async function loadQuote(sb: SupabaseClient, org: string, id: string) {
  const [{ data: q }, { data: items }, { data: events }, issuer, qs, qrSet] = await Promise.all([
    sb.from("quotes").select("*").eq("id", id).eq("org_id", org).maybeSingle(),
    sb.from("quote_items").select("id, line_no, description, detail, quantity, unit, unit_price, cost, price_list_id").eq("quote_id", id).order("line_no"),
    sb.from("quote_events").select("id, kind, note, actor, created_at, created_by").eq("quote_id", id).order("created_at"),
    loadIssuer(sb, org),
    loadQuoteSettings(sb, org),
    loadQrSettings(sb, org),
  ]);
  if (!q) return null;
  const row = q as QuoteRow;
  const its = (items ?? []) as QuoteItemRow[];
  const link = await quotePublicUrl(row.public_token);
  const qr = await makeQr(link, { color: qrSet.color, logo: qrSet.logo });
  return { row, items: its, events: (events ?? []) as QuoteEventRow[], sheet: sheetFrom(row, its, issuer, qs.footer), qrSvg: qr, link, issuer, settings: qs };
}

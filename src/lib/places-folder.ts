import type { DeliveryLine } from "@/lib/delivery-items";
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * "Carpeta" por lugar: junta todo lo de un hospital u organismo (órdenes, remitos, entregas, facturas) aunque esté
 * escrito distinto en cada lado ("H. Infecciosas Dr. Francisco J. Muñiz" = "423 - HTAL. FRANCISCO J.MUÑIZ").
 * Primero vale el vínculo con la OC; si no hay, se compara por las palabras importantes del nombre.
 */
const GENERIC = new Set(("h htal hosp hospital gral general agudos dr dra de del la el los las y e en infecciosas ninos niños pediatria pediatría " +
  "rehabilitacion rehabilitación odontologico odontológico odontologia odontología dir direccion dirección ministerio subsecretaria subsecretaría " +
  "centro salud nº n° nro cai upe ente autarquico autárquico gestion gestión de la ciudad caba buenos aires sede deposito depósito " +
  "nino niño especializado infantil materno").split(" "));
export const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export const addressKey = (a: string) => fold(a).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
export function tokens(name: string) {
  return fold(name).replace(/^\s*\d+\s*-\s*/, "").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !GENERIC.has(w) && !/^\d+$/.test(w));
}
const displayName = (s: string) => s.replace(/^\s*\d+\s*-\s*/, "").replace(/\bHTAL[.,]?\s*/i, "Hospital ").replace(/\s+/g, " ").trim()
  .toLowerCase().replace(/(^|[\s(./-])([a-záéíóúñ])/g, (_, a, b) => a + b.toUpperCase()).replace(/\b(De|Del|La|El|Los|Las|Y|Para)\b/g, (w) => w.toLowerCase());

export type FolderOrder = { id: string; number: string; issue_date: string | null; status: string; total: number; currency: string; delivered_pct: number; due_date: string | null };
export type FolderRemito = { id: string; number: number; pos: number; issued_at: string; status: string; oc: string | null; po_id: string | null; name: string; items: string };
export type FolderDelivery = { id: string; place: string; note: string | null; status: string; delivered_on: string | null; oc: string | null; address: string | null; items: DeliveryLine[] };
export type FolderInvoice = { id: string; label: string; issue_date: string; total: number; balance: number; status: string; po_id: string | null };
export type Folder = {
  slug: string; name: string; codes: string[]; address: string | null; cuit: string | null; customerIds: string[];
  orders: FolderOrder[]; remitos: FolderRemito[]; deliveries: FolderDelivery[]; invoices: FolderInvoice[];
  awarded: number; lastActivity: string | null;
};

export async function loadFolders(sb: SupabaseClient, org: string): Promise<Folder[]> {
  const [cust, pos, sum, rem, items, board, inv] = await Promise.all([
    sb.from("customers").select("id, name, address, cuit").eq("org_id", org),
    sb.from("purchase_orders").select("id, bac_number, customer_id, issue_date, status, total_amount, net_amount, currency").eq("org_id", org).neq("status", "anulada").limit(5000),
    sb.from("po_delivery_summary").select("purchase_order_id, delivered_pct, due_date").eq("org_id", org),
    sb.from("remitos").select("id, number, point_of_sale, issued_at, status, oc_number, purchase_order_id, recipient_name, recipient_address, customer_id").eq("org_id", org).order("issued_at", { ascending: false }).limit(5000),
    sb.from("remito_items").select("remito_id, description, quantity").eq("org_id", org).order("line_no").limit(20000),
    sb.from("delivery_board").select("id, place, address, note, status, delivered_on, oc_text, oc_refs, items").eq("org_id", org).limit(5000),
    sb.from("invoice_balances").select("invoice_id, customer_id, purchase_order_id, invoice_type, point_of_sale, number, issue_date, total_amount, balance, collection_status").eq("org_id", org).limit(5000),
  ]);

  // Carpetas = organismos (los repetidos con el mismo nombre van juntos)
  const folders = new Map<string, Folder>();
  const byCustomer = new Map<string, Folder>();
  for (const c of (cust.data ?? []) as { id: string; name: string; address: string | null; cuit: string | null }[]) {
    const key = tokens(c.name).join(" ") || c.id;
    const code = c.name.match(/^\s*(\d+)\s*-/)?.[1];
    const f = folders.get(key) ?? { slug: c.id, name: displayName(c.name), codes: [], address: null, cuit: null, customerIds: [], orders: [], remitos: [], deliveries: [], invoices: [], awarded: 0, lastActivity: null };
    f.customerIds.push(c.id); if (code && !f.codes.includes(code)) f.codes.push(code);
    f.address ??= c.address; f.cuit ??= c.cuit;
    folders.set(key, f); byCustomer.set(c.id, f);
  }
  const all = [...folders.values()];
  const tok = new Map(all.map((f) => [f, new Set(tokens(f.name))]));
  /** Carpeta que más se parece a un nombre escrito a mano; si no hay ninguna clara, una carpeta nueva para ese lugar. */
  const byName = (name: string, address?: string | null): Folder => {
    const t = tokens(name);
    let best: Folder | null = null, score = 0, tie = false;
    for (const f of all) {
      const s = t.filter((w) => tok.get(f)!.has(w)).length;
      if (s > score) { best = f; score = s; tie = false; } else if (s === score && s > 0) tie = true;
    }
    if (best && score >= 1 && !tie) return best;
    const key = `x:${t.join(" ") || fold(name).trim()}`;
    let f = folders.get(key);
    if (!f) {
      f = { slug: `x-${encodeURIComponent((t.join("-") || fold(name).replace(/\s+/g, "-")).slice(0, 80))}`, name: displayName(name), codes: [], address: address ?? null, cuit: null, customerIds: [], orders: [], remitos: [], deliveries: [], invoices: [], awarded: 0, lastActivity: null };
      folders.set(key, f);
    }
    f.address ??= address ?? null;
    return f;
  };

  const sumMap = new Map(((sum.data ?? []) as { purchase_order_id: string; delivered_pct: number | null; due_date: string | null }[]).map((x) => [x.purchase_order_id, x]));
  const poFolder = new Map<string, Folder>();
  const poByNumber = new Map<string, string>();
  for (const p of (pos.data ?? []) as { id: string; bac_number: string | null; customer_id: string | null; issue_date: string | null; status: string; total_amount: string | null; net_amount: string | null; currency: string }[]) {
    const f = p.customer_id ? byCustomer.get(p.customer_id) : undefined;
    if (p.bac_number) poByNumber.set(p.bac_number.toUpperCase(), p.id);
    if (!f) continue;
    poFolder.set(p.id, f);
    const total = Number(p.total_amount ?? p.net_amount ?? 0);
    f.orders.push({ id: p.id, number: p.bac_number ?? "—", issue_date: p.issue_date, status: p.status, total, currency: p.currency, delivered_pct: Number(sumMap.get(p.id)?.delivered_pct ?? 0), due_date: sumMap.get(p.id)?.due_date ?? null });
    if (p.currency === "ARS") f.awarded += total;
  }

  const itemsBy = new Map<string, string[]>();
  for (const i of (items.data ?? []) as { remito_id: string; description: string; quantity: string }[]) {
    const l = itemsBy.get(i.remito_id) ?? [];
    if (l.length < 4) l.push(`${Number(i.quantity).toLocaleString("es-AR")} ${i.description.toLowerCase()}`);
    itemsBy.set(i.remito_id, l);
  }
  for (const r of (rem.data ?? []) as { id: string; number: number; point_of_sale: number; issued_at: string; status: string; oc_number: string | null; purchase_order_id: string | null; recipient_name: string; recipient_address: string | null; customer_id: string | null }[]) {
    const po = r.purchase_order_id ?? (r.oc_number ? poByNumber.get(r.oc_number.toUpperCase()) ?? null : null);
    const f = (po && poFolder.get(po)) || (r.customer_id && byCustomer.get(r.customer_id)) || byName(r.recipient_name, r.recipient_address);
    f.remitos.push({ id: r.id, number: r.number, pos: r.point_of_sale, issued_at: r.issued_at, status: r.status, oc: r.oc_number, po_id: po, name: r.recipient_name, items: (itemsBy.get(r.id) ?? []).join(" · ") });
  }

  for (const b of (board.data ?? []) as { id: string; place: string; address: string | null; note: string | null; status: string; delivered_on: string | null; oc_text: string | null; oc_refs: string[]; items: DeliveryLine[] | null }[]) {
    const po = (b.oc_refs ?? []).map((n) => poByNumber.get(n.toUpperCase())).find(Boolean);
    const f = (po && poFolder.get(po)) || byName(b.place, b.address);
    f.deliveries.push({ id: b.id, place: b.place, note: b.note, status: b.status, delivered_on: b.delivered_on, oc: b.oc_refs?.[0] ?? b.oc_text, address: b.address, items: Array.isArray(b.items) ? b.items : [] });
  }

  for (const i of (inv.data ?? []) as { invoice_id: string; customer_id: string | null; purchase_order_id: string | null; invoice_type: string | null; point_of_sale: number | null; number: number | null; issue_date: string; total_amount: string; balance: string; collection_status: string }[]) {
    const f = (i.purchase_order_id && poFolder.get(i.purchase_order_id)) || (i.customer_id && byCustomer.get(i.customer_id));
    if (!f) continue;
    f.invoices.push({ id: i.invoice_id, label: `${i.invoice_type ?? "Factura"} ${String(i.point_of_sale ?? 0).padStart(4, "0")}-${String(i.number ?? 0).padStart(8, "0")}`, issue_date: i.issue_date, total: Number(i.total_amount), balance: Number(i.balance), status: i.collection_status, po_id: i.purchase_order_id });
  }

  const out = [...folders.values()].filter((f) => f.orders.length + f.remitos.length + f.deliveries.length + f.invoices.length > 0);
  for (const f of out) {
    f.orders.sort((a, b) => (b.issue_date ?? "").localeCompare(a.issue_date ?? ""));
    f.deliveries.sort((a, b) => (a.status === b.status ? (b.delivered_on ?? "").localeCompare(a.delivered_on ?? "") : a.status === "pendiente" ? -1 : 1));
    f.lastActivity = [f.orders[0]?.issue_date, f.remitos[0]?.issued_at?.slice(0, 10), ...f.deliveries.map((d) => d.delivered_on)].filter(Boolean).sort().at(-1) ?? null;
    f.address ??= f.deliveries.find((d) => d.address)?.address ?? null;
  }
  return out.sort((a, b) => (b.lastActivity ?? "").localeCompare(a.lastActivity ?? ""));
}

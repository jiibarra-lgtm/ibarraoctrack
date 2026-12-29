"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg, canWrite, type AppRole } from "@/lib/session";
import { friendlyDbError } from "@/lib/errors";
import { isUuid } from "@/lib/utils";
import { parseDeliveryNote } from "@/lib/delivery-items";

type R = { ok: true } | { ok: false; error: string };
const can = (r: AppRole) => canWrite(r) || r === "logistica";
const done = () => { revalidatePath("/entregas/pendientes"); revalidatePath("/entregas"); };

const itemSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("")),
  place: z.string().trim().min(1, "Poné a dónde se lleva").max(200),
  address: z.string().trim().max(300).optional().default(""),
  note: z.string().trim().max(2000).optional().default(""),
  oc_text: z.string().trim().max(300).optional().default(""),
});

/** Crea o edita una tarjeta de la hoja de ruta. */
export async function saveBoardItem(input: z.input<typeof itemSchema>): Promise<R> {
  const s = await requireOrg();
  if (!can(s.org.role)) return { ok: false, error: "Tu rol no permite editar entregas" };
  const p = itemSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos inválidos" };
  const row = { place: p.data.place, address: p.data.address || null, note: p.data.note || null, oc_text: p.data.oc_text || null, items: parseDeliveryNote(p.data.note) };
  const { error } = p.data.id
    ? await s.supabase.from("delivery_board").update(row).eq("id", p.data.id).eq("org_id", s.org.org_id)
    : await s.supabase.from("delivery_board").insert({ ...row, org_id: s.org.org_id, position: -Math.floor(Date.now() / 1000) });
  if (error) return { ok: false, error: friendlyDbError(error) };
  done();
  return { ok: true };
}

/** Marca entregado (con fecha) o la vuelve a pendiente. */
export async function setBoardStatus(id: string, status: "pendiente" | "entregado", date?: string): Promise<R> {
  const s = await requireOrg();
  if (!can(s.org.role) || !isUuid(id)) return { ok: false, error: "No permitido" };
  const d = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
  const { error } = await s.supabase.from("delivery_board").update({ status, delivered_on: status === "entregado" ? d : null }).eq("id", id).eq("org_id", s.org.org_id);
  if (error) return { ok: false, error: friendlyDbError(error) };
  done();
  return { ok: true };
}

export async function deleteBoardItem(id: string): Promise<R> {
  const s = await requireOrg();
  if (!can(s.org.role) || !isUuid(id)) return { ok: false, error: "No permitido" };
  const { error } = await s.supabase.from("delivery_board").delete().eq("id", id).eq("org_id", s.org.org_id);
  if (error) return { ok: false, error: friendlyDbError(error) };
  done();
  return { ok: true };
}

/** Agrega a la hoja de ruta una OC que tiene entregas pendientes. */
export async function addOrderToBoard(poId: string): Promise<R> {
  const s = await requireOrg();
  if (!can(s.org.role) || !isUuid(poId)) return { ok: false, error: "No permitido" };
  const { data: po } = await s.supabase.from("purchase_orders_overview").select("bac_number, display_number, customer_name, dependencia, delivery_place")
    .eq("id", poId).eq("org_id", s.org.org_id).maybeSingle();
  if (!po) return { ok: false, error: "Orden no encontrada" };
  const { data: items } = await s.supabase.from("purchase_order_items").select("quantity, description_normalized, description_original, line_number")
    .eq("purchase_order_id", poId).order("line_number").limit(60);
  const note = (items ?? []).slice(0, 8).map((i) => `${Number(i.quantity).toLocaleString("es-AR")} ${String(i.description_normalized || i.description_original).split(/[·.(]/)[0].trim().toLowerCase()}`).join(" - ");
  const { error } = await s.supabase.from("delivery_board").insert({
    org_id: s.org.org_id, place: (po.dependencia || po.customer_name || "Sin organismo").slice(0, 200), address: po.delivery_place?.slice(0, 300) ?? null,
    note: note.slice(0, 2000) || null, oc_text: po.bac_number ?? po.display_number, position: -Math.floor(Date.now() / 1000),
    items: (items ?? []).map((i) => ({ qty: Number(i.quantity), product: String(i.description_normalized || i.description_original).split(/[·(]/)[0].trim().slice(0, 200) })),
  });
  if (error) return { ok: false, error: friendlyDbError(error) };
  done();
  return { ok: true };
}

export type OrderLookup =
  | { ok: true; number: string; place: string; address: string; lines: { qty: string; product: string }[]; allDelivered: boolean }
  | { ok: false; error: string };

/** Con el número de OC trae a dónde va, la dirección y lo que falta entregar de cada renglón (para completar una entrega nueva). */
export async function lookupOrderForBoard(raw: string): Promise<OrderLookup> {
  const s = await requireOrg();
  if (!can(s.org.role)) return { ok: false, error: "No permitido" };
  const oc = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (!/^\d{1,5}-\d{1,7}-OC\d{2}$/.test(oc)) return { ok: false, error: "Poné el número completo, ej.: 431-23017-OC26" };
  const { data: po } = await s.supabase.from("purchase_orders_overview").select("id, bac_number, customer_name, dependencia, delivery_place")
    .eq("org_id", s.org.org_id).eq("bac_number", oc).maybeSingle();
  if (!po) return { ok: false, error: `La OC ${oc} no está cargada en el sistema. Subila en Importar OC.` };
  const { data: items } = await s.supabase.from("purchase_order_items")
    .select("id, quantity, unit, description_normalized, description_original, line_number, delivery_address")
    .eq("purchase_order_id", po.id).order("line_number").limit(60);
  const ids = (items ?? []).map((i) => i.id);
  const { data: given } = ids.length
    ? await s.supabase.from("delivery_items").select("purchase_order_item_id, quantity, deliveries!inner(status)")
      .in("purchase_order_item_id", ids).not("deliveries.status", "in", "(cancelada,rechazada)")
    : { data: [] };
  const done = new Map<string, number>();
  for (const g of (given ?? []) as { purchase_order_item_id: string; quantity: number }[]) done.set(g.purchase_order_item_id, (done.get(g.purchase_order_item_id) ?? 0) + Number(g.quantity));
  const short = (d: string) => d.split(/[·(]| \. | Modelo:/)[0].replace(/\s+/g, " ").trim().slice(0, 120);
  const all = (items ?? []).map((i) => ({ left: Math.max(0, Number(i.quantity) - (done.get(i.id) ?? 0)), i }));
  const pending = all.filter((x) => x.left > 0);
  const lines = (pending.length ? pending : all).map(({ left, i }) => ({
    qty: (pending.length ? left : Number(i.quantity)).toLocaleString("es-AR"),
    product: short(String(i.description_normalized || i.description_original)),
  }));
  const addresses = [...new Set((items ?? []).map((i) => i.delivery_address).filter(Boolean) as string[])];
  return {
    ok: true, number: oc,
    place: String(po.dependencia || po.customer_name || "").slice(0, 200),
    address: (addresses.join(" / ") || po.delivery_place || "").slice(0, 300),
    lines, allDelivered: !pending.length && all.length > 0,
  };
}

export type OrderSuggestion = { number: string; place: string; due: string | null; pct: number };

/** Sugerencias de OC mientras se escribe el número (las que tienen algo por entregar primero). */
export async function suggestOrders(raw: string): Promise<OrderSuggestion[]> {
  const s = await requireOrg();
  if (!can(s.org.role)) return [];
  const q = raw.trim().toUpperCase().replace(/[^0-9A-Z-]/g, "");
  if (q.length < 2) return [];
  const { data: pos } = await s.supabase.from("purchase_orders_overview").select("id, bac_number, customer_name, dependencia, created_at")
    .eq("org_id", s.org.org_id).ilike("bac_number", `${q}%`).not("status", "in", "(anulada,borrador)")
    .order("created_at", { ascending: false }).limit(40);
  if (!pos?.length) return [];
  const { data: sum } = await s.supabase.from("po_delivery_summary").select("purchase_order_id, due_date, delivered_pct")
    .in("purchase_order_id", pos.map((p) => p.id));
  const by = new Map((sum ?? []).map((x) => [x.purchase_order_id, x]));
  return pos.map((p) => {
    const x = by.get(p.id);
    return { number: String(p.bac_number), place: String(p.dependencia || p.customer_name || ""), due: (x?.due_date as string | null) ?? null, pct: Math.round(Number(x?.delivered_pct ?? 0)) };
  }).sort((a, b) => Number(a.pct >= 100) - Number(b.pct >= 100)).slice(0, 8);
}

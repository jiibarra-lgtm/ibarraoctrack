"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg, canWrite } from "@/lib/session";
import { friendlyDbError } from "@/lib/errors";
import { isUuid } from "@/lib/utils";
import { loadDeliveryItems } from "@/lib/delivery-load";
import { parseArNumber } from "@/lib/money";
import { tokens } from "@/lib/places-folder";
import { itemKey, type UsualItem } from "@/lib/usual-items";
import { deductFromBoard, linesToNote } from "@/lib/board-deduct";
import type { DeliveryLine } from "@/lib/delivery-items";

const canEmit = (role: string) => canWrite(role as never) || role === "logistica";

const Line = z.object({
  description: z.string().trim().max(500),
  quantity: z.string().trim().max(20),
  detail: z.string().trim().max(300).optional().default(""),
  purchase_order_item_id: z.string().uuid().optional().or(z.literal("")),
  product_id: z.string().uuid().optional().or(z.literal("")),
  unit_price: z.string().trim().max(20).optional().default(""),
});
const Payload = z.object({
  recipient_name: z.string().trim().min(1, "Indicá el destinatario").max(300),
  recipient_address: z.string().trim().max(300).optional().default(""),
  recipient_cuit: z.string().trim().max(20).optional().default(""),
  recipient_iva: z.string().trim().max(60).optional().default(""),
  place_id: z.string().uuid().optional().or(z.literal("")),
  customer_id: z.string().uuid().optional().or(z.literal("")),
  purchase_order_id: z.string().uuid().optional().or(z.literal("")),
  register_delivery: z.boolean().default(false),
  save_place: z.boolean().default(false),
  provisional: z.boolean().default(true),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^\d{2}:\d{2}$/),
  notes: z.string().trim().max(1000).optional().default(""),
  oc_number: z.string().trim().max(60).optional().default(""),
  board_id: z.string().uuid().optional().or(z.literal("")),
  items: z.array(Line).max(200),
});
export type EmitPayload = z.input<typeof Payload>;

export type BoardDeduct = { place: string; matched: { product: string; before: number; minus: number; after: number }[]; unmatched: string[]; done: boolean } | { error: string };

export async function emitRemito(input: EmitPayload): Promise<{ ok: true; id: string; board?: BoardDeduct } | { ok: false; error: string }> {
  const s = await requireOrg();
  if (!canEmit(s.org.role)) return { ok: false, error: "Tu rol no permite emitir remitos" };
  const p = Payload.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos inválidos" };
  const v = p.data;
  const items = v.items
    .map((i) => ({ ...i, quantity: i.quantity.replace(/\./g, "").replace(",", ".") }))
    .filter((i) => i.description && Number(i.quantity) > 0);
  if (!items.length) return { ok: false, error: "Agregá al menos un producto con cantidad" };
  if (items.some((i) => !Number.isFinite(Number(i.quantity)))) return { ok: false, error: "Hay una cantidad inválida" };
  const { date, time, board_id, ...rest } = v;
  const prices = items.map((i, idx) => ({ line_no: idx + 1, unit_price: i.unit_price ? parseArNumber(i.unit_price) : null })).filter((x) => x.unit_price !== null);
  if (prices.some((x) => !Number.isFinite(Number(x.unit_price)) || Number(x.unit_price) < 0)) return { ok: false, error: "Hay un precio inválido" };
  const { data, error } = await s.supabase.rpc("emit_remito", {
    p_org: s.org.org_id,
    p_payload: { ...rest, items: items.map((i) => ({ description: i.description, quantity: i.quantity, detail: i.detail, purchase_order_item_id: i.purchase_order_item_id, product_id: i.product_id })), issued_at: `${date}T${time}:00-03:00` },
  });
  if (error) return { ok: false, error: friendlyDbError(error) };
  // Remito valorizado: precio por renglón (las líneas se numeran en el mismo orden)
  if (prices.length) {
    const { error: pe } = await s.supabase.rpc("remito_set_prices", { p_org: s.org.org_id, p_remito: data, p_prices: prices });
    if (pe) return { ok: false, error: `Remito emitido, pero no se guardaron los precios: ${friendlyDbError(pe)}` };
  }
  revalidatePath("/remitos");
  if (v.purchase_order_id) revalidatePath(`/ordenes/${v.purchase_order_id}`);
  // Hecho desde una entrega de "Para llevar": descontar de lo que falta llevar
  let board: BoardDeduct | undefined;
  if (board_id) {
    board = await deductBoard(s, board_id, items.map((i) => ({ description: i.description, quantity: Number(i.quantity) })), date);
    revalidatePath("/entregas/pendientes"); revalidatePath("/entregas");
  }
  return { ok: true, id: data as string, board };
}

async function deductBoard(s: Awaited<ReturnType<typeof requireOrg>>, id: string, lines: { description: string; quantity: number }[], date: string): Promise<BoardDeduct> {
  const { data: b } = await s.supabase.from("delivery_board").select("id, place, items, note, status").eq("id", id).eq("org_id", s.org.org_id).maybeSingle();
  if (!b) return { error: "No encontré la entrega para descontar" };
  const cur = (Array.isArray(b.items) ? b.items : []) as DeliveryLine[];
  if (!cur.some((l) => l.qty !== null && l.qty > 0)) return { error: "La entrega no tiene cantidades para descontar" };
  const r = deductFromBoard(cur, lines);
  if (!r.matched.length) return { place: b.place, matched: [], unmatched: r.unmatched, done: false };
  const done = r.lines.length === 0;
  const { error } = await s.supabase.from("delivery_board").update({
    items: r.lines, note: done ? b.note : linesToNote(r.lines) || null,
    ...(done ? { status: "entregado", delivered_on: date } : {}),
  }).eq("id", id).eq("org_id", s.org.org_id);
  if (error) return { error: `Remito emitido, pero no se pudo descontar de la entrega: ${friendlyDbError(error)}` };
  return { place: b.place, matched: r.matched, unmatched: r.unmatched, done };
}

export type OrderForRemito = {
  id: string; number: string; customer_id: string | null; customer_name: string | null; customer_address: string | null; customer_cuit: string | null;
  delivery_place: string | null; dependencia: string | null;
  items: { id: string; line: number; description: string; quantity: string; pending: string; unit_price: string | null }[];
};

/** Busca una OC por número (BAC o interno) para completar el remito. */
export async function findOrderForRemito(q: string): Promise<OrderForRemito | null> {
  const s = await requireOrg();
  const n = q.trim().toUpperCase();
  if (n.length < 3) return null;
  const { data: rows } = await s.supabase.from("purchase_orders_overview")
    .select("id, bac_number, display_number, customer_id, customer_name, delivery_place, dependencia, status")
    .eq("org_id", s.org.org_id).neq("status", "anulada")
    .or(`bac_number.ilike.*${n.replace(/[%*,()]/g, "")}*,display_number.ilike.*${n.replace(/[%*,()]/g, "")}*`)
    .order("issue_date", { ascending: false }).limit(1);
  const po = rows?.[0];
  if (!po) return null;
  const [items, cust, { data: prices }] = await Promise.all([
    loadDeliveryItems(s.supabase, po.id),
    po.customer_id ? s.supabase.from("customers").select("address, cuit").eq("id", po.customer_id).maybeSingle() : Promise.resolve({ data: null }),
    s.supabase.from("purchase_order_items").select("id, unit_price").eq("purchase_order_id", po.id),
  ]);
  const price = new Map((prices ?? []).map((x) => [x.id as string, x.unit_price === null ? null : String(x.unit_price)]));
  return {
    id: po.id, number: po.bac_number ?? po.display_number, customer_id: po.customer_id, customer_name: po.customer_name,
    customer_address: cust.data?.address ?? null, customer_cuit: cust.data?.cuit ?? null,
    delivery_place: po.delivery_place, dependencia: po.dependencia,
    items: items.map((i) => ({ id: i.id, line: i.line_number, description: i.description, quantity: i.quantity, pending: String(Math.max(0, Number(i.quantity) - Number(i.committed))), unit_price: price.get(i.id) ?? null })),
  };
}

export async function searchProducts(q: string) {
  const s = await requireOrg();
  const n = q.trim();
  if (n.length < 2) return [];
  const { data } = await s.supabase.from("products").select("id, description, unit").eq("org_id", s.org.org_id).eq("is_active", true)
    .ilike("description", `%${n.replace(/[%_]/g, "")}%`).order("description").limit(12);
  return (data ?? []) as { id: string; description: string; unit: string | null }[];
}

type R = { ok: true } | { ok: false; error: string };

export async function remitoAction(id: string, kind: "impreso" | "entregado" | "anulado" | "nota", note?: string): Promise<R> {
  const s = await requireOrg();
  if (!isUuid(id)) return { ok: false, error: "Remito inválido" };
  const { error } = await s.supabase.rpc("remito_action", { p_id: id, p_kind: kind, p_note: note ?? null, p_document: null });
  if (error) return { ok: false, error: friendlyDbError(error) };
  revalidatePath(`/remitos/${id}`);
  revalidatePath("/remitos");
  return { ok: true };
}

const Signed = z.object({
  remitoId: z.string().uuid(),
  storagePath: z.string().min(10).max(500),
  title: z.string().trim().min(1).max(255),
  mimeType: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"]),
  size: z.number().int().positive().max(25 * 1024 * 1024),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

/** Copia firmada del remito: queda en Documentos (y en la orden si está vinculada) y el remito pasa a "firmado". */
export async function attachSignedRemito(input: z.input<typeof Signed>): Promise<R> {
  const s = await requireOrg();
  if (!canEmit(s.org.role)) return { ok: false, error: "Tu rol no permite adjuntar documentos" };
  const p = Signed.safeParse(input);
  if (!p.success) return { ok: false, error: "Archivo inválido" };
  const d = p.data;
  if (!d.storagePath.startsWith(`${s.org.org_id}/`)) return { ok: false, error: "Ruta de archivo inválida" };
  const { data: r } = await s.supabase.from("remitos").select("purchase_order_id, delivery_id, provisional").eq("id", d.remitoId).eq("org_id", s.org.org_id).maybeSingle();
  if (!r) return { ok: false, error: "Remito inexistente" };
  const { data: doc, error } = await s.supabase.from("documents").insert({
    org_id: s.org.org_id, purchase_order_id: r.purchase_order_id, delivery_id: r.delivery_id,
    doc_type: r.provisional ? "remito_provisorio" : "remito_oficial", title: d.title, storage_path: d.storagePath,
    mime_type: d.mimeType, size_bytes: d.size, sha256: d.sha256, uploaded_by: s.userId,
  }).select("id").single();
  if (error || !doc) {
    await s.supabase.storage.from("documents").remove([d.storagePath]);
    return { ok: false, error: friendlyDbError(error) };
  }
  const { error: e2 } = await s.supabase.rpc("remito_action", { p_id: d.remitoId, p_kind: "firmado", p_note: d.title, p_document: doc.id });
  if (e2) return { ok: false, error: friendlyDbError(e2) };
  revalidatePath(`/remitos/${d.remitoId}`);
  revalidatePath("/remitos");
  if (r.purchase_order_id) revalidatePath(`/ordenes/${r.purchase_order_id}`);
  return { ok: true };
}

/** Lee un listado pegado (con IA si está disponible) y devuelve los renglones, el lugar y la OC que encuentre. */
export async function readPastedList(text: string, placeNames: string[]) {
  const s = await requireOrg();
  if (!canEmit(s.org.role)) return { ok: false as const, error: "Tu rol no permite emitir remitos." };
  const t = String(text ?? "").slice(0, 8000);
  if (!t.trim()) return { ok: false as const, error: "Pegá el listado primero." };
  const { readListWithAi } = await import("@/lib/remito-ai");
  const r = await readListWithAi(t, (placeNames ?? []).slice(0, 500).map(String));
  return { ok: true as const, ...r };
}

/** Arma el remito desde el PDF o la foto de una factura, remito o nota (PDF: se lee el texto; foto: con IA). */
export async function readListFile(form: FormData, placeNames: string[]) {
  const s = await requireOrg();
  if (!canEmit(s.org.role)) return { ok: false as const, error: "Tu rol no permite emitir remitos." };
  const f = form.get("file");
  if (!(f instanceof File) || !f.size) return { ok: false as const, error: "Elegí un PDF o una foto." };
  if (f.size > 8_000_000) return { ok: false as const, error: "El archivo pesa más de 8 MB." };
  const bytes = new Uint8Array(await f.arrayBuffer());
  const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name) || Buffer.from(bytes.slice(0, 5)).toString() === "%PDF-";
  let text: string | null = null;
  if (isPdf) {
    const { pdfLines } = await import("@/lib/invoice/pdf-lines");
    text = (await pdfLines(bytes, 4).catch(() => [])).map((p) => p.join("\n")).join("\n").trim() || null;
    if (!text) return { ok: false as const, error: "El PDF no tiene texto (parece escaneado). Sacale una foto y subila." };
  } else if (/^image\//.test(f.type) || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name)) {
    const { imageToText } = await import("@/lib/remito-ai");
    text = await imageToText(bytes);
    if (!text) return { ok: false as const, error: "No pude leer la foto. Probá con el PDF, o con una foto más cerca y derecha." };
  } else return { ok: false as const, error: "Subí un PDF o una foto (JPG o PNG)." };
  const { readListWithAi } = await import("@/lib/remito-ai");
  const r = await readListWithAi(text.slice(0, 8000), (placeNames ?? []).slice(0, 500).map(String));
  return { ok: true as const, text: text.slice(0, 8000), ...r };
}

/**
 * Remito sugerido: qué y cuánto se le suele llevar a este lugar, según los remitos anteriores.
 * Por cada producto devuelve la cantidad más repetida por entrega (si siempre van 150 toallas, sugiere 150).
 */
export async function usualForPlace(input: { customerId?: string; name: string }): Promise<UsualItem[]> {
  const s = await requireOrg();
  const want = new Set(tokens(input.name));
  if (!want.size && !input.customerId) return [];
  const { data: rem } = await s.supabase.from("remitos").select("id, recipient_name, customer_id, issued_at, status")
    .eq("org_id", s.org.org_id).neq("status", "anulado").order("issued_at", { ascending: false }).limit(3000);
  const need = Math.min(2, want.size);
  const mine = (rem ?? []).filter((r) => (input.customerId && r.customer_id === input.customerId) || (need > 0 && tokens(r.recipient_name).filter((w) => want.has(w)).length >= need)).slice(0, 120);
  if (!mine.length) return [];
  const when = new Map(mine.map((r) => [r.id as string, r.issued_at as string]));
  const { data: items } = await s.supabase.from("remito_items").select("remito_id, description, quantity").in("remito_id", mine.map((r) => r.id));
  const groups = new Map<string, { desc: string; qty: Map<number, { n: number; last: string }>; remitos: Set<string>; last: string }>();
  for (const i of items ?? []) {
    const k = itemKey(i.description);
    if (!k) continue;
    const at = when.get(i.remito_id) ?? "";
    const g = groups.get(k) ?? { desc: i.description, qty: new Map(), remitos: new Set(), last: "" };
    const q = Number(i.quantity);
    const e = g.qty.get(q) ?? { n: 0, last: "" };
    e.n++; if (at > e.last) e.last = at;
    g.qty.set(q, e); g.remitos.add(i.remito_id);
    if (at > g.last) { g.last = at; g.desc = i.description; }
    groups.set(k, g);
  }
  return [...groups.values()]
    .filter((g) => g.remitos.size >= 2)
    .map((g) => {
      const [quantity] = [...g.qty.entries()].sort((a, b) => b[1].n - a[1].n || b[1].last.localeCompare(a[1].last))[0];
      return { description: g.desc, quantity, times: g.remitos.size, last: g.last };
    })
    .sort((a, b) => b.times - a.times || b.last.localeCompare(a.last))
    .slice(0, 15);
}

/** Guarda el remito a medio hacer (se sigue en otro dispositivo) o programado para un día. */
export async function saveRemitoDraft(input: { id?: string | null; title: string; scheduled_for?: string | null; payload: unknown }): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const s = await requireOrg();
  if (!canEmit(s.org.role)) return { ok: false, error: "Tu rol no permite emitir remitos" };
  const json = JSON.stringify(input.payload ?? {});
  if (json.length > 400_000) return { ok: false, error: "El borrador es demasiado grande" };
  const row = {
    org_id: s.org.org_id, title: input.title.slice(0, 300),
    scheduled_for: input.scheduled_for && /^\d{4}-\d{2}-\d{2}$/.test(input.scheduled_for) ? input.scheduled_for : null,
    payload: JSON.parse(json), updated_at: new Date().toISOString(),
  };
  if (input.id) {
    const { data, error } = await s.supabase.from("remito_drafts").update(row).eq("id", input.id).eq("org_id", s.org.org_id).select("id").maybeSingle();
    if (error) return { ok: false, error: friendlyDbError(error) };
    if (data) return { ok: true, id: data.id };
  }
  const { data, error } = await s.supabase.from("remito_drafts").insert(row).select("id").single();
  if (error) return { ok: false, error: friendlyDbError(error) };
  return { ok: true, id: data.id };
}

export async function deleteRemitoDraft(id: string): Promise<{ ok: boolean }> {
  const s = await requireOrg();
  if (!canEmit(s.org.role)) return { ok: false };
  await s.supabase.from("remito_drafts").delete().eq("id", id).eq("org_id", s.org.org_id);
  revalidatePath("/remitos");
  return { ok: true };
}

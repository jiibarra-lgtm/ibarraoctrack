"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg, canWrite, type AppRole } from "@/lib/session";
import { friendlyDbError } from "@/lib/errors";
import { isUuid } from "@/lib/utils";
import { quoteTotals, todayBA } from "@/lib/quotes";

type R = { ok: true } | { ok: false; error: string };
const can = (r: AppRole) => canWrite(r) || r === "logistica";
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export type ProductHit = { key: string; name: string; detail: string; unit: string; price: number | null; cost: number | null; source: string; price_list_id: string | null; when?: string | null };

/** Busca en tu lista de precios, en tus renglones de convenio y en lo que ya cotizaste (con el último precio). */
export async function searchQuoteProducts(q: string): Promise<ProductHit[]> {
  const s = await requireOrg();
  const n = q.trim().replace(/[%_,()]/g, " ").trim();
  if (n.length < 2) return [];
  const words = n.split(/\s+/).filter((w) => w.length >= 2).slice(0, 4);
  // todas las palabras tienen que aparecer ("toalla 22" encuentra "Toalla de papel 22x36")
  const like = <T extends { ilike: (c: string, v: string) => T }>(col: string, qb: T): T => words.reduce((acc, w) => acc.ilike(col, `%${w}%`), qb);
  const [pl, cl, qi] = await Promise.all([
    like("name", s.supabase.from("price_list").select("id, name, brand, presentation, unit, price, cost").eq("org_id", s.org.org_id).eq("active", true)).order("name").limit(15),
    like("product_name", s.supabase.from("convenio_lines").select("id, product_name, item_description, unit, my_current_price, cost, contract_number, line_number").eq("org_id", s.org.org_id).eq("is_mine", true)).limit(8),
    like("description", s.supabase.from("quote_items").select("description, detail, unit, unit_price, cost, price_list_id, quotes!inner(issued_on, status)").eq("org_id", s.org.org_id)).order("id", { ascending: false }).limit(30),
  ]);
  const out: ProductHit[] = [];
  const seen = new Set<string>();
  // último precio cotizado por descripción
  const lastQuoted = new Map<string, { price: number; when: string | null; cost: number | null; detail: string; unit: string; pl: string | null; desc: string }>();
  for (const r of (qi.data ?? []) as unknown as { description: string; detail: string | null; unit: string | null; unit_price: number; cost: number | null; price_list_id: string | null; quotes: { issued_on: string } }[]) {
    const k = fold(r.description);
    const prev = lastQuoted.get(k);
    if (!prev || (r.quotes?.issued_on ?? "") > (prev.when ?? "")) lastQuoted.set(k, { price: Number(r.unit_price), when: r.quotes?.issued_on ?? null, cost: r.cost === null ? null : Number(r.cost), detail: r.detail ?? "", unit: r.unit ?? "", pl: r.price_list_id, desc: r.description });
  }
  for (const p of (pl.data ?? []) as { id: string; name: string; brand: string | null; presentation: string | null; unit: string | null; price: number | null; cost: number | null }[]) {
    const lq = lastQuoted.get(fold(p.name));
    seen.add(fold(p.name));
    out.push({ key: `pl:${p.id}`, name: p.name, detail: [p.brand, p.presentation].filter(Boolean).join(" · "), unit: p.unit ?? "", price: p.price === null ? lq?.price ?? null : Number(p.price), cost: p.cost === null ? null : Number(p.cost), source: "Lista de precios", price_list_id: p.id, when: lq?.when ?? null });
  }
  for (const [k, v] of lastQuoted) {
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ key: `q:${k}`, name: v.desc, detail: v.detail, unit: v.unit, price: v.price, cost: v.cost, source: "Cotizado antes", price_list_id: v.pl, when: v.when });
  }
  for (const c of (cl.data ?? []) as { id: string; product_name: string | null; item_description: string | null; unit: string | null; my_current_price: number | null; cost: number | null; contract_number: string; line_number: number }[]) {
    const name = c.product_name || c.item_description || "";
    if (!name || seen.has(fold(name))) continue;
    seen.add(fold(name));
    out.push({ key: `cl:${c.id}`, name, detail: `Convenio ${c.contract_number} · renglón ${c.line_number}`, unit: c.unit ?? "", price: c.my_current_price === null ? null : Number(c.my_current_price), cost: c.cost === null ? null : Number(c.cost), source: "Convenio", price_list_id: null });
  }
  return out.slice(0, 20);
}

const Line = z.object({
  description: z.string().trim().min(1, "Falta la descripción de un renglón").max(600),
  detail: z.string().trim().max(400).optional().default(""),
  quantity: z.coerce.number().positive("La cantidad tiene que ser mayor a 0"),
  unit: z.string().trim().max(40).optional().default(""),
  unit_price: z.coerce.number().min(0, "El precio no puede ser negativo"),
  cost: z.union([z.coerce.number().min(0), z.null()]).optional().default(null),
  price_list_id: z.string().uuid().nullable().optional().default(null),
});
const Quote = z.object({
  id: z.string().uuid().nullable().optional(),
  customer_id: z.string().uuid().nullable().optional().default(null),
  recipient_name: z.string().trim().min(1, "Poné a quién va el presupuesto").max(300),
  recipient_address: z.string().trim().max(300).optional().default(""),
  recipient_cuit: z.string().trim().max(40).optional().default(""),
  recipient_iva: z.string().trim().max(80).optional().default(""),
  attention: z.string().trim().max(200).optional().default(""),
  reference: z.string().trim().max(300).optional().default(""),
  notes: z.string().trim().max(2000).optional().default(""),
  payment_terms: z.string().trim().max(400).optional().default(""),
  delivery_terms: z.string().trim().max(400).optional().default(""),
  issued_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().default(null),
  iva_pct: z.coerce.number().min(0).max(50),
  show_iva: z.boolean(),
  update_prices: z.boolean().optional().default(false),
  items: z.array(Line).min(1, "Agregá al menos un producto").max(200),
});

/** Crea o guarda un presupuesto. Devuelve el id para ir a verlo. */
export async function saveQuote(input: z.input<typeof Quote>): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const s = await requireOrg();
  if (!can(s.org.role)) return { ok: false, error: "Tu rol no permite cotizar" };
  const p = Quote.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos inválidos" };
  const d = p.data;
  const t = quoteTotals(d.items.map((i) => ({ ...i, detail: i.detail, unit: i.unit })), d.show_iva ? d.iva_pct : 0);
  const row = {
    customer_id: d.customer_id, recipient_name: d.recipient_name, recipient_address: d.recipient_address || null, recipient_cuit: d.recipient_cuit || null,
    recipient_iva: d.recipient_iva || null, attention: d.attention || null, reference: d.reference || null, notes: d.notes || null,
    payment_terms: d.payment_terms || null, delivery_terms: d.delivery_terms || null, issued_on: d.issued_on, valid_until: d.valid_until,
    iva_pct: d.iva_pct, show_iva: d.show_iva, subtotal: t.subtotal, iva_amount: t.iva, total: t.total, cost_total: t.cost, updated_at: new Date().toISOString(),
  };
  let id = d.id ?? null;
  if (id) {
    const { data: cur } = await s.supabase.from("quotes").select("status").eq("id", id).eq("org_id", s.org.org_id).maybeSingle();
    if (!cur) return { ok: false, error: "No encontré el presupuesto" };
    if (cur.status === "anulado") return { ok: false, error: "Está anulado: duplicalo para hacer uno nuevo" };
    const { error } = await s.supabase.from("quotes").update(row).eq("id", id).eq("org_id", s.org.org_id);
    if (error) return { ok: false, error: friendlyDbError(error) };
    await s.supabase.from("quote_items").delete().eq("quote_id", id).eq("org_id", s.org.org_id);
  } else {
    const { data, error } = await s.supabase.from("quotes").insert({ ...row, org_id: s.org.org_id }).select("id").single();
    if (error) return { ok: false, error: friendlyDbError(error) };
    id = data.id as string;
  }
  const { error: ie } = await s.supabase.from("quote_items").insert(d.items.map((i, k) => ({
    quote_id: id, org_id: s.org.org_id, line_no: k + 1, description: i.description, detail: i.detail || null, quantity: i.quantity,
    unit: i.unit || null, unit_price: i.unit_price, cost: i.cost, price_list_id: i.price_list_id,
  })));
  if (ie) return { ok: false, error: friendlyDbError(ie) };
  await s.supabase.from("quote_events").insert({ quote_id: id, org_id: s.org.org_id, kind: d.id ? "editado" : "creado", note: `Total ${t.total.toLocaleString("es-AR", { style: "currency", currency: "ARS" })}` });

  // Opcional: los precios usados pasan a la lista (y los productos nuevos se agregan)
  if (d.update_prices && canWrite(s.org.role)) {
    for (const i of d.items) {
      if (i.price_list_id) await s.supabase.from("price_list").update({ price: i.unit_price, ...(i.cost !== null ? { cost: i.cost } : {}), updated_at: new Date().toISOString() }).eq("id", i.price_list_id).eq("org_id", s.org.org_id);
      else await s.supabase.from("price_list").insert({ org_id: s.org.org_id, name: i.description, presentation: i.detail || null, unit: i.unit || null, price: i.unit_price, cost: i.cost, source: "manual" });
    }
  }
  revalidatePath("/cotizaciones");
  revalidatePath(`/cotizaciones/${id}`);
  return { ok: true, id };
}

/** Cambia el estado (enviado, aceptado, rechazado, anulado o vuelve a borrador) y lo deja en el historial. */
export async function setQuoteStatus(id: string, status: "borrador" | "enviado" | "aceptado" | "rechazado" | "anulado", note?: string): Promise<R> {
  const s = await requireOrg();
  if (!can(s.org.role) || !isUuid(id)) return { ok: false, error: "No permitido" };
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { status, updated_at: now };
  if (status === "enviado") patch.sent_at = now;
  if (status === "aceptado" || status === "rechazado") { patch.decided_at = now; patch.decision_note = note?.slice(0, 1000) || null; }
  if (status === "borrador") { patch.decided_at = null; }
  const { error } = await s.supabase.from("quotes").update(patch).eq("id", id).eq("org_id", s.org.org_id);
  if (error) return { ok: false, error: friendlyDbError(error) };
  await s.supabase.from("quote_events").insert({ quote_id: id, org_id: s.org.org_id, kind: status === "borrador" ? "reabierto" : status, note: note?.slice(0, 1000) || null });
  revalidatePath("/cotizaciones");
  revalidatePath(`/cotizaciones/${id}`);
  return { ok: true };
}

export async function addQuoteNote(id: string, note: string): Promise<R> {
  const s = await requireOrg();
  if (!can(s.org.role) || !isUuid(id) || !note.trim()) return { ok: false, error: "Escribí la nota" };
  const { error } = await s.supabase.from("quote_events").insert({ quote_id: id, org_id: s.org.org_id, kind: "nota", note: note.trim().slice(0, 1000) });
  if (error) return { ok: false, error: friendlyDbError(error) };
  revalidatePath(`/cotizaciones/${id}`);
  return { ok: true };
}

export async function logQuotePrinted(id: string): Promise<R> {
  const s = await requireOrg();
  if (!isUuid(id)) return { ok: false, error: "" };
  await s.supabase.from("quote_events").insert({ quote_id: id, org_id: s.org.org_id, kind: "impreso" });
  return { ok: true };
}

/** Copia como presupuesto nuevo (borrador, con fecha de hoy). */
export async function duplicateQuote(id: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const s = await requireOrg();
  if (!can(s.org.role) || !isUuid(id)) return { ok: false, error: "No permitido" };
  const [{ data: q }, { data: items }, { data: set }] = await Promise.all([
    s.supabase.from("quotes").select("*").eq("id", id).eq("org_id", s.org.org_id).maybeSingle(),
    s.supabase.from("quote_items").select("line_no, description, detail, quantity, unit, unit_price, cost, price_list_id").eq("quote_id", id).order("line_no"),
    s.supabase.from("quote_settings").select("valid_days").eq("org_id", s.org.org_id).maybeSingle(),
  ]);
  if (!q) return { ok: false, error: "No encontré el presupuesto" };
  const today = todayBA();
  const until = new Date(Date.parse(`${today}T12:00:00Z`) + (set?.valid_days ?? 15) * 864e5).toISOString().slice(0, 10);
  const { data: n, error } = await s.supabase.from("quotes").insert({
    org_id: s.org.org_id, customer_id: q.customer_id, recipient_name: q.recipient_name, recipient_address: q.recipient_address, recipient_cuit: q.recipient_cuit,
    recipient_iva: q.recipient_iva, attention: q.attention, reference: q.reference, notes: q.notes, payment_terms: q.payment_terms, delivery_terms: q.delivery_terms,
    issued_on: today, valid_until: until, iva_pct: q.iva_pct, show_iva: q.show_iva, subtotal: q.subtotal, iva_amount: q.iva_amount, total: q.total, cost_total: q.cost_total,
  }).select("id, number").single();
  if (error) return { ok: false, error: friendlyDbError(error) };
  if (items?.length) await s.supabase.from("quote_items").insert(items.map((i) => ({ ...i, quote_id: n.id, org_id: s.org.org_id })));
  await s.supabase.from("quote_events").insert({ quote_id: n.id, org_id: s.org.org_id, kind: "duplicado", note: `Copia del P-${String(q.number).padStart(4, "0")}` });
  revalidatePath("/cotizaciones");
  return { ok: true, id: n.id };
}

/** Arma el remito con lo cotizado (queda como borrador en Remitos para revisarlo y emitirlo). */
export async function quoteToRemito(id: string): Promise<{ ok: true; draftId: string } | { ok: false; error: string }> {
  const s = await requireOrg();
  if (!can(s.org.role) || !isUuid(id)) return { ok: false, error: "No permitido" };
  const [{ data: q }, { data: items }] = await Promise.all([
    s.supabase.from("quotes").select("*").eq("id", id).eq("org_id", s.org.org_id).maybeSingle(),
    s.supabase.from("quote_items").select("description, detail, quantity, unit_price").eq("quote_id", id).order("line_no"),
  ]);
  if (!q) return { ok: false, error: "No encontré el presupuesto" };
  const uid = () => Math.random().toString(36).slice(2, 10);
  const payload = {
    pick: "", rec: { name: q.recipient_name, address: q.recipient_address ?? "", cuit: q.recipient_cuit ?? "", iva: q.recipient_iva ?? "" },
    customerId: q.customer_id ?? undefined, savePlace: false, provisional: true,
    rows: (items ?? []).map((i) => ({ key: uid(), description: i.description, quantity: String(Number(i.quantity)), detail: i.detail ?? "", price: String(Number(i.unit_price)).replace(".", ",") })),
    notes: `Según presupuesto P-${String(q.number).padStart(4, "0")}`, manualOc: "", ocQ: "", oc: null, registerDelivery: true, priced: false, pct: "",
  };
  const { data, error } = await s.supabase.from("remito_drafts").insert({ org_id: s.org.org_id, title: `${q.recipient_name} · presupuesto P-${String(q.number).padStart(4, "0")}`, payload }).select("id").single();
  if (error) return { ok: false, error: friendlyDbError(error) };
  await s.supabase.from("quote_events").insert({ quote_id: id, org_id: s.org.org_id, kind: "remito", note: "Remito armado (borrador en Remitos)" });
  revalidatePath(`/cotizaciones/${id}`);
  return { ok: true, draftId: data.id };
}

// ── Lista de precios ──
const PL = z.object({
  id: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1, "Falta el nombre").max(400),
  brand: z.string().trim().max(120).optional().default(""),
  presentation: z.string().trim().max(160).optional().default(""),
  unit: z.string().trim().max(40).optional().default(""),
  rubro: z.string().trim().max(80).optional().default(""),
  price: z.union([z.coerce.number().min(0), z.null()]).optional().default(null),
  cost: z.union([z.coerce.number().min(0), z.null()]).optional().default(null),
  active: z.boolean().optional().default(true),
});
export async function savePriceItem(input: z.input<typeof PL>): Promise<R> {
  const s = await requireOrg();
  if (!canWrite(s.org.role)) return { ok: false, error: "Tu rol no permite cambiar precios" };
  const p = PL.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos inválidos" };
  const d = p.data;
  const row = { name: d.name, brand: d.brand || null, presentation: d.presentation || null, unit: d.unit || null, rubro: d.rubro || null, price: d.price, cost: d.cost, active: d.active, updated_at: new Date().toISOString() };
  const { error } = d.id
    ? await s.supabase.from("price_list").update(row).eq("id", d.id).eq("org_id", s.org.org_id)
    : await s.supabase.from("price_list").insert({ ...row, org_id: s.org.org_id, source: "manual" });
  if (error) return { ok: false, error: friendlyDbError(error) };
  revalidatePath("/cotizaciones/precios");
  return { ok: true };
}

/** Sube o baja un porcentaje los precios (de un rubro o de todos). */
export async function bumpPrices(pct: number, rubro: string | null): Promise<{ ok: true; n: number } | { ok: false; error: string }> {
  const s = await requireOrg();
  if (!canWrite(s.org.role)) return { ok: false, error: "Tu rol no permite cambiar precios" };
  if (!Number.isFinite(pct) || pct < -90 || pct > 300 || pct === 0) return { ok: false, error: "Porcentaje inválido" };
  let q = s.supabase.from("price_list").select("id, price").eq("org_id", s.org.org_id).not("price", "is", null);
  if (rubro) q = q.eq("rubro", rubro);
  const { data } = await q.limit(5000);
  for (const r of data ?? []) {
    await s.supabase.from("price_list").update({ price: Math.round(Number(r.price) * (1 + pct / 100) * 100) / 100, updated_at: new Date().toISOString() }).eq("id", r.id);
  }
  revalidatePath("/cotizaciones/precios");
  return { ok: true, n: data?.length ?? 0 };
}

const QS = z.object({
  valid_days: z.coerce.number().int().min(1).max(365),
  iva_pct: z.coerce.number().min(0).max(50),
  payment_terms: z.string().trim().max(400),
  delivery_terms: z.string().trim().max(400),
  footer: z.string().trim().max(600),
});
export async function saveQuoteSettings(input: z.input<typeof QS>): Promise<R> {
  const s = await requireOrg();
  if (!canWrite(s.org.role)) return { ok: false, error: "Tu rol no permite cambiar esto" };
  const p = QS.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos inválidos" };
  const { error } = await s.supabase.from("quote_settings").upsert({ org_id: s.org.org_id, ...p.data, updated_at: new Date().toISOString() });
  if (error) return { ok: false, error: friendlyDbError(error) };
  revalidatePath("/cotizaciones");
  return { ok: true };
}

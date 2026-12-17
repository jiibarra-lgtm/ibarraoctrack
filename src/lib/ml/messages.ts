import "server-only";
import type { MlRpc } from "@/lib/ml-api";
import { pool, type ApiOrder, type Ml } from "./client";
import { pdfLines } from "@/lib/invoice/pdf-lines";

/**
 * Mensajes automáticos de Mercado Libre.
 * - Compras: apenas comprás, le pide al vendedor la factura A (con el producto). Si no llega, recuerda; si llega, no le escribe más.
 *   Si el vendedor manda la factura por mensaje, se guarda la referencia y se puede bajar desde la app.
 * - Ventas: un mensaje al vender (motivo "Otros" de ML: 1 por venta, hasta 350 letras, antes de la entrega)
 *   y respuesta automática a los mensajes que llegan fuera de horario.
 */
type Store = MlRpc;
const rows = async <T,>(store: Store, table: string) => ((await store("select", { table })).rows ?? []) as T[];
/** La base toma las columnas del primer registro: se agrupan los que traen los mismos campos (así no se pisa nada con vacío). */
const upsert = async (store: Store, list: Record<string, unknown>[]) => {
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const r of list) { const k = Object.keys(r).sort().join(","); groups.set(k, [...(groups.get(k) ?? []), r]); }
  for (const g of groups.values()) await store("upsert", { table: "ml_msg_log", rows: g });
};

export type MsgPrefs = {
  buyInvoice: boolean; buyText: string; remindDays: number; maxReminders: number; remindText: string; fixText: string; since: string | null;
  saleMsg: boolean; saleText: string; offHours: boolean; offHoursText: string;
};
export const OWN_CUIT = "20-04424052-2";
export const DEFAULT_MSG: MsgPrefs = {
  buyInvoice: true,
  buyText: "¡Hola! Compré {producto}. ¿Me podés hacer Factura A a IBARRA JUAN ERNESTO, CUIT 20-04424052-2, Responsable Inscripto? ¡Muchas gracias!",
  remindDays: 3, maxReminders: 2,
  remindText: "¡Hola! Te recuerdo la Factura A de {producto} a IBARRA JUAN ERNESTO, CUIT 20-04424052-2 (Responsable Inscripto). ¡Gracias!",
  fixText: "¡Hola! La factura de {producto} me llegó {letra}. Necesito Factura A a IBARRA JUAN ERNESTO, CUIT 20-04424052-2 (Responsable Inscripto). ¿La podés anular y rehacer? ¡Gracias!",
  since: null,
  saleMsg: false,
  saleText: "¡Hola {nombre}! Gracias por tu compra de {producto}. Ya la estamos preparando. Cuando te llegue, ¿nos dejás tu calificación? Son 10 segundos y a nosotros, una empresa familiar con más de 40 años, nos ayuda un montón ⭐ Cualquier cosa escribinos por acá. ¡Gracias! Ibarra Insumos",
  offHours: false,
  offHoursText: "¡Hola! Gracias por escribirnos. Ahora estamos fuera de horario: te respondemos apenas volvamos. ¡Saludos! Ibarra Insumos",
};
export const msgPrefs = (v: unknown): MsgPrefs => {
  const p = { ...DEFAULT_MSG, ...(v && typeof v === "object" ? (v as Partial<MsgPrefs>) : {}) };
  for (const k of ["buyText", "remindText", "fixText", "saleText", "offHoursText"] as const) p[k] = (typeof p[k] === "string" && p[k].trim() ? p[k] : DEFAULT_MSG[k]).slice(0, 350);
  p.remindDays = Math.min(15, Math.max(1, Math.round(Number(p.remindDays) || 3)));
  p.maxReminders = Math.min(5, Math.max(0, Math.round(Number(p.maxReminders) || 0)));
  return p;
};

type Log = { kind: string; ref: string; state: string; title: string | null; counterpart: string | null; counterpart_id: string | null; amount: number | null; sent: number; last_sent_at: string | null; invoice: Record<string, unknown> | null; created_at: string };
type BuyOrder = ApiOrder & { seller?: { id: number; nickname?: string } };
type Msg = { from?: { user_id?: number | string }; message_date?: { created?: string }; text?: string; message_attachments?: { filename?: string; original_filename?: string; type?: string }[] | null };

/** Guarda un registro y confirma que quedó (se usa ANTES de mandar: si no se pudo guardar, no se manda, así nunca se repite). */
const claim = async (store: Store, row: Record<string, unknown>, prev?: { sent: number; state: string } | null) => {
  try {
    const r = await store("msg_claim", { row, expect_sent: prev ? prev.sent : null, expect_state: prev ? prev.state : null });
    return (r as { ok?: boolean }).ok === true; // si otra vuelta ya lo reservó, ésta no manda
  } catch { return false; }
};
/**
 * Junta órdenes de la misma persona hechas en un rato (ML a veces no las agrupa en un pack:
 * 3 cosas al mismo vendedor = 3 órdenes). Así va un solo mensaje con todos los productos.
 */
function groupNear<T extends { date_created: string }>(packs: Map<string, T[]>, who: (o: T) => string, minutes = 30) {
  const list = [...packs.entries()].sort((a, b) => Date.parse(a[1][0].date_created) - Date.parse(b[1][0].date_created));
  const groups: { refs: string[]; orders: T[]; at: number; who: string }[] = [];
  for (const [ref, os] of list) {
    const w = who(os[0]); const at = Date.parse(os[0].date_created);
    const g = groups.find((x) => x.who === w && Math.abs(at - x.at) <= minutes * 60_000);
    if (g) { g.refs.push(ref); g.orders.push(...os); } else groups.push({ refs: [ref], orders: [...os], at, who: w });
  }
  return groups;
}

const fill = (t: string, v: Record<string, string>) => t.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? "").replace(/\s+/g, " ").trim().slice(0, 350);
const short = (t: string) => (t.length > 70 ? `${t.slice(0, 67).trim()}…` : t);
const days = (iso: string | null) => (iso ? (Date.now() - Date.parse(iso)) / 864e5 : Infinity);

/** Letra de una factura en PDF (por el código de comprobante de ARCA). */
async function letterOf(pdf: Uint8Array): Promise<string | null> {
  try {
    const text = (await pdfLines(pdf, 1)).flat().join(" ").toUpperCase();
    const cod = text.match(/C[OÓ]D(?:IGO)?\.?\s*(?:N[°º]?\s*)?0*(\d{1,3})\b/);
    if (cod) return ({ 1: "A", 2: "A", 3: "A", 6: "B", 7: "B", 8: "B", 11: "C", 12: "C", 13: "C", 51: "M" } as Record<number, string>)[Number(cod[1])] ?? null;
    const m = text.match(/FACTURA\s+([ABCM])\b/);
    return m ? m[1] : null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Compras: pedido de factura A
// ---------------------------------------------------------------------------
export async function runPurchaseInvoices(ml: Ml, store: Store, prefs: MsgPrefs) {
  if (!prefs.buyInvoice) return { off: true };
  // sólo compras desde que se activó (para no escribirle a vendedores de compras viejas)
  const since = prefs.since ? Date.parse(prefs.since) : Date.now();
  const logs = new Map((await rows<Log>(store, "ml_msg_log")).filter((l) => l.kind === "compra_factura").map((l) => [l.ref, l]));
  const r = await ml.get<{ results: BuyOrder[] }>(`/orders/search?buyer=${ml.userId}&sort=date_desc&limit=50`);
  if (!r.ok) return { error: r.error };
  const orders = r.data.results.filter((o) => o.status === "paid" && Date.parse(o.date_created) >= since - 60_000 && o.seller?.id);
  // una compra con varios productos del mismo vendedor viene como pack
  const packs = new Map<string, BuyOrder[]>();
  for (const o of orders) { const k = String(o.pack_id ?? o.id); packs.set(k, [...(packs.get(k) ?? []), o]); }
  const out: Record<string, unknown>[] = [];
  let pedidas = 0, recordadas = 0, recibidas = 0;

  const groups = groupNear(packs, (o) => String(o.seller!.id));
  await pool(groups, 3, async (g) => {
    // la orden "principal" es la que ya tiene la conversación; las demás quedan como agrupadas
    const ref = g.refs.find((r) => logs.get(r) && logs.get(r)!.state !== "agrupada") ?? g.refs[0];
    const os = g.orders;
    for (const r of g.refs) {
      const l = logs.get(r);
      if (r !== ref && (!l || !["agrupada", "recibida", "cerrada"].includes(l.state)))
        out.push({ kind: "compra_factura", ref: r, state: "agrupada", title: `Junto con ${ref}`, counterpart: os[0].seller?.nickname ?? null, counterpart_id: String(os[0].seller!.id), sent: 0, updated_at: new Date().toISOString() });
    }
    // ¿ya se le pidió hace poco a este vendedor por otra compra? no se le escribe dos veces seguidas
    if (!logs.get(ref) && [...logs.values()].some((l) => l.kind === "compra_factura" && l.counterpart_id === String(os[0].seller!.id) && l.sent > 0 && days(l.last_sent_at) < 1 / 48)) {
      out.push({ kind: "compra_factura", ref, state: "agrupada", title: "Ya se le pidió hace minutos", counterpart_id: String(os[0].seller!.id), sent: 0, updated_at: new Date().toISOString() });
      return;
    }
    const log = logs.get(ref);
    if (log && ["recibida", "no_es_a_avisada", "cerrada"].includes(log.state)) return;
    if (log && days(log.created_at) > 30) { out.push({ kind: "compra_factura", ref, state: "cerrada", updated_at: new Date().toISOString() }); return; }
    const seller = os[0].seller!;
    const title = os.map((o) => o.order_items.map((i) => (i.quantity > 1 ? `${i.quantity} × ${i.item.title}` : i.item.title)).join(", ")).join(", ");
    const amount = os.reduce((a, o) => a + Number(o.total_amount ?? 0), 0);
    const base = { kind: "compra_factura", ref, title, counterpart: seller.nickname ?? null, counterpart_id: String(seller.id), amount, updated_at: new Date().toISOString() };
    const path = `/messages/packs/${ref}/sellers/${seller.id}?tag=post_sale`;
    const send = (text: string) => ml.post(path, { from: { user_id: String(ml.userId) }, to: { user_id: String(seller.id) }, text });

    // ¿llegó la factura? 1) la que el vendedor sube a la compra en ML; 2) un PDF que mande por mensaje
    let invoice: Record<string, unknown> | null = null;
    let doc: { id: string; filename?: string } | undefined, docRef = ref;
    for (const r of [ref, ...g.refs.filter((x) => x !== ref)]) {
      const fd = await ml.get<{ fiscal_documents?: { id: string; filename?: string; file_type?: string }[] }>(`/packs/${r}/fiscal_documents`);
      doc = fd.ok ? fd.data?.fiscal_documents?.[0] : undefined;
      if (doc) { docRef = r; break; }
    }
    if (doc) {
      let letter: string | null = null;
      const pdf = await ml.raw(`/packs/${docRef}/fiscal_documents/${doc.id}`).catch(() => null);
      if (pdf?.ok) letter = await letterOf(new Uint8Array(await pdf.arrayBuffer()));
      invoice = { source: "ml", file_id: doc.id, filename: doc.filename ?? null, letter, pack: docRef };
    }
    if (!invoice && log) {
      const m = await ml.get<{ messages?: Msg[] }>(`/messages/packs/${ref}/sellers/${seller.id}?tag=post_sale&mark_as_read=false&limit=20`);
      const att = (m.ok ? m.data?.messages ?? [] : [])
        .filter((x) => String(x.from?.user_id) === String(seller.id))
        .flatMap((x) => x.message_attachments ?? [])
        .find((a) => /\.pdf$/i.test(a.filename ?? a.original_filename ?? "") || /pdf/i.test(a.type ?? ""));
      if (att?.filename) {
        let letter: string | null = null;
        const pdf = await ml.raw(`/messages/attachments/${encodeURIComponent(att.filename)}?tag=post_sale&site_id=MLA`).catch(() => null);
        if (pdf?.ok) letter = await letterOf(new Uint8Array(await pdf.arrayBuffer()));
        invoice = { source: "mensaje", file_id: att.filename, filename: att.original_filename ?? att.filename, letter };
      }
    }

    if (invoice) {
      const letter = invoice.letter as string | null;
      if (letter && letter !== "A") {
        // llegó B o C: se le pide una sola vez que la rehaga
        if (!(await claim(store, { ...base, state: "no_es_a_avisada", invoice, sent: (log?.sent ?? 0) + 1, last_sent_at: new Date().toISOString(), last_error: null }, log ?? null))) return;
        const s = await send(fill(prefs.fixText, { producto: short(title), letra: `Factura ${letter}` }));
        if (!s.ok) out.push({ ...base, state: "no_es_a", invoice, sent: log?.sent ?? 0, last_sent_at: log?.last_sent_at ?? null, last_error: s.error ?? null });
      } else { recibidas++; out.push({ ...base, state: "recibida", invoice, sent: log?.sent ?? 0, last_error: null }); }
      return;
    }

    if (!log) {
      // primero se anota como enviado; si no se pudo anotar, no se manda (así no se repite)
      if (!(await claim(store, { ...base, state: "pedida", sent: 1, last_sent_at: new Date().toISOString(), invoice: null, last_error: null }, null))) return;
      const s = await send(fill(prefs.buyText, { producto: short(title) }));
      if (s.ok) pedidas++;
      else out.push({ ...base, state: "error", sent: 0, last_sent_at: null, invoice: null, last_error: s.error ?? "No se pudo enviar" });
      return;
    }
    if (log.state === "error" && log.sent === 0) {
      // reintenta el primer pedido (una vez por hora como mucho)
      if (days(log.last_sent_at ?? log.created_at) < 1 / 24) return;
      if (!(await claim(store, { ...base, state: "pedida", sent: 1, last_sent_at: new Date().toISOString(), last_error: null }, log))) return;
      const s = await send(fill(prefs.buyText, { producto: short(title) }));
      if (s.ok) pedidas++;
      else out.push({ ...base, state: "error", sent: 0, last_sent_at: new Date().toISOString(), last_error: s.error ?? null });
      return;
    }
    // no llegó: recordatorio cada N días, hasta el máximo
    if (log.sent >= 1 && log.sent - 1 < prefs.maxReminders && days(log.last_sent_at) >= prefs.remindDays) {
      if (!(await claim(store, { ...base, state: "recordada", sent: log.sent + 1, last_sent_at: new Date().toISOString(), last_error: null }, log))) return;
      const s = await send(fill(prefs.remindText, { producto: short(title) }));
      if (s.ok) recordadas++;
      else out.push({ ...base, state: log.state, sent: log.sent, last_sent_at: log.last_sent_at, last_error: s.error ?? null });
    }
  });
  await upsert(store, out);
  return { compras: groups.length, pedidas, recordadas, recibidas };
}

// ---------------------------------------------------------------------------
// Ventas: mensaje al vender y respuesta fuera de horario
// ---------------------------------------------------------------------------
type SaleOrder = ApiOrder & { buyer?: { id: number; nickname?: string; first_name?: string } };
type Hours = { hours_from: number; hours_to: number; work_days: number[] } | null;

export function isOffHours(h: Hours, now = new Date()) {
  if (!h) return false;
  const ar = new Date(now.getTime() - 3 * 3600e3);
  const day = ar.getUTCDay() === 0 ? 7 : ar.getUTCDay();
  const hour = ar.getUTCHours();
  return !(h.work_days ?? [1, 2, 3, 4, 5]).includes(day) || hour < h.hours_from || hour >= h.hours_to;
}

export async function runSaleMessages(ml: Ml, store: Store, prefs: MsgPrefs, sales: SaleOrder[], hours: Hours) {
  if (!prefs.saleMsg && !prefs.offHours) return { off: true };
  const logs = new Map((await rows<Log>(store, "ml_msg_log")).filter((l) => l.kind.startsWith("venta_")).map((l) => [`${l.kind}:${l.ref}`, l]));
  const out: Record<string, unknown>[] = [];
  let enviados = 0, fuera = 0;

  if (prefs.saleMsg) {
    const since = prefs.since ? Date.parse(prefs.since) : Date.now();
    const packs = new Map<string, SaleOrder[]>();
    for (const o of sales.filter((x) => x.status === "paid" && Date.parse(x.date_created) >= since - 60_000)) {
      const k = String(o.pack_id ?? o.id); packs.set(k, [...(packs.get(k) ?? []), o]);
    }
    const sentTo = (id: string) => [...logs.values()].some((l) => l.kind === "venta_mensaje" && l.counterpart_id === id && l.sent > 0 && days(l.last_sent_at) < 0.5);
    const groups = groupNear(packs, (o) => String(o.buyer?.id ?? o.id));
    await pool(groups.filter((g) => !g.refs.some((r) => logs.has(`venta_mensaje:${r}`))), 3, async (g) => {
      const [ref, ...rest] = g.refs;
      const os = g.orders;
      const b = os[0].buyer;
      const bid = b?.id ? String(b.id) : null;
      const now = new Date().toISOString();
      for (const r of rest) out.push({ kind: "venta_mensaje", ref: r, state: "agrupada", title: `Junto con ${ref}`, counterpart: b?.nickname ?? null, counterpart_id: bid, sent: 0, updated_at: now });
      const title = os.map((o) => o.order_items.map((i) => i.item.title).join(", ")).join(", ");
      const base = { kind: "venta_mensaje", ref, title, counterpart: b?.nickname ?? null, counterpart_id: bid, amount: os.reduce((a, o) => a + Number(o.total_amount ?? 0), 0), updated_at: now };
      // al mismo comprador, un solo mensaje cada 12 horas aunque haga varias compras
      if (bid && sentTo(bid)) { out.push({ ...base, state: "agrupada", sent: 0 }); return; }
      if (!(await claim(store, { ...base, state: "enviado", sent: 1, last_sent_at: now, last_error: null }, null))) return;
      const text = fill(prefs.saleText, { nombre: (b?.first_name ?? "").split(" ")[0] || "", producto: short(title) });
      // ML sólo deja que el vendedor empiece la conversación eligiendo un motivo ("Otros", 1 mensaje)
      const r = await ml.post(`/messages/action_guide/packs/${ref}/option?tag=post_sale`, { option_id: "OTHER", text });
      if (r.ok) enviados++;
      else out.push({ ...base, state: "error", sent: 0, last_error: r.error ?? null });
    });
  }

  if (prefs.offHours && isOffHours(hours)) {
    const u = await ml.get<{ results?: { resource: string; count: number }[] }>(`/messages/unread?role=seller&tag=post_sale`);
    const list = (u.ok ? u.data?.results ?? [] : []).map((x) => x.resource.match(/packs\/(\d+)/)?.[1]).filter((x): x is string => !!x);
    await pool(list.slice(0, 20), 3, async (ref) => {
      const prev = logs.get(`venta_fuera_horario:${ref}`);
      if (prev && days(prev.last_sent_at) < 0.5) return; // una vez cada 12 horas por conversación
      const m = await ml.get<{ messages?: Msg[] }>(`/messages/packs/${ref}/sellers/${ml.userId}?tag=post_sale&mark_as_read=false&limit=5`);
      const buyerMsg = (m.ok ? m.data?.messages ?? [] : []).find((x) => String(x.from?.user_id) !== String(ml.userId));
      const buyerId = buyerMsg?.from?.user_id;
      if (!buyerId) return;
      const row = { kind: "venta_fuera_horario", ref, counterpart_id: String(buyerId), updated_at: new Date().toISOString() };
      if (!(await claim(store, { ...row, state: "enviado", sent: (prev?.sent ?? 0) + 1, last_sent_at: new Date().toISOString(), last_error: null }, prev ?? null))) return;
      const r = await ml.post(`/messages/packs/${ref}/sellers/${ml.userId}?tag=post_sale`, { from: { user_id: String(ml.userId) }, to: { user_id: String(buyerId) }, text: prefs.offHoursText.slice(0, 350) });
      if (r.ok) fuera++;
      else out.push({ ...row, state: "error", sent: prev?.sent ?? 0, last_sent_at: prev?.last_sent_at ?? null, last_error: r.error ?? null });
    });
  }
  await upsert(store, out);
  return { enviados, fuera };
}

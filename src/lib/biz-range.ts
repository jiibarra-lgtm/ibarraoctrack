import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 864e5;
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY) + 1;
const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-AR", { day: "numeric", month: "short", timeZone: "UTC" }).replace(".", "");

export type BizRange = { start: string; end: string; prevStart: string; prevEnd: string; prevLabel: string; days: number };

/** Período elegido (?desde=&hasta=), por defecto este mes, y el anterior de la misma cantidad de días. */
export function rangeFromParams(sp: { desde?: string; hasta?: string }, today: string, def: "mes" | "12m" = "mes"): BizRange {
  let end = sp.hasta && ISO.test(sp.hasta) && sp.hasta <= today ? sp.hasta : today;
  let start = sp.desde && ISO.test(sp.desde) ? sp.desde : def === "12m" ? addDays(today, -364) : `${today.slice(0, 7)}-01`;
  if (start > end) [start, end] = [end, start];
  if (daysBetween(start, end) > 731) start = addDays(end, -730);
  const days = daysBetween(start, end);
  const prevEnd = addDays(start, -1), prevStart = addDays(prevEnd, -(days - 1));
  return { start, end, prevStart, prevEnd, prevLabel: `${fmt(prevStart)} – ${fmt(prevEnd)}`, days };
}

type Raw = { d: string; [k: string]: number | string };
const toRows = (data: Raw[] | null) => (data ?? []).map(({ d, ...x }) => {
  const o: Record<string, number | string> = { date: d };
  for (const [k, v] of Object.entries(x)) o[k] = Number(v ?? 0);
  return o as { date: string } & Record<string, number>;
});

/** Datos del tablero de licitaciones para un período: días, días del período anterior, totales y rankings. */
export async function loadBizRange(sb: SupabaseClient, org: string, r: BizRange) {
  const [cur, prev, pos] = await Promise.all([
    sb.rpc("biz_daily", { p_org: org, p_from: r.start, p_to: r.end }),
    sb.rpc("biz_daily", { p_org: org, p_from: r.prevStart, p_to: r.prevEnd }),
    sb.from("purchase_orders_overview").select("id, customer_id, customer_name, total_amount")
      .eq("org_id", org).eq("currency", "ARS").not("status", "in", "(anulada,borrador)").gte("issue_date", r.start).lte("issue_date", r.end).limit(5000),
  ]);
  const rows = toRows(cur.data as Raw[] | null), prevRows = toRows(prev.data as Raw[] | null);
  const total = rows.reduce<Record<string, number>>((a, x) => { for (const [k, v] of Object.entries(x)) if (typeof v === "number") a[k] = (a[k] ?? 0) + v; return a; }, {});
  const tot = (k: string) => total[k] ?? 0;

  const poList = (pos.data ?? []) as { id: string; customer_id: string | null; customer_name: string | null; total_amount: string | null }[];
  const custMap = new Map<string, { id: string | null; name: string; amount: number; orders: number }>();
  for (const p of poList) {
    const k = p.customer_id ?? p.customer_name ?? "—";
    const c = custMap.get(k) ?? { id: p.customer_id, name: p.customer_name ?? "Sin organismo", amount: 0, orders: 0 };
    c.amount += Number(p.total_amount ?? 0); c.orders += 1; custMap.set(k, c);
  }
  const topCustomers = [...custMap.values()].sort((a, b) => b.amount - a.amount).slice(0, 8);

  let topProducts: { name: string; amount: number; qty: number; orders: number }[] = [];
  if (poList.length) {
    const { data: items } = await sb.from("purchase_order_items").select("purchase_order_id, bac_code, description_original, quantity, total_amount, products(name)")
      .in("purchase_order_id", poList.map((p) => p.id)).limit(20000);
    const pm = new Map<string, { name: string; amount: number; qty: number; ocs: Set<string> }>();
    for (const it of (items ?? []) as unknown as { purchase_order_id: string; bac_code: string | null; description_original: string; quantity: string; total_amount: string; products: { name: string } | null }[]) {
      const name = it.products?.name ?? shortName(it.description_original);
      const k = it.products?.name ?? it.bac_code ?? name;
      const g = pm.get(k) ?? { name, amount: 0, qty: 0, ocs: new Set<string>() };
      g.amount += Number(it.total_amount ?? 0); g.qty += Number(it.quantity ?? 0); g.ocs.add(it.purchase_order_id); pm.set(k, g);
    }
    topProducts = [...pm.values()].sort((a, b) => b.amount - a.amount).slice(0, 8).map((g) => ({ name: g.name, amount: g.amount, qty: g.qty, orders: g.ocs.size }));
  }

  return {
    rows, prevRows, topCustomers, topProducts,
    total: {
      awarded: tot("awarded"), orders: tot("orders"), sales_net: tot("sales_net"), sales_costed: tot("sales_costed"), est_cost: tot("est_cost"), est_profit: tot("est_profit"),
      delivered: tot("delivered"), deliveries: tot("deliveries"), invoiced: tot("invoiced"), collected: tot("collected"), purchases: tot("purchases"),
    },
  };
}

/** "TOALLA DE PAPEL . Modelo: De 22 x 36 cm…" → "Toalla de papel · De 22 x 36 cm" */
export function shortName(desc: string) {
  const [head, ...rest] = desc.split(/\s*\.\s*Modelo:\s*/i);
  const base = head.replace(/\s+/g, " ").trim().toLowerCase().replace(/^./, (c) => c.toUpperCase());
  const model = rest.join(" ").split(/[.;]/)[0]?.trim();
  return (model ? `${base} · ${model}` : base).slice(0, 70);
}

import type { Metadata } from "next";
import Link from "next/link";
import { Search } from "lucide-react";
import { requireOrg } from "@/lib/session";
import { PageHeader } from "@/components/ui/primitives";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Conglomerado de renglones" };

type PO = { id: string; bac_number: string | null; display_number: string | null; customer_name: string | null; dependencia: string | null; issue_date: string | null; status: string; currency: string | null };
type Item = { id: string; purchase_order_id: string; line_number: number | null; option_number: number | null; description_normalized: string | null; description_original: string | null; quantity: number; unit: string | null; unit_price: number | null; total_amount: number | null; delivery_address: string | null };
type Row = Item & { delivered: number; left: number; po: PO; due: string | null };

const todayAr = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const short = (d: string) => d.split(/ Modelo:| Demás especificaciones| Aplicacion:| Aplicación:/i)[0].replace(/\s+/g, " ").trim();
const n = (x: number) => x.toLocaleString("es-AR", { maximumFractionDigits: 2 });
const poName = (p: PO) => p.dependencia || p.customer_name || "";

export default async function RenglonesPage({ searchParams }: { searchParams: Promise<{ q?: string; ver?: string; estado?: string }> }) {
  const sp = await searchParams;
  const s = await requireOrg();
  const org = s.org.org_id;
  const ver = sp.ver === "producto" ? "producto" : "oc";
  const estado = sp.estado === "todas" ? "todas" : "pendientes";
  const q = (sp.q ?? "").trim();
  const today = todayAr();

  const { data: posData } = await s.supabase.from("purchase_orders_overview")
    .select("id, bac_number, display_number, customer_name, dependencia, issue_date, status, currency")
    .eq("org_id", org).not("status", "in", "(anulada,borrador)").order("issue_date", { ascending: false }).limit(estado === "todas" ? 300 : 400);
  const pos = (posData ?? []) as PO[];
  const ids = pos.map((p) => p.id);
  const items: Item[] = [];
  const sums: { purchase_order_id: string; due_date: string | null; delivered_pct: number | null }[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const chunk = ids.slice(i, i + 150);
    const [{ data: it }, { data: sm }] = await Promise.all([
      s.supabase.from("purchase_order_items").select("id, purchase_order_id, line_number, option_number, description_normalized, description_original, quantity, unit, unit_price, total_amount, delivery_address").in("purchase_order_id", chunk).order("line_number").limit(3000),
      s.supabase.from("po_delivery_summary").select("purchase_order_id, due_date, delivered_pct").in("purchase_order_id", chunk),
    ]);
    items.push(...((it ?? []) as Item[]));
    sums.push(...((sm ?? []) as typeof sums));
  }
  const itemIds = items.map((i) => i.id);
  const done = new Map<string, number>();
  for (let i = 0; i < itemIds.length; i += 300) {
    const { data } = await s.supabase.from("delivery_items").select("purchase_order_item_id, quantity, deliveries!inner(status)")
      .in("purchase_order_item_id", itemIds.slice(i, i + 300)).not("deliveries.status", "in", "(cancelada,rechazada)");
    for (const d of (data ?? []) as { purchase_order_item_id: string; quantity: number }[]) done.set(d.purchase_order_item_id, (done.get(d.purchase_order_item_id) ?? 0) + Number(d.quantity));
  }
  const poById = new Map(pos.map((p) => [p.id, p]));
  const dueBy = new Map(sums.map((x) => [x.purchase_order_id, x.due_date]));
  let rows: Row[] = items.map((i) => {
    const delivered = done.get(i.id) ?? 0;
    return { ...i, delivered, left: Math.max(0, Number(i.quantity) - delivered), po: poById.get(i.purchase_order_id)!, due: dueBy.get(i.purchase_order_id) ?? null };
  }).filter((r) => r.po);
  if (estado === "pendientes") rows = rows.filter((r) => r.left > 0);
  if (q) {
    const t = fold(q);
    const lineQ = /^(r|renglon|renglón)?\s*(\d{1,3})$/i.exec(q);
    rows = rows.filter((r) => (lineQ && String(r.line_number) === lineQ[2]) ||
      fold([r.description_original ?? "", r.description_normalized ?? "", r.po.bac_number ?? "", r.po.display_number ?? "", poName(r.po)].join(" ")).includes(t));
  }

  // Por OC: lo más urgente primero
  const byOc = new Map<string, Row[]>();
  for (const r of rows) byOc.set(r.purchase_order_id, [...(byOc.get(r.purchase_order_id) ?? []), r]);
  const ocGroups = [...byOc.values()].sort((a, b) => (a[0].due ?? "9").localeCompare(b[0].due ?? "9"));
  // Por producto: suma de lo que falta entregar
  const byProd = new Map<string, { name: string; unit: string; left: number; qty: number; rows: Row[] }>();
  for (const r of rows) {
    const name = short(String(r.description_normalized || r.description_original || "Sin descripción"));
    const k = `${fold(name).slice(0, 70)}|${fold(r.unit ?? "")}`;
    const g = byProd.get(k) ?? { name, unit: r.unit ?? "", left: 0, qty: 0, rows: [] };
    g.left += r.left; g.qty += Number(r.quantity); g.rows.push(r);
    byProd.set(k, g);
  }
  const prodGroups = [...byProd.values()].sort((a, b) => b.left - a.left || b.qty - a.qty);

  const href = (o: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const v = { q, ver, estado, ...o };
    if (v.q) p.set("q", v.q);
    if (v.ver && v.ver !== "oc") p.set("ver", v.ver);
    if (v.estado && v.estado !== "pendientes") p.set("estado", v.estado);
    const s2 = p.toString();
    return `/renglones${s2 ? `?${s2}` : ""}`;
  };
  const pill = (active: boolean) => cn("rounded-full px-3 py-1.5 text-sm font-medium", active ? "bg-primary text-primary-fg" : "bg-field text-fg-muted hover:text-fg");
  const dueTone = (d: string | null) => (!d ? "text-fg-subtle" : d < today ? "text-danger" : d <= new Date(Date.parse(`${today}T12:00:00Z`) + 7 * 864e5).toISOString().slice(0, 10) ? "text-warn" : "text-fg-muted");

  return (
    <>
      <PageHeader title="Conglomerado de renglones" description="Todos los renglones de las órdenes de compra: número de renglón, producto, cantidad, lo entregado y lo que falta. Por OC o sumado por producto." />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={href({ ver: "oc" })} className={pill(ver === "oc")}>Por orden de compra</Link>
        <Link href={href({ ver: "producto" })} className={pill(ver === "producto")}>Sumado por producto</Link>
        <span className="mx-1 text-fg-subtle">·</span>
        <Link href={href({ estado: "pendientes" })} className={pill(estado === "pendientes")}>Con algo por entregar</Link>
        <Link href={href({ estado: "todas" })} className={pill(estado === "todas")}>Todos</Link>
        <form action="/renglones" className="relative ml-auto w-full sm:w-80">
          {ver !== "oc" && <input type="hidden" name="ver" value={ver} />}
          {estado !== "pendientes" && <input type="hidden" name="estado" value={estado} />}
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
          <input name="q" defaultValue={q} placeholder="Producto, OC, organismo o renglón (ej. 44)" className="h-10 w-full rounded-xl border border-card-border bg-field pl-9 pr-3 text-sm outline-none focus:border-primary" />
        </form>
      </div>

      <p className="mb-4 text-sm text-fg-muted">
        {rows.length} renglones en {byOc.size} órdenes{estado === "pendientes" ? " con algo por entregar" : ""}{q ? ` · búsqueda “${q}”` : ""}.
      </p>

      {!rows.length && <div className="rounded-2xl border border-card-border bg-surface p-10 text-center text-fg-muted">No hay renglones para mostrar.</div>}

      {ver === "oc" ? (
        <div className="space-y-4">
          {ocGroups.map((g) => {
            const p = g[0].po;
            const left = g.filter((r) => r.left > 0).length;
            return (
              <section key={p.id} className="overflow-hidden rounded-2xl border border-card-border bg-surface">
                <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-border px-4 py-3">
                  <Link href={`/ordenes/${p.id}`} className="font-semibold tabular-nums hover:underline">OC {p.bac_number ?? p.display_number}</Link>
                  <span className="text-sm text-fg-muted">{poName(p)}</span>
                  <span className={cn("ml-auto text-sm font-medium", dueTone(g[0].due))}>{g[0].due ? `${g[0].due < today ? "Venció" : "Vence"} ${formatDate(g[0].due)}` : "Sin fecha límite"}</span>
                  <span className="text-xs text-fg-subtle">{left ? `${left} de ${g.length} renglones con faltante` : "todo entregado"}</span>
                </header>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs text-fg-subtle">
                      <tr><th className="px-4 py-2 font-medium">Renglón</th><th className="px-2 py-2 font-medium">Producto</th><th className="px-2 py-2 text-right font-medium">Pedido</th><th className="px-2 py-2 text-right font-medium">Entregado</th><th className="px-2 py-2 text-right font-medium">Falta</th><th className="px-4 py-2 text-right font-medium">Total</th></tr>
                    </thead>
                    <tbody>
                      {g.map((r) => (
                        <tr key={r.id} className="border-t border-border align-top">
                          <td className="whitespace-nowrap px-4 py-2 font-semibold tabular-nums">Renglón {r.line_number ?? "—"}{r.option_number && r.option_number > 1 ? <span className="font-normal text-fg-subtle"> · op. {r.option_number}</span> : null}</td>
                          <td className="min-w-64 px-2 py-2">
                            <span className="block">{short(String(r.description_normalized || r.description_original || ""))}</span>
                            {r.delivery_address && <span className="block text-xs text-fg-subtle">Entrega: {r.delivery_address}</span>}
                          </td>
                          <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{n(Number(r.quantity))} <span className="text-xs text-fg-subtle">{(r.unit ?? "").toLowerCase()}</span></td>
                          <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-fg-muted">{n(r.delivered)}</td>
                          <td className={cn("whitespace-nowrap px-2 py-2 text-right font-semibold tabular-nums", r.left > 0 ? "text-warn" : "text-accent")}>{r.left > 0 ? n(r.left) : "✓"}</td>
                          <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums text-fg-muted">{r.total_amount != null ? formatMoney(Number(r.total_amount), p.currency ?? "ARS") : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-card-border bg-surface">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-fg-subtle">
              <tr><th className="px-4 py-2 font-medium">Producto</th><th className="px-2 py-2 text-right font-medium">Falta entregar</th><th className="px-2 py-2 text-right font-medium">Pedido total</th><th className="px-4 py-2 font-medium">En qué OC y renglón</th></tr>
            </thead>
            <tbody>
              {prodGroups.map((g) => (
                <tr key={`${g.name}|${g.unit}`} className="border-t border-border align-top">
                  <td className="min-w-64 px-4 py-2.5 font-medium">{g.name}</td>
                  <td className={cn("whitespace-nowrap px-2 py-2.5 text-right font-semibold tabular-nums", g.left > 0 ? "text-warn" : "text-accent")}>{g.left > 0 ? n(g.left) : "✓"} <span className="text-xs font-normal text-fg-subtle">{g.unit.toLowerCase()}</span></td>
                  <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-fg-muted">{n(g.qty)}</td>
                  <td className="px-4 py-2.5 text-xs">
                    <div className="flex flex-wrap gap-1.5">
                      {g.rows.slice(0, 12).map((r) => (
                        <Link key={r.id} href={`/ordenes/${r.purchase_order_id}`} className="rounded-md bg-field px-2 py-1 tabular-nums hover:text-fg" title={poName(r.po)}>
                          {r.po.bac_number ?? r.po.display_number} · R{r.line_number}{r.left > 0 ? ` · falta ${n(r.left)}` : ""}
                        </Link>
                      ))}
                      {g.rows.length > 12 && <span className="px-1 py-1 text-fg-subtle">+{g.rows.length - 12}</span>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

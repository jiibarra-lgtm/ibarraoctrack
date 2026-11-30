import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { requireOrg } from "@/lib/session";
import { Card, PageHeader } from "@/components/ui/primitives";
import { formatMoney, todayISO } from "@/lib/format";
import { BizBoard, type BizDay } from "@/components/stats/biz-board";
import { loadBizRange, rangeFromParams, shortName } from "@/lib/biz-range";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Ganancias" };

const BUCKETS = [
  { label: "Pierde plata", test: (m: number) => m < 0, cls: "bg-danger" },
  { label: "0 a 10 %", test: (m: number) => m >= 0 && m < 10, cls: "bg-warn" },
  { label: "10 a 20 %", test: (m: number) => m >= 10 && m < 20, cls: "bg-brand/70" },
  { label: "20 a 30 %", test: (m: number) => m >= 20 && m < 30, cls: "bg-brand" },
  { label: "Más de 30 %", test: (m: number) => m >= 30, cls: "bg-accent" },
];

type PR = { purchase_order_id: string; customer_id: string | null; sales_net: string; operating_profit_estimated: string | null; operating_margin_estimated: string | null };

export default async function ProfitPage({ searchParams }: { searchParams: Promise<{ desde?: string; hasta?: string }> }) {
  const sp = await searchParams;
  const s = await requireOrg();
  const org = s.org.org_id;
  const today = todayISO();
  const r = rangeFromParams(sp, today, "12m");

  const [biz, pos] = await Promise.all([
    loadBizRange(s.supabase, org, r),
    s.supabase.from("purchase_orders_overview").select("id, bac_number, customer_id, customer_name").eq("org_id", org).eq("currency", "ARS")
      .not("status", "in", "(anulada,borrador)").gte("issue_date", r.start).lte("issue_date", r.end).limit(5000),
  ]);
  const poList = (pos.data ?? []) as { id: string; bac_number: string | null; customer_id: string | null; customer_name: string | null }[];
  const ids = poList.map((p) => p.id);
  const [{ data: prof }, { data: items }] = ids.length ? await Promise.all([
    s.supabase.from("po_profitability").select("purchase_order_id, customer_id, sales_net, operating_profit_estimated, operating_margin_estimated").in("purchase_order_id", ids),
    s.supabase.from("po_item_profitability").select("purchase_order_id, description_original, quantity, sales_gross, estimated_cost").in("purchase_order_id", ids).limit(20000),
  ]) : [{ data: [] }, { data: [] }];
  const pr = (prof ?? []) as PR[];
  const name = new Map(poList.map((p) => [p.id, p.customer_name ?? "Sin organismo"]));
  const bac = new Map(poList.map((p) => [p.id, p.bac_number ?? ""]));

  // Por organismo: cuánto vendiste y cuánto ganaste
  const orgs = new Map<string, { name: string; n: number; net: number; netC: number; profit: number }>();
  for (const x of pr) {
    const k = x.customer_id ?? name.get(x.purchase_order_id) ?? "—";
    const g = orgs.get(k) ?? { name: name.get(x.purchase_order_id) ?? "Sin organismo", n: 0, net: 0, netC: 0, profit: 0 };
    g.n++; g.net += Number(x.sales_net);
    if (x.operating_profit_estimated !== null) { g.netC += Number(x.sales_net); g.profit += Number(x.operating_profit_estimated); }
    orgs.set(k, g);
  }
  const orgRows = [...orgs.values()].sort((a, b) => b.profit - a.profit || b.net - a.net).slice(0, 12);

  // Por producto
  const div = 1.21;
  const prods = new Map<string, { name: string; net: number; netC: number; cost: number; qty: number }>();
  for (const it of (items ?? []) as { description_original: string; quantity: string; sales_gross: string; estimated_cost: string | null }[]) {
    const k = shortName(it.description_original);
    const g = prods.get(k) ?? { name: k, net: 0, netC: 0, cost: 0, qty: 0 };
    const net = Number(it.sales_gross) / div;
    g.net += net; g.qty += Number(it.quantity);
    if (it.estimated_cost !== null) { g.netC += net; g.cost += Number(it.estimated_cost); }
    prods.set(k, g);
  }
  const prodRows = [...prods.values()].map((g) => ({ ...g, profit: g.netC - g.cost })).sort((a, b) => b.profit - a.profit || b.net - a.net).slice(0, 12);

  // Distribución de márgenes y las que pierden
  const withM = pr.filter((x) => x.operating_margin_estimated !== null);
  const dist = BUCKETS.map((b) => ({ ...b, n: withM.filter((x) => b.test(Number(x.operating_margin_estimated))).length }));
  const maxDist = Math.max(1, ...dist.map((d) => d.n));
  const losing = withM.filter((x) => Number(x.operating_margin_estimated) < 5).sort((a, b) => Number(a.operating_margin_estimated) - Number(b.operating_margin_estimated)).slice(0, 8);
  const noCost = pr.length - withM.length;
  const t = biz.total;

  return (
    <>
      <PageHeader title="Ganancias" description="Cuánto ganás con lo que te adjudican: por período, por organismo y por producto. Todo sin IVA." />
      <div className="flex flex-col gap-6">
        <BizBoard variant="ganancia" title="Ganancia del período" start={r.start} end={r.end} today={today} prevLabel={r.prevLabel} rows={biz.rows as BizDay[]} prevRows={biz.prevRows as BizDay[]}
          note={noCost > 0 ? <span className="text-warn">{noCost} de {pr.length} órdenes no tienen costo cargado y no suman a la ganancia. <Link href="/analitica/mes?ver=sin-costo" className="underline">Cargar costos</Link></span> : undefined} />

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="grid min-w-0 gap-5 lg:grid-cols-2">
            <ProfitTable title="Por organismo" sub="Ordenado por lo que te dejan" rows={orgRows.map((o) => ({ key: o.name, label: o.name, sub: `${o.n} orden${o.n === 1 ? "" : "es"} · vendido ${formatMoney(o.net)}`, profit: o.netC ? o.profit : null, margin: o.netC ? (o.profit / o.netC) * 100 : null }))} />
            <ProfitTable title="Por producto" sub="Ordenado por lo que te dejan" rows={prodRows.map((p) => ({ key: p.name, label: p.name, sub: `${Math.round(p.qty).toLocaleString("es-AR")} u · vendido ${formatMoney(p.net)}`, profit: p.netC ? p.profit : null, margin: p.netC ? (p.profit / p.netC) * 100 : null }))} />
          </div>
          <div className="flex flex-col gap-5">
            <Card className="p-4 sm:p-5">
              <h2 className="text-base font-semibold">Cómo son tus márgenes</h2>
              <p className="mb-3 text-xs text-fg-subtle">Cantidad de órdenes según cuánto ganás en cada una</p>
              <div className="space-y-2">
                {dist.map((d) => (
                  <div key={d.label} className="grid grid-cols-[92px_minmax(0,1fr)_28px] items-center gap-2 text-sm">
                    <span className="text-xs text-fg-muted">{d.label}</span>
                    <span className="h-4 rounded bg-field"><span className={cn("block h-full rounded", d.cls)} style={{ width: `${(d.n / maxDist) * 100}%` }} /></span>
                    <span className="text-right text-xs tabular-nums">{d.n}</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card className="overflow-hidden">
              <div className="border-b border-border px-4 py-3">
                <h2 className="flex items-center gap-2 text-base font-semibold"><AlertTriangle className="size-4 text-warn" /> Para revisar</h2>
                <p className="text-xs text-fg-subtle">Órdenes que dejan menos del 5 %</p>
              </div>
              {!losing.length ? <p className="px-4 py-6 text-center text-sm text-fg-muted">Ninguna. Bien ahí.</p> : (
                <ul className="divide-y divide-border">
                  {losing.map((x) => (
                    <li key={x.purchase_order_id}>
                      <Link href={`/ordenes/${x.purchase_order_id}?tab=compras`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2/60">
                        <span className="min-w-0 flex-1"><span className="block truncate font-mono text-xs font-medium">{bac.get(x.purchase_order_id)}</span><span className="block truncate text-[11px] text-fg-subtle">{name.get(x.purchase_order_id)}</span></span>
                        <span className={cn("text-sm font-semibold tabular-nums", Number(x.operating_margin_estimated) < 0 ? "text-danger" : "text-warn")}>{Number(x.operating_margin_estimated).toFixed(1)} %</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
        <p className="text-xs text-fg-subtle">Para cargar o corregir costos renglón por renglón, entrá a <Link href="/analitica/mes" className="text-brand hover:underline">Ganancia del mes</Link>. Período: {t.orders} órdenes · vendido sin IVA {formatMoney(t.sales_net)}.</p>
      </div>
    </>
  );
}

function ProfitTable({ title, sub, rows }: { title: string; sub: string; rows: { key: string; label: string; sub: string; profit: number | null; margin: number | null }[] }) {
  return (
    <Card className="min-w-0 overflow-hidden">
      <div className="border-b border-border px-4 py-3 sm:px-5">
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-xs text-fg-subtle">{sub}</p>
      </div>
      {!rows.length ? <p className="px-5 py-8 text-center text-sm text-fg-muted">Sin órdenes en el período.</p> : (
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.key} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
              <span className="min-w-0 flex-1"><span className="block truncate text-sm">{r.label}</span><span className="block truncate text-[11px] text-fg-subtle">{r.sub}</span></span>
              <span className="shrink-0 text-right">
                <span className={cn("block text-sm font-semibold tabular-nums", r.profit !== null && r.profit < 0 && "text-danger")}>{r.profit === null ? "sin costo" : formatMoney(r.profit)}</span>
                {r.margin !== null && <span className={cn("block text-[11px] tabular-nums", r.margin < 10 ? "text-warn" : "text-fg-subtle")}>margen {r.margin.toFixed(1)} %</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

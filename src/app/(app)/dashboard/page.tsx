import type { Metadata } from "next";
import Link from "next/link";
import { AlarmClock, ArrowRight, CircleDollarSign, FileCheck2, FileText, PackageCheck, Stamp, Truck, Upload } from "lucide-react";
import { computeAlerts } from "@/lib/alerts";
import { requireOrg, canWrite } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { StatusBadge } from "@/components/po/status-badge";
import { formatDate, formatMoney, todayISO } from "@/lib/format";
import { sum } from "@/lib/money";
import type { PoStatus } from "@/lib/po/schema";
import { BizBoard, type BizDay } from "@/components/stats/biz-board";
import { loadBizRange, rangeFromParams } from "@/lib/biz-range";
import { loadToday, TodayCard } from "./today";
import { Bento } from "@/components/dashboard/bento";
import { monthLabel } from "./month-stages";
import { loadBreakEven } from "@/lib/break-even";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Inicio" };

const longDate = () => new Date(Date.now() - 3 * 3600e3).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ desde?: string; hasta?: string }> }) {
  const sp = await searchParams;
  const s = await requireOrg();
  const org = s.org.org_id;
  const today = todayISO();
  const r = rangeFromParams(sp, today);

  const mStart = `${today.slice(0, 7)}-01`;
  const d14 = new Date(Date.parse(`${today}T00:00:00Z`) - 13 * 864e5).toISOString().slice(0, 10);
  const [month, last14, bacMiss, board, ocMonth] = await Promise.all([
    s.supabase.rpc("biz_daily", { p_org: org, p_from: mStart, p_to: today }),
    s.supabase.rpc("biz_daily", { p_org: org, p_from: d14, p_to: today }),
    s.supabase.from("oc_missing_docs").select("bac_number", { count: "exact", head: true }).eq("org_id", org).eq("in_bac", true),
    s.supabase.from("delivery_board").select("place").eq("org_id", org).eq("status", "pendiente").order("position").limit(200),
    // Órdenes de compra del mes (por fecha de la OC; sin anuladas ni borradores)
    s.supabase.from("purchase_orders").select("total_amount, net_amount, currency").eq("org_id", org).gte("issue_date", mStart).lte("issue_date", today).not("status", "in", "(anulada,borrador)").limit(2000),
  ]);
  const [biz, recent, openInv, alerts, be, count] = await Promise.all([
    loadBizRange(s.supabase, org, r),
    s.supabase.from("purchase_orders_overview").select("id, bac_number, display_number, customer_name, issue_date, status, currency, total_amount, net_amount")
      .eq("org_id", org).order("created_at", { ascending: false }).limit(6),
    s.supabase.from("invoice_balances").select("balance, collection_status, currency").eq("org_id", org).eq("status", "emitida").gt("balance", 0).then((x) => x.data ?? []),
    computeAlerts(s.supabase, org),
    loadBreakEven(s.supabase, org, today.slice(0, 7)),
    s.supabase.from("purchase_orders").select("id", { count: "exact", head: true }).eq("org_id", org),
  ]);
  const todayData = await loadToday(s.supabase, org, alerts, today.slice(0, 7));
  const receivable = Number(sum(openInv.filter((i) => i.currency === "ARS").map((i) => String(i.balance))));
  const overdue = Number(sum(openInv.filter((i) => i.currency === "ARS" && i.collection_status === "vencida").map((i) => String(i.balance))));
  const writable = canWrite(s.org.role);

  if (!count.count) return (
    <>
      <PageHeader title={`Hola${s.fullName ? `, ${s.fullName.split(" ")[0]}` : ""}`} />
      <Card>
        <EmptyState icon={<FileText />} title="Empecemos por la primera orden" description="Subí el documento contractual de BAC. Los números se arman solos a partir de tus órdenes reales."
          action={writable && <Button asChild><Link href="/ordenes/importar"><Upload /> Importar desde BAC</Link></Button>} />
      </Card>
    </>
  );

  const t = biz.total;
  type D = { d: string; awarded: number; orders: number; sales_net: number; sales_costed: number; est_profit: number; invoiced: number; collected: number };
  const mRows = (month.data ?? []) as D[], l14 = (last14.data ?? []) as D[];
  const msum = (k: keyof D) => mRows.reduce((a, x) => a + Number(x[k] ?? 0), 0);
  const places = [...new Set(((board.data ?? []) as { place: string }[]).map((b) => b.place.replace(/^(H\.|Hospital|Htal\.?)\s*(Gral\.\s*Agudos\s*)?(Dr\.\s*)?/i, "").trim()))];
  const bento = {
    tasks: todayData.tasks,
    goal: { sold: be.sold, needed: be.needed, pct: be.pct, fixed: be.fixed },
    ocMonth: (() => {
      const rows = (ocMonth.data ?? []) as { total_amount: string | null; net_amount: string | null; currency: string }[];
      const ars = rows.filter((o) => o.currency === "ARS");
      return { total: ars.reduce((a, o) => a + Number(o.total_amount ?? o.net_amount ?? 0), 0), count: rows.length, other: rows.length - ars.length };
    })(),
    margin: msum("sales_costed") > 0 ? (msum("est_profit") / msum("sales_costed")) * 100 : null,
    coverage: msum("sales_net") > 0 ? msum("sales_costed") / msum("sales_net") : 1,
    invoiced: msum("invoiced"), collected: msum("collected"), receivable, overdue,
    balance: todayData.money.balance, inWeek: todayData.money.inWeek,
    today: Number(l14.at(-1)?.awarded ?? 0), yesterday: Number(l14.at(-2)?.awarded ?? 0), todayN: Number(l14.at(-1)?.orders ?? 0),
    spark: l14.map((x) => Number(x.awarded)),
    bacPending: bacMiss.count ?? 0, toCarry: (board.data ?? []).length, carryPlaces: places,
    monthLabel: monthLabel(today.slice(0, 7)),
  };
  const funnel = [
    { label: "Adjudicado", icon: Stamp, v: t.awarded, href: "/ordenes", hint: `${t.orders} órdenes` },
    { label: "Entregado", icon: PackageCheck, v: t.delivered, href: "/entregas", hint: `${t.deliveries} entregas` },
    { label: "Facturado", icon: FileCheck2, v: t.invoiced, href: "/facturacion", hint: "facturas emitidas" },
    { label: "Cobrado", icon: CircleDollarSign, v: t.collected, href: "/cobranzas", hint: "cobros registrados" },
  ];
  const maxF = Math.max(1, ...funnel.map((f) => f.v));

  return (
    <>
      <PageHeader
        title={`Hola${s.fullName ? `, ${s.fullName.split(" ")[0]}` : ""}`}
        description={<span className="capitalize">{longDate()}</span>}
        actions={writable && (
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="secondary"><Link href="/recordatorios"><AlarmClock /> Recordatorio</Link></Button>
            <Button asChild variant="secondary"><Link href="/entregas/pendientes"><Truck /> Entregas</Link></Button>
            <Button asChild><Link href="/ordenes/importar"><Upload /> Importar OC</Link></Button>
          </div>
        )}
      />

      <div className="flex flex-col gap-6">
        {/* 1 · Tablero tipo bento: plata, meta del mes, lo urgente y accesos */}
        <Bento d={bento} />

        {/* 2 · Los números del período, como Stats de Mercado Libre */}
        <BizBoard title="Cómo viene el negocio" start={r.start} end={r.end} today={today} prevLabel={r.prevLabel} rows={biz.rows as BizDay[]} prevRows={biz.prevRows as BizDay[]}
          note={t.sales_net > 0 && t.sales_costed / t.sales_net < 0.9
            ? <span className="text-warn">Sólo el {Math.round((t.sales_costed / t.sales_net) * 100)}% de lo adjudicado tiene costo cargado: la ganancia real puede ser distinta. <Link href="/analitica/mes?ver=sin-costo" className="underline">Cargar costos</Link></span>
            : undefined}>
          {/* Del adjudicado a la plata */}
          <div className="border-t border-border px-4 py-4 sm:px-5">
            <p className="mb-3 text-sm font-semibold">Del adjudicado a la plata en el banco <span className="font-normal text-fg-subtle">· en el período elegido</span></p>
            <div className="space-y-2.5">
              {funnel.map((f) => (
                <Link key={f.label} href={f.href} className="group grid grid-cols-[110px_minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[130px_minmax(0,1fr)_170px]">
                  <span className="flex items-center gap-2 text-sm text-fg-muted group-hover:text-fg"><f.icon className="size-4" /> {f.label}</span>
                  <span className="h-3 overflow-hidden rounded-full bg-field"><span className="block h-full rounded-full bg-brand transition-all" style={{ width: `${Math.max(f.v > 0 ? 2 : 0, (f.v / maxF) * 100)}%` }} /></span>
                  <span className="text-right text-sm font-semibold tabular-nums">{formatMoney(f.v)}<span className="ml-1.5 hidden text-xs font-normal text-fg-subtle sm:inline">{f.hint}</span></span>
                </Link>
              ))}
            </div>
            <p className="mt-3 text-xs text-fg-subtle">Cada barra cuenta lo que pasó en estas fechas: lo entregado o cobrado puede ser de órdenes de meses anteriores.</p>
          </div>
        </BizBoard>

        {/* Todo lo pendiente, en lista */}
        <details className="group">
          <summary className="cursor-pointer list-none rounded-[20px] border border-white/[.08] bg-white/[.04] px-5 py-3 text-sm font-medium hover:bg-white/[.06]">
            Ver todo lo pendiente en lista ({todayData.tasks.length}) <span className="text-fg-subtle group-open:hidden">▾</span>
          </summary>
          <div className="mt-3"><TodayCard tasks={todayData.tasks} /></div>
        </details>

        {/* 3 · Quién compra y qué se vende */}
        <div className="grid gap-5 lg:grid-cols-2">
          <RankCard title="Organismos que más compraron" sub="Adjudicado en el período" rows={biz.topCustomers.map((c) => ({ key: c.id ?? c.name, label: c.name, value: c.amount, sub: `${c.orders} orden${c.orders === 1 ? "" : "es"}`, href: c.id ? `/ordenes?organismo=${c.id}` : "/ordenes" }))} />
          <RankCard title="Productos más vendidos" sub="Adjudicado en el período, por renglón" rows={biz.topProducts.map((p) => ({ key: p.name, label: p.name, value: p.amount, sub: `${p.qty.toLocaleString("es-AR")} unidades · ${p.orders} OC` }))} />
        </div>

        {/* 4 · Lo último */}
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-4 py-3 sm:px-5">
            <h2 className="text-base font-semibold">Últimas órdenes cargadas</h2>
            <Button asChild variant="ghost" size="sm"><Link href="/ordenes">Ver todas <ArrowRight /></Link></Button>
          </div>
          <ul className="divide-y divide-border">
            {(recent.data ?? []).map((o) => (
              <li key={o.id}>
                <Link href={`/ordenes/${o.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2/60 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-sm font-medium">{o.bac_number ?? o.display_number}</p>
                    <p className="truncate text-xs text-fg-subtle">{o.customer_name ?? "—"} · {formatDate(o.issue_date)}</p>
                  </div>
                  <StatusBadge status={o.status as PoStatus} />
                  <span className="hidden w-32 text-right text-sm tabular-nums sm:block">{formatMoney(o.total_amount ?? o.net_amount, o.currency)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

function RankCard({ title, sub, rows }: { title: string; sub: string; rows: { key: string; label: string; value: number; sub: string; href?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <Card className="overflow-hidden">
      <div className="border-b border-border px-4 py-3 sm:px-5">
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-xs text-fg-subtle">{sub}</p>
      </div>
      {!rows.length ? <p className="px-5 py-8 text-center text-sm text-fg-muted">Sin órdenes en el período.</p> : (
        <ol className="divide-y divide-border">
          {rows.map((r, i) => {
            const inner = (
              <>
                <span className="w-5 shrink-0 text-xs font-semibold text-fg-subtle tabular-nums">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="truncate text-sm">{r.label}</span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(r.value)}</span>
                  </span>
                  <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-field"><span className="block h-full rounded-full bg-brand" style={{ width: `${Math.max(3, (r.value / max) * 100)}%` }} /></span>
                  <span className="mt-0.5 block truncate text-[11px] text-fg-subtle">{r.sub}</span>
                </span>
              </>
            );
            return <li key={r.key}>{r.href ? <Link href={r.href} className={cn("flex gap-3 px-4 py-2.5 hover:bg-surface-2/60 sm:px-5")}>{inner}</Link> : <div className="flex gap-3 px-4 py-2.5 sm:px-5">{inner}</div>}</li>;
          })}
        </ol>
      )}
    </Card>
  );
}

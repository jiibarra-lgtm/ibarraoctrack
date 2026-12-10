import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, BadgePercent, Copy, ExternalLink, Eye, PackageX, Search, ShoppingCart, Store, Wallet } from "lucide-react";
import { Badge, Card, Input, PageHeader } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Stat } from "@/components/ui/stat";
import { mlPage, ITEM_COLS, ITEM_STATUS, LISTING_TYPE, PROMO_TYPE, type ItemRow } from "@/lib/ml/page";
import { conversion, daysOfStock, duplicates, netPerUnit } from "@/lib/ml/logic";
import { cn } from "@/lib/utils";
import { BulkBar, CostInput, ItemQuickEdit, MlSyncNowButton } from "../pro-ui";
import { HealthBadge, NotConnected, ago, int, pct } from "../pro-shared";

export const metadata: Metadata = { title: "Mercado Libre · Publicaciones" };
export const dynamic = "force-dynamic";

const FILTERS = [
  ["todas", "Todas"], ["activas", "Activas"], ["promo", "En promoción"], ["promo_disp", "Pueden sumarse a promos"], ["pausadas", "Pausadas"], ["problemas", "Con problemas"],
  ["quiebre", "Se quedan sin stock"], ["sin_stock", "Sin stock"], ["sin_costo", "Sin costo cargado"], ["sin_ventas", "Sin ventas en 30 días"], ["perdiendo", "Perdiendo catálogo"], ["duplicadas", "Parecidas entre sí"],
] as const;
const SORTS = [["ventas", "Más vendidas"], ["plata", "Más plata recibida (30 días)"], ["visitas", "Más visitas"], ["conversion", "Mejor conversión"], ["salud", "Peor calidad"], ["margen", "Menor ganancia"], ["stock", "Menos días de stock"]] as const;

const pesos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const $ = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? "—" : pesos.format(n));
const dmy = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", timeZone: "America/Argentina/Buenos_Aires" }) : null);

type Calc = ReturnType<typeof calc>;
/** Toda la plata de una publicación: lo que paga el comprador, lo que descuenta ML y lo que te deposita. */
function calc(i: ItemRow) {
  const sale = Number(i.sale_price ?? i.price ?? 0);
  const regular = i.regular_price ? Number(i.regular_price) : i.promo?.original ? Number(i.promo.original) : null;
  const discount = regular && regular > sale ? Math.round((1 - sale / regular) * 100) : null;
  const fee = i.fee_unit !== null ? Number(i.fee_unit) : sale * 0.14;
  const feeEstimated = i.fee_unit === null;
  const ship = i.logistic === "fulfillment" ? 0 : Number(i.ship_cost ?? 0);
  const deposit = sale - fee - ship;
  const n = sale ? netPerUnit({ price: sale, fee, ship, cost: i.cost_unit }) : null;
  const sold = i.sold_30d ?? 0;
  return { sale, regular, discount, fee, feeEstimated, ship, deposit, n, sold, total30: deposit * sold, conv: conversion(sold, i.visits_30d ?? 0), dos: daysOfStock(i.available ?? 0, sold), health: i.health === null ? null : i.health <= 1 ? i.health * 100 : i.health };
}

export default async function MlListings({ searchParams }: { searchParams: Promise<{ f?: string; q?: string; o?: string }> }) {
  const sp = await searchParams;
  const f = sp.f ?? "activas", q = (sp.q ?? "").trim().toLowerCase(), o = sp.o ?? "ventas";
  const { sb, org, ml, edit } = await mlPage();
  if (!ml) return (<><PageHeader title="Publicaciones" /><NotConnected /></>);
  const { data } = await sb.from("ml_items").select(ITEM_COLS).eq("org_id", org);
  const all = ((data ?? []) as unknown as ItemRow[]).filter((i) => i.status !== "closed");

  const dupIds = new Set(duplicates(all.map((i) => ({ id: i.item_id, title: i.title, status: i.status ?? "" }))).flatMap((d) => [d.a, d.b]));
  const rows = all.map((i) => ({ i, c: calc(i) }));
  const key = (r: (typeof rows)[number]): number => ({
    ventas: -r.c.sold, plata: -r.c.total30, visitas: -(r.i.visits_30d ?? 0), conversion: -(r.c.conv ?? -1), salud: r.c.health ?? 999, margen: r.c.n?.margin ?? 999, stock: r.c.dos ?? 99999,
  } as Record<string, number>)[o] ?? 0;
  const list = rows.filter((r) => passFor(f, r, dupIds)).filter((r) => !q || r.i.title.toLowerCase().includes(q) || r.i.item_id.toLowerCase().includes(q)).sort((a, b) => key(a) - key(b));
  const count = (k: string) => rows.filter((r) => passFor(k, r, dupIds)).length;
  const href = (p: Record<string, string>) => `/mercadolibre/publicaciones?${new URLSearchParams({ f, o, ...(q ? { q } : {}), ...p })}`;

  const active = rows.filter((r) => r.i.status === "active");
  const deposit30 = active.reduce((a, r) => a + r.c.total30, 0);
  const sold30 = active.reduce((a, r) => a + r.c.sold, 0);
  const inPromo = active.filter((r) => r.i.promo || r.c.discount);
  const lastSync = all.reduce<string | null>((a, x) => (!a || (x.metrics_at ?? "") > a ? x.metrics_at : a), null);

  return (
    <>
      <PageHeader title="Publicaciones" description={`Lo que paga el comprador, lo que te descuenta Mercado Libre y lo que te deposita, publicación por publicación.${lastSync ? ` Datos de ML ${ago(lastSync)}.` : ""}`}
        actions={<div className="flex gap-2"><MlSyncNowButton /><Button asChild size="sm"><Link href="/mercadolibre/publicar">Nueva publicación</Link></Button></div>} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={Wallet} label="Te depositó ML (30 días)" value={$(deposit30)} tone="accent" sub={`${int(sold30)} unidades vendidas · estimado con los precios de hoy`} />
        <Stat icon={Store} label="Publicaciones activas" value={String(active.length)} sub={`${count("pausadas")} pausadas`} href={href({ f: "activas" })} />
        <Stat icon={BadgePercent} label="En promoción" value={String(inPromo.length)} sub={count("promo_disp") ? `${count("promo_disp")} pueden sumarse a una promo` : "ninguna con promos disponibles"} href={href({ f: "promo" })} />
        <Stat icon={PackageX} label="Sin stock o por quedarse" value={String(count("sin_stock") + count("quiebre"))} tone={count("sin_stock") ? "danger" : count("quiebre") ? "warn" : undefined} sub={`${count("sin_stock")} sin stock · ${count("quiebre")} con menos de 10 días`} href={href({ f: "quiebre" })} />
      </div>

      <div className="mb-3 mt-5 flex flex-wrap gap-1.5">
        {FILTERS.map(([k, label]) => {
          const n = count(k);
          if (!n && k !== "todas" && k !== f) return null;
          return <Link key={k} href={href({ f: k })} className={cn("rounded-full px-3.5 py-1.5 text-[13px] font-semibold", f === k ? "bg-primary text-primary-fg" : "bg-field text-fg-muted hover:text-fg")}>{label} <span className="opacity-70">{n}</span></Link>;
        })}
      </div>

      <Card className="overflow-hidden">
        <form className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3 sm:px-5" action="/mercadolibre/publicaciones">
          <input type="hidden" name="f" value={f} />
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
            <Input name="q" defaultValue={sp.q ?? ""} placeholder="Buscar por título o MLA…" className="h-10 pl-9" />
          </div>
          <select name="o" defaultValue={o} className="h-10 rounded-lg border border-card-border bg-field px-3 text-sm">{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <Button size="sm" variant="secondary" type="submit">Ver</Button>
          <span className="ml-auto text-xs text-fg-subtle">{list.length} publicaciones</span>
        </form>
        {edit && <BulkBar formId="ml-items" />}
        <ul id="ml-items" className="divide-y divide-border">
          {list.map(({ i, c }) => <ItemCard key={i.item_id} i={i} c={c} edit={edit} />)}
          {list.length === 0 && <li className="px-5 py-12 text-center text-sm text-fg-muted">{all.length ? "No hay publicaciones con ese filtro." : "Todavía no se sincronizaron las publicaciones: tocá Actualizar ahora."}</li>}
        </ul>
        <div className="border-t border-border px-5 py-3 text-xs leading-relaxed text-fg-subtle">
          <b>Te deposita ML</b> = lo que paga el comprador − comisión de ML (incluye el costo fijo por unidad) − envío gratis que pagás vos (en Full no se descuenta acá).
          {" "}<b>Ganancia</b> = lo depositado sin IVA − tu costo sin IVA (no incluye Ingresos Brutos). Las comisiones y envíos los informa Mercado Libre; se actualizan cada 3 horas.
        </div>
      </Card>
    </>
  );
}

function ItemCard({ i, c, edit }: { i: ItemRow; c: Calc; edit: boolean }) {
  const st = ITEM_STATUS[i.status ?? ""] ?? { label: i.status ?? "—", tone: "neutral" as const };
  const full = i.logistic === "fulfillment";
  const promoName = i.promo ? (PROMO_TYPE[i.promo.type] ?? i.promo.name ?? "Promoción") : c.discount ? "Precio rebajado" : null;
  const lowStock = c.dos !== null && c.dos <= 10;
  return (
    <li className="grid gap-4 px-4 py-4 sm:px-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)] lg:gap-6">
      {/* Publicación */}
      <div className="flex min-w-0 gap-3">
        {edit && <input type="checkbox" name="sel" value={i.item_id} aria-label={`Elegir ${i.title}`} className="mt-1 size-4 shrink-0" />}
        <Link href={`/mercadolibre/publicaciones/${i.item_id}`} className="shrink-0">
          {i.thumbnail ? <img src={i.thumbnail} alt="" className="size-20 rounded-xl border border-border bg-white object-contain p-1" /> : <div className="size-20 rounded-xl bg-field" />}
        </Link>
        <div className="min-w-0">
          <Link href={`/mercadolibre/publicaciones/${i.item_id}`} className="line-clamp-2 text-[15px] font-semibold leading-snug hover:underline">{i.title}</Link>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Badge tone={st.tone}>{st.label}</Badge>
            <Badge tone="neutral">{LISTING_TYPE[i.listing_type ?? ""] ?? i.listing_type ?? "—"}</Badge>
            {full && <Badge tone="info">Full</Badge>}
            {i.catalog_listing && <Badge tone={i.competition === "winning" ? "accent" : "warn"}>{i.competition === "winning" ? "Ganando catálogo" : i.price_to_win ? `Catálogo: ganás a ${$(Number(i.price_to_win))}` : "Catálogo"}</Badge>}
            {(i.sub_status ?? []).map((s) => <Badge key={s} tone="danger">{s}</Badge>)}
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-xs text-fg-subtle">
            <span className="tabular">{i.item_id}</span>
            {i.permalink && <a href={i.permalink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-fg"><ExternalLink className="size-3.5" />Ver en ML</a>}
            <Link href={`/mercadolibre/publicar?copiar=${i.item_id}`} className="inline-flex items-center gap-1 hover:text-fg"><Copy className="size-3.5" />Duplicar</Link>
          </div>
          {(i.warnings?.length ?? 0) > 0 && <p className="mt-1.5 flex items-start gap-1 text-xs text-warn"><AlertTriangle className="mt-px size-3.5 shrink-0" />{i.warnings[0].title}{i.warnings.length > 1 ? ` y ${i.warnings.length - 1} más` : ""}</p>}
        </div>
      </div>

      {/* Plata */}
      <div className="rounded-xl bg-field/60 p-3">
        <div className="flex flex-wrap items-baseline gap-x-2">
          {c.regular && c.discount ? <span className="text-sm text-fg-subtle line-through tabular">{$(c.regular)}</span> : null}
          <span className="text-xl font-semibold tabular">{$(c.sale)}</span>
          {c.discount ? <span className="text-sm font-semibold text-accent">{c.discount}% OFF</span> : null}
        </div>
        {promoName && (
          <p className="mt-0.5 text-xs text-fg-muted">
            <BadgePercent className="mr-1 inline size-3.5 text-accent" />{promoName}
            {i.promo?.finish ? ` · hasta el ${dmy(i.promo.finish)}` : ""}
            {i.promo?.meli_pct ? ` · ML pone ${i.promo.meli_pct}% y vos ${i.promo.seller_pct ?? 0}%` : ""}
          </p>
        )}
        {!promoName && (i.promos_available ?? 0) > 0 && <p className="mt-0.5 text-xs text-brand">{i.promos_available} promoción{i.promos_available === 1 ? "" : "es"} disponible{i.promos_available === 1 ? "" : "s"} para sumarte</p>}
        <dl className="mt-2 space-y-0.5 text-[13px] tabular">
          <div className="flex justify-between text-fg-muted"><dt>Comisión ML{i.fee_pct ? ` (${String(i.fee_pct).replace(".", ",")}%${i.fee_fixed ? ` + ${$(Number(i.fee_fixed))} fijo` : ""})` : c.feeEstimated ? " (estimada 14%)" : ""}</dt><dd>− {$(c.fee)}</dd></div>
          {full ? <div className="flex justify-between text-fg-muted"><dt>Envío</dt><dd>lo cobra Full aparte</dd></div>
            : c.ship ? <div className="flex justify-between text-fg-muted"><dt>Envío gratis (lo pagás vos)</dt><dd>− {$(c.ship)}</dd></div>
            : <div className="flex justify-between text-fg-muted"><dt>Envío</dt><dd>lo paga el comprador</dd></div>}
          <div className="flex justify-between border-t border-border pt-1 text-[15px] font-semibold"><dt>Te deposita ML</dt><dd className={c.deposit < 0 ? "text-danger" : "text-accent"}>{$(c.deposit)}</dd></div>
          <div className="flex justify-between text-xs text-fg-muted"><dt>Se va en comisión y envío</dt><dd>{c.sale ? pct(((c.fee + c.ship) / c.sale) * 100, 1) : "—"}</dd></div>
        </dl>
      </div>

      {/* Ventas, stock y ganancia */}
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-4 gap-2 text-center">
          <Metric label="Stock" value={i.variations ? "var." : int(i.available)} tone={(i.available ?? 0) === 0 ? "danger" : lowStock ? "warn" : undefined}
            sub={c.dos === null ? (c.sold ? "" : "sin ventas") : c.dos > 90 ? "+3 meses" : `${c.dos} días`} />
          <Metric label="Vendidas 30d" value={int(c.sold)} icon={<ShoppingCart className="size-3" />} sub={c.sold ? `${$(c.total30)} cobrado` : ""} />
          <Metric label="Visitas 30d" value={int(i.visits_30d)} icon={<Eye className="size-3" />} sub={c.conv !== null ? `${pct(c.conv, 1)} compra` : ""} />
          <div><p className="text-[11px] text-fg-subtle">Calidad</p><div className="mt-1"><HealthBadge value={c.health} /></div></div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 text-[13px]">
          <span className="text-fg-muted">Ganancia por unidad</span>
          {c.n?.net !== null && c.n?.net !== undefined
            ? <span className={cn("font-semibold tabular", c.n.net < 0 ? "text-danger" : "")}>{$(c.n.net)} <span className="text-xs font-normal text-fg-muted">({pct(c.n.margin)})</span></span>
            : <span className="text-xs text-fg-subtle">cargá el costo para verla</span>}
        </div>
        {edit && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-fg-subtle">Precio de lista y stock</span><ItemQuickEdit id={i.item_id} price={i.price} stock={i.available} status={i.status} canEdit={edit} />
            <span className="text-fg-subtle">Costo</span><CostInput id={i.item_id} cost={i.cost_unit} canEdit={edit} />
          </div>
        )}
      </div>
    </li>
  );
}

function Metric({ label, value, sub, tone, icon }: { label: string; value: string; sub?: string; tone?: "danger" | "warn"; icon?: React.ReactNode }) {
  return (
    <div>
      <p className="flex items-center justify-center gap-1 text-[11px] text-fg-subtle">{icon}{label}</p>
      <p className={cn("mt-0.5 text-lg font-semibold tabular", tone === "danger" && "text-danger", tone === "warn" && "text-warn")}>{value}</p>
      {sub ? <p className="truncate text-[11px] text-fg-muted tabular">{sub}</p> : null}
    </div>
  );
}

function passFor(k: string, r: { i: ItemRow; c: Calc }, dupIds: Set<string>) {
  const { i, c } = r;
  switch (k) {
    case "activas": return i.status === "active";
    case "promo": return !!i.promo || !!c.discount;
    case "promo_disp": return !i.promo && (i.promos_available ?? 0) > 0;
    case "pausadas": return i.status === "paused";
    case "problemas": return (c.health !== null && c.health < 70) || (i.sub_status?.length ?? 0) > 0 || i.status === "under_review";
    case "quiebre": return c.dos !== null && c.dos <= 10 && i.status === "active" && (i.available ?? 0) > 0;
    case "sin_stock": return (i.available ?? 0) === 0;
    case "sin_costo": return i.cost_unit === null;
    case "sin_ventas": return c.sold === 0 && i.status === "active";
    case "perdiendo": return i.catalog_listing && i.competition !== "winning";
    case "duplicadas": return dupIds.has(i.item_id);
    default: return true;
  }
}

import type { Metadata } from "next";
import Link from "next/link";
import { FileText, Folder, MapPin, Receipt, Search, Truck } from "lucide-react";
import { requireOrg } from "@/lib/session";
import { PageHeader } from "@/components/ui/primitives";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { addressKey, fold, loadFolders, type Folder as F } from "@/lib/places-folder";
import { PlacesMap, type MapPoint, type Urgency } from "./places-map";

export const metadata: Metadata = { title: "Lugares" };

const todayAr = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const PERIODS = [["12m", "Últimos 12 meses"], ["anio", "Este año"], ["todo", "Todo"]] as const;

export default async function PlacesPage({ searchParams }: { searchParams: Promise<{ q?: string; ver?: string; p?: string }> }) {
  const sp = await searchParams;
  const q = sp.q ?? "";
  const ver = sp.ver === "ranking" || sp.ver === "mapa" ? sp.ver : "carpetas";
  const s = await requireOrg();
  const all = await loadFolders(s.supabase, s.org.org_id);
  const tabs = [["carpetas", "Carpetas"], ["ranking", "Ranking"], ["mapa", "Mapa de entregas"]] as const;

  return (
    <>
      <PageHeader title="Lugares" description="Una carpeta por hospital u organismo con todo junto: órdenes, entregas, remitos y facturas." />
      <div className="mb-4 flex gap-1 overflow-x-auto rounded-xl bg-field p-1">
        {tabs.map(([k, l]) => (
          <Link key={k} href={k === "carpetas" ? "/lugares" : `/lugares?ver=${k}`} className={cn("flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-center text-sm font-medium", ver === k ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg")}>{l}</Link>
        ))}
      </div>
      {ver === "carpetas" && <Folders all={all} q={q} />}
      {ver === "ranking" && <Ranking all={all} period={PERIODS.some(([k]) => k === sp.p) ? sp.p! : "12m"} />}
      {ver === "mapa" && <MapView all={all} org={s.org.org_id} sb={s.supabase} />}
    </>
  );
}

function Folders({ all, q }: { all: F[]; q: string }) {
  const t = fold(q.trim());
  const folders = !t ? all : all.filter((f) => fold([f.name, f.address, ...f.codes, ...f.orders.map((o) => o.number), ...f.deliveries.map((d) => d.place)].join(" ")).includes(t));
  return (
    <>
      <form className="relative mb-5">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
        <input name="q" defaultValue={q} placeholder="Buscar hospital, dirección, código u OC… (ej. Muñiz)" className="h-11 w-full rounded-xl border border-card-border bg-field pl-9 pr-3 text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
      </form>
      {!folders.length && <p className="rounded-2xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-fg-muted">No hay lugares que coincidan.</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {folders.map((f) => {
          const pend = f.deliveries.filter((d) => d.status === "pendiente").length;
          return (
            <Link key={f.slug} href={`/lugares/${f.slug}`} className="group flex flex-col rounded-2xl border border-card-border bg-surface p-4 transition-colors hover:bg-surface-2/60">
              <div className="flex items-start gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#e2a93b]/15 text-[#e2a93b]"><Folder className="size-6" /></span>
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 font-semibold leading-snug">{f.name}</p>
                  <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-fg-subtle">{f.address ? <><MapPin className="size-3 shrink-0" /> {f.address}</> : "Sin dirección"}{f.codes.length ? ` · ${f.codes.join(", ")}` : ""}</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-muted">
                <span className="inline-flex items-center gap-1"><FileText className="size-3.5" /> {f.orders.length} OC</span>
                <span className="inline-flex items-center gap-1"><Receipt className="size-3.5" /> {f.remitos.length} remitos</span>
                <span className="inline-flex items-center gap-1"><Truck className="size-3.5" /> {f.deliveries.length} entregas</span>
                {pend > 0 && <span className="rounded-full bg-warn-soft px-2 font-medium text-warn">{pend} para llevar</span>}
              </div>
              <div className="mt-auto flex items-baseline justify-between pt-3 text-xs">
                <span className="text-fg-subtle">{f.lastActivity ? `Último movimiento ${formatDate(f.lastActivity)}` : ""}</span>
                {f.awarded > 0 && <span className="font-semibold tabular-nums text-fg">{formatMoney(f.awarded)}</span>}
              </div>
            </Link>
          );
        })}
      </div>
    </>
  );
}

/** Quién te compra más: monto adjudicado en el período, cantidad de órdenes y de remitos. */
function Ranking({ all, period }: { all: F[]; period: string }) {
  const today = todayAr();
  const from = period === "todo" ? "" : period === "anio" ? `${today.slice(0, 4)}-01-01` : `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const rows = all.map((f) => {
    const os = f.orders.filter((o) => (o.issue_date ?? "") >= from && o.currency === "ARS");
    return { f, total: os.reduce((a, o) => a + o.total, 0), n: os.length, remitos: f.remitos.filter((r) => r.issued_at.slice(0, 10) >= from).length, last: os[0]?.issue_date ?? null };
  }).filter((r) => r.total > 0 || r.remitos > 0).sort((a, b) => b.total - a.total || b.remitos - a.remitos);
  const sum = rows.reduce((a, r) => a + r.total, 0);
  const max = rows[0]?.total || 1;
  const top3 = rows.slice(0, 3).reduce((a, r) => a + r.total, 0);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {PERIODS.map(([k, l]) => (
          <Link key={k} href={`/lugares?ver=ranking&p=${k}`} className={cn("rounded-full px-3 py-1 text-xs font-medium", period === k ? "bg-primary text-primary-fg" : "bg-field text-fg-muted hover:text-fg")}>{l}</Link>
        ))}
        {sum > 0 && <span className="ml-auto text-xs text-fg-subtle">Total adjudicado {formatMoney(sum)} · los 3 primeros son el {Math.round((top3 / sum) * 100)}%</span>}
      </div>
      <ol className="overflow-hidden rounded-2xl border border-card-border bg-surface">
        {!rows.length && <li className="px-5 py-10 text-center text-sm text-fg-muted">Sin órdenes en este período.</li>}
        {rows.map((r, i) => (
          <li key={r.f.slug} className="border-b border-border last:border-0">
            <Link href={`/lugares/${r.f.slug}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2/60 sm:px-5">
              <span className={cn("grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold tabular-nums", i < 3 ? "bg-[#e2a93b]/20 text-[#c98a16]" : "bg-field text-fg-muted")}>{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-sm font-medium">{r.f.name}</span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(r.total)}</span>
                </span>
                <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-field"><span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (r.total / max) * 100)}%` }} /></span>
                <span className="mt-1 flex justify-between text-[11px] text-fg-subtle">
                  <span>{r.n} OC · {r.remitos} remitos{r.last ? ` · última OC ${formatDate(r.last)}` : ""}</span>
                  {sum > 0 && <span className="tabular-nums">{((r.total / sum) * 100).toFixed(1)}%</span>}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </>
  );
}

async function MapView({ all, org, sb }: { all: F[]; org: string; sb: Awaited<ReturnType<typeof requireOrg>>["supabase"] }) {
  const today = todayAr();
  const yearFrom = `${today.slice(0, 4)}-01-01`;
  const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const in1 = addDays(today, 1), in7 = addDays(today, 7);
  const pts = all.map((f) => {
    const pend = f.deliveries.filter((d) => d.status === "pendiente");
    const address = f.address ?? pend.find((d) => d.address)?.address ?? f.deliveries.find((d) => d.address)?.address ?? null;
    // Fecha límite más próxima de las OC de este lugar que todavía tienen algo por entregar
    const open = f.orders.filter((o) => o.delivered_pct < 100 && o.due_date);
    const pendOcs = new Set(pend.map((d) => (d.oc ?? "").toUpperCase()).filter(Boolean));
    const rel = open.filter((o) => !pendOcs.size || pendOcs.has(o.number.toUpperCase()));
    const due = (rel.length ? rel : open).map((o) => o.due_date!).sort()[0] ?? null;
    const urgency: Urgency = !due ? "sinfecha" : due < today ? "atrasada" : due <= in1 ? "hoy" : due <= in7 ? "semana" : "despues";
    const daysLate = due && due < today ? Math.round((Date.parse(today) - Date.parse(due)) / 864e5) : 0;
    const year = f.orders.filter((o) => (o.issue_date ?? "") >= yearFrom && o.currency === "ARS");
    return { f, pend, address, due, urgency, daysLate, sales: year.reduce((a, o) => a + o.total, 0), salesOrders: year.length };
  }).filter((x) => x.pend.length > 0 || x.sales > 0);
  const withAddr = pts.filter((x) => x.address);
  const keys = [...new Set(withAddr.map((x) => addressKey(x.address!)))];
  const geo: { address_key: string; lat: number | null; lng: number | null }[] = [];
  for (let i = 0; i < keys.length; i += 200) {
    const { data } = await sb.from("place_geo").select("address_key, lat, lng").eq("org_id", org).in("address_key", keys.slice(i, i + 200));
    geo.push(...((data ?? []) as typeof geo));
  }
  const g = new Map(geo.filter((x) => x.lat !== null).map((x) => [x.address_key, x]));
  const tried = new Set(geo.map((x) => x.address_key));
  const points: MapPoint[] = withAddr
    .map(({ f, pend, address, due, urgency, daysLate, sales, salesOrders }) => {
      const key = addressKey(address!);
      const c = g.get(key);
      return {
        key, address: address!, name: f.name, href: `/lugares/${f.slug}`, due, urgency, daysLate, sales, salesOrders,
        stops: pend.map((d) => ({ id: d.id, oc: d.oc, lines: d.items ?? [], note: d.note })),
        ...(c ? { lat: c.lat as number, lng: c.lng as number } : {}),
      };
    })
    // direcciones que ya se probaron y no se encontraron: no volver a buscarlas cada vez
    .filter((p) => p.lat !== undefined || !tried.has(p.key) || p.stops.length > 0);
  const noAddr = pts.filter((x) => !x.address && x.pend.length > 0);
  return (
    <>
      <PlacesMap points={points} />
      {noAddr.length > 0 && (
        <p className="mt-3 text-xs text-warn">Sin dirección (no aparecen en el mapa): {noAddr.map((x, i) => <span key={x.f.slug}>{i ? ", " : ""}<Link href={`/lugares/${x.f.slug}`} className="underline">{x.f.name}</Link></span>)}</p>
      )}
    </>
  );
}

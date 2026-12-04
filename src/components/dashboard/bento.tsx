import Link from "next/link";
import { Bell, CircleDollarSign, FileText, PackageCheck, Truck, Upload, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Task } from "@/app/(app)/dashboard/today";
import { TaskPlayer } from "./task-player";

/**
 * Inicio estilo "bento": tarjetas de vidrio grandes con medidores, accesos grandes y lo más urgente como "reproductor".
 */
const tile = "relative overflow-hidden rounded-[26px] border border-white/[.08] bg-white/[.045] p-4 shadow-[0_20px_50px_-30px_rgba(0,0,0,.9)] backdrop-blur-xl sm:p-5";
const compact = (v: number) => new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", notation: Math.abs(v) >= 1e6 ? "compact" : "standard", maximumFractionDigits: Math.abs(v) >= 1e6 ? 1 : 0 }).format(v);

export type BentoData = {
  tasks: Task[];
  goal: { sold: number; needed: number | null; pct: number | null; fixed: number };
  ocMonth: { total: number; count: number; other: number };
  margin: number | null; coverage: number;
  invoiced: number; collected: number; receivable: number; overdue: number; balance: number | null; inWeek: number;
  today: number; yesterday: number; todayN: number; spark: number[];
  bacPending: number; toCarry: number; carryPlaces: string[];
  monthLabel: string;
};

export function Bento({ d }: { d: BentoData }) {
  const goalPct = d.goal.pct !== null ? Math.round(d.goal.pct * 100) : null;
  const collectedPct = d.invoiced > 0 ? Math.round((d.collected / d.invoiced) * 100) : null;
  return (
    <div className="relative">
      {/* fondo cálido difuso, como el diseño de referencia */}
      <div aria-hidden className="pointer-events-none absolute -inset-x-6 -top-10 bottom-0 -z-10 bg-[radial-gradient(60%_50%_at_20%_10%,rgba(14,159,194,.18),transparent),radial-gradient(50%_45%_at_90%_30%,rgba(217,119,6,.14),transparent),radial-gradient(60%_50%_at_50%_100%,rgba(22,163,74,.10),transparent)] blur-2xl" />

      {/* Píldoras de plata */}
      <div className="mb-3 grid grid-cols-1 gap-3 sm:mb-4 sm:grid-cols-3">
        <Pill href="/banco" icon={Wallet} label="Saldo en el banco" value={d.balance !== null ? compact(d.balance) : "—"} sub={d.inWeek ? `+${compact(d.inWeek)} entrarían en 7 días` : "último aviso del banco"} tone="brand" />
        <Pill href="/cobranzas" icon={CircleDollarSign} label="Por cobrar" value={compact(d.receivable)} sub={d.overdue ? `${compact(d.overdue)} vencido` : "nada vencido"} tone={d.overdue ? "warn" : "accent"} />
        <Pill href="/cobranzas" icon={PackageCheck} label="Cobrado del facturado" value={collectedPct !== null ? `${collectedPct} %` : "—"} sub={`${compact(d.collected)} de ${compact(d.invoiced)} · ${d.monthLabel}`} tone="accent" />
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {/* Meta del mes (punto de equilibrio) + accesos grandes */}
        <div className={cn(tile, "col-span-2 lg:row-span-2")}>
          <div className="flex items-start justify-between">
            <div>
              <p className="text-base font-semibold">Órdenes de compra del mes</p>
              <p className="text-xs text-white/50">{d.monthLabel} · {d.ocMonth.count} {d.ocMonth.count === 1 ? "orden" : "órdenes"}{d.ocMonth.other ? ` (${d.ocMonth.other} en otra moneda, no sumadas)` : ""}</p>
            </div>
            <span className="rounded-full bg-white/[.08] px-2.5 py-1 text-[11px] text-white/70">margen {d.margin !== null ? `${d.margin.toFixed(0)} %` : "—"}</span>
          </div>
          <Gauge pct={goalPct} label="TOTAL EN ÓRDENES DE COMPRA" value={compact(d.ocMonth.total)}
            sub={d.goal.needed ? `Meta para cubrir los fijos: ${compact(d.goal.needed)} (vas ${goalPct ?? 0} %)` : "La aguja marca la meta cuando cargues gastos fijos y costos"}
            chip={goalPct === null ? null : goalPct >= 100 ? "Fijos cubiertos: lo que sigue es ganancia" : `Faltan ${compact(Math.max(0, (d.goal.needed ?? 0) - d.goal.sold))} para cubrir los fijos`} />
          <div className="mt-4 grid grid-cols-3 gap-3">
            <Big href="/ordenes/importar" icon={Upload} label="Importar OC" primary />
            <Big href="/remitos" icon={FileText} label="Remito" />
            <Big href="/entregas/pendientes" icon={Truck} label="Para llevar" />
          </div>
        </div>

        {/* Lo más urgente, como reproductor */}
        <div className={cn(tile, "col-span-2 p-0 sm:p-0")}>
          <TaskPlayer tasks={d.tasks.map((t) => ({ id: t.id, level: t.level, title: t.title, detail: t.detail, href: t.href, cta: t.cta, amount: t.amount ? compact(t.amount) : undefined, count: t.count }))} />
        </div>

        {/* Cobranza (verde) */}
        <Link href="/cobranzas" className={cn(tile, "group border-transparent bg-gradient-to-br from-[#2e9e5b] to-[#1f7a45] text-white")}>
          <p className="text-base font-semibold">Cobranza</p>
          <p className="text-xs text-white/75">del mes</p>
          <div className="my-3 grid place-items-center">
            <span className="grid size-16 place-items-center rounded-2xl bg-white/90 text-[#1f7a45] shadow-lg transition-transform group-hover:-translate-y-1"><CircleDollarSign className="size-8" /></span>
          </div>
          <p className="text-sm font-semibold">{collectedPct !== null ? `${collectedPct} % cobrado` : "Sin facturas este mes"}</p>
          <p className="text-[11px] text-white/75">{compact(d.receivable)} por cobrar</p>
        </Link>

        {/* Margen (dial) */}
        <Link href="/analitica" className={cn(tile, "group")}>
          <p className="text-base font-semibold">Margen</p>
          <p className="text-xs text-white/50">de lo adjudicado</p>
          <div className="my-2 grid place-items-center"><Dial pct={d.margin ?? 0} /></div>
          <p className="text-2xl font-semibold tabular-nums">{d.margin !== null ? `${d.margin.toFixed(1)} %` : "—"}</p>
          <p className={cn("text-[11px]", d.coverage < 0.9 ? "text-[#f5c46b]" : "text-white/50")}>{d.coverage < 0.9 ? `sólo ${Math.round(d.coverage * 100)} % con costo` : "con todos los costos"}</p>
        </Link>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:mt-4 sm:gap-4 lg:grid-cols-4">
        {/* Adjudicado hoy vs ayer */}
        <Link href="/ordenes" className={cn(tile, "col-span-2 flex items-center gap-4")}>
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#ffd36b] to-[#e2a93b] text-black shadow-md"><FileText className="size-6" /></span>
          <div className="min-w-0 flex-1">
            <p className="flex items-baseline gap-2"><span className="text-2xl font-semibold tabular-nums tracking-tight">{compact(d.today)}</span><span className="text-sm text-white/50">/ {compact(d.yesterday)}</span></p>
            <p className="text-[11px] text-white/50">Adjudicado hoy ({d.todayN} OC) · ayer</p>
          </div>
          <Spark values={d.spark} />
        </Link>

        {/* Avisos del BAC (toggle) */}
        <Link href="/bac" className={cn(tile, d.bacPending ? "border-transparent bg-[#3b5bfd] text-white" : "")}>
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">{d.bacPending ? "Faltan" : "Al día"}</span>
            <span className={cn("relative h-6 w-10 rounded-full", d.bacPending ? "bg-white/30" : "bg-white/15")}><span className={cn("absolute top-1 size-4 rounded-full bg-white transition-all", d.bacPending ? "right-1" : "left-1")} /></span>
          </div>
          <span className={cn("mt-3 grid size-10 place-items-center rounded-xl", d.bacPending ? "bg-white/20" : "bg-white/[.08]")}><Bell className="size-5" /></span>
          <p className="mt-3 text-2xl font-semibold tabular-nums">{d.bacPending}</p>
          <p className={cn("text-[11px]", d.bacPending ? "text-white/80" : "text-white/50")}>OC del BAC sin cargar</p>
        </Link>

        {/* Para llevar (en vivo) */}
        <Link href="/entregas/pendientes" className={cn(tile, "bg-[#0d1424]/80")}>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#3d1f22] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#ff8a8a]"><span className="size-1.5 animate-pulse rounded-full bg-[#ff5b5b]" /> Hoy</span>
          <div aria-hidden className="relative my-2 h-14">
            {d.carryPlaces.slice(0, 7).map((_, i) => (
              <span key={i} className="absolute size-2 rounded-full bg-[#5fe3a1] shadow-[0_0_12px_#5fe3a1]" style={{ left: `${(i * 37 + 11) % 90}%`, top: `${(i * 53 + 17) % 80}%`, opacity: 0.5 + ((i * 13) % 5) / 10 }} />
            ))}
          </div>
          <p className="text-2xl font-semibold tabular-nums">{d.toCarry}</p>
          <p className="truncate text-[11px] text-white/50">para llevar{d.carryPlaces.length ? ` · ${d.carryPlaces.slice(0, 2).join(", ")}${d.carryPlaces.length > 2 ? "…" : ""}` : ""}</p>
        </Link>
      </div>
    </div>
  );
}

function Pill({ href, icon: I, label, value, sub, tone }: { href: string; icon: React.ElementType; label: string; value: string; sub: string; tone: "brand" | "warn" | "accent" }) {
  return (
    <Link href={href} className={cn(tile, "flex items-center gap-3 rounded-[20px] py-3 sm:py-3.5")}>
      <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", tone === "warn" ? "bg-[#3d2a12] text-[#f5c46b]" : tone === "accent" ? "bg-[#1f3d2e] text-[#5fe3a1]" : "bg-[#0e3a47] text-[#5fd3ef]")}><I className="size-5" /></span>
      <span className="min-w-0">
        <span className="block text-[11px] text-white/50">{label}</span>
        <span className="block text-xl font-semibold tabular-nums tracking-tight">{value}</span>
        <span className="block truncate text-[11px] text-white/45">{sub}</span>
      </span>
    </Link>
  );
}

function Big({ href, icon: I, label, primary }: { href: string; icon: React.ElementType; label: string; primary?: boolean }) {
  return (
    <Link href={href} className={cn("grid aspect-[4/3] place-items-center content-center gap-1.5 rounded-[20px] text-xs font-medium transition-transform hover:-translate-y-0.5",
      primary ? "bg-[#3b5bfd] text-white shadow-[0_12px_30px_-12px_#3b5bfd]" : "border border-white/[.08] bg-white/[.06] text-white/80")}>
      <I className="size-5" />{label}
    </Link>
  );
}

/** Medidor semicircular con degradé (como "Quota attainment"). */
function Gauge({ pct, label, sub, chip, value }: { pct: number | null; label: string; sub: string; chip: string | null; value?: string }) {
  const p = Math.max(0, Math.min(100, pct ?? 0));
  const r = 80, c = Math.PI * r, a = Math.PI * (1 - p / 100);
  const x = 100 + r * Math.cos(a), y = 100 - r * Math.sin(a);
  return (
    <div className="relative mx-auto mt-2 w-full max-w-[300px]">
      <svg viewBox="0 0 200 112" className="w-full">
        <defs>
          <linearGradient id="g-goal" x1="0" x2="1">
            <stop offset="0%" stopColor="#3b82f6" /><stop offset="50%" stopColor="#5fe3a1" /><stop offset="100%" stopColor="#f5c46b" />
          </linearGradient>
        </defs>
        <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="rgba(255,255,255,.1)" strokeWidth="10" strokeLinecap="round" />
        <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="url(#g-goal)" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(c * p) / 100} ${c}`} />
        {pct !== null && <circle cx={x} cy={y} r="7" fill="#0b1220" stroke="#fff" strokeWidth="3" />}
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center">
        <p className="text-[10px] font-semibold tracking-[.2em] text-white/50">{label}</p>
        <p className="text-4xl font-semibold tabular-nums tracking-tight">{value ?? (pct !== null ? <>{pct}<span className="text-xl">%</span></> : "—")}</p>
        <p className="text-[11px] text-white/50">{sub}</p>
        {chip && <span className="mt-1 inline-block rounded-full bg-[#1f3d2e] px-2.5 py-0.5 text-[10px] font-medium text-[#5fe3a1]">{chip}</span>}
      </div>
    </div>
  );
}

/** Dial chico (como "Lead scoring"). */
function Dial({ pct }: { pct: number }) {
  const p = Math.max(0, Math.min(40, pct)) / 40; // 40 % de margen = aguja al tope
  const ang = Math.PI * (1 - p);
  return (
    <span className="grid size-16 place-items-center rounded-full bg-white/[.08] shadow-inner">
      <svg viewBox="0 0 40 40" className="size-10">
        <path d="M6 26 A14 14 0 0 1 34 26" fill="none" stroke="rgba(255,255,255,.25)" strokeWidth="3" strokeLinecap="round" />
        <path d="M6 26 A14 14 0 0 1 34 26" fill="none" stroke={pct < 10 ? "#f5c46b" : "#7c8cff"} strokeWidth="3" strokeLinecap="round" strokeDasharray={`${44 * p} 44`} />
        <line x1="20" y1="26" x2={20 + 11 * Math.cos(ang)} y2={26 - 11 * Math.sin(ang)} stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function Spark({ values }: { values: number[] }) {
  const max = Math.max(1, ...values), w = 90, h = 32;
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * w},${h - 3 - (v / max) * (h - 6)}`).join(" ");
  return <svg viewBox={`0 0 ${w} ${h}`} className="h-8 w-24 shrink-0 text-white/60"><polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

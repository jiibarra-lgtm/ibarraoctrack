"use client";
import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Area, AreaChart, ResponsiveContainer, Tooltip, YAxis } from "recharts";
import { CalendarDays, Check, Info, LineChart, SlidersHorizontal, Table2, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Tablero tipo "Stats" (como el de Mercado Libre): período elegible, tarjetas con el total, la variación contra el
 * período anterior de la misma cantidad de días y un gráfico chico día por día. Vista de tabla opcional.
 * Las métricas se definen en un componente cliente (son funciones) y se le pasan acá.
 */
export type Kind = "money" | "int" | "pct";
export type Row = { date: string } & Record<string, number | string>;
export type Metric<R extends Row> = {
  key: string; label: string; info: string; kind: Kind; lowerIsBetter?: boolean; tone?: string;
  f: (r: R) => number | null; href?: string;
};

export const fmtDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-AR", { day: "numeric", month: "short", timeZone: "UTC" }).replace(".", "");
const fmtRange = (a: string, b: string) => {
  const y = (d: string) => d.slice(0, 4);
  return a === b ? `${fmtDay(a)} ${y(a)}` : `${fmtDay(a)}${y(a) !== y(b) ? ` ${y(a)}` : ""} – ${fmtDay(b)} ${y(b)}`;
};

export function fmtValue(v: number | null, kind: Kind, compact = false) {
  if (v === null || !Number.isFinite(v)) return "—";
  if (kind === "money") return new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0, notation: compact && Math.abs(v) >= 1e6 ? "compact" : "standard" }).format(v);
  if (kind === "pct") return `${v.toLocaleString("es-AR", { maximumFractionDigits: 1 })} %`;
  return Math.round(v).toLocaleString("es-AR");
}

/** Suma las columnas numéricas de varias filas (el total del período). */
export function sumRows<R extends Row>(rows: R[]): R {
  const out: Record<string, number | string> = { date: "" };
  for (const r of rows) for (const [k, v] of Object.entries(r)) if (k !== "date" && typeof v === "number") out[k] = ((out[k] as number) ?? 0) + v;
  return out as R;
}

/** Agrupa por semana o por mes cuando el período es largo, para que el gráfico se lea. */
function bucket<R extends Row>(rows: R[]): R[] {
  if (rows.length <= 45) return rows;
  const byMonth = rows.length > 120;
  const groups = new Map<string, R[]>();
  for (const r of rows) {
    const d = new Date(`${r.date}T12:00:00Z`);
    const k = byMonth ? `${r.date.slice(0, 7)}-01` : new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups].map(([k, rs]) => ({ ...sumRows(rs), date: k }));
}

const listeners = new Set<() => void>();
function usePrefs(storeKey: string, all: string[], defaults: string[]): [string[], (v: string[]) => void] {
  const read = React.useCallback(() => { try { return localStorage.getItem(storeKey); } catch { return null; } }, [storeKey]);
  const raw = React.useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, read, () => null);
  const list = React.useMemo(() => {
    try { const v = raw ? (JSON.parse(raw) as string[]).filter((k) => all.includes(k)) : null; return v?.length ? v : defaults; } catch { return defaults; }
  }, [raw, all, defaults]);
  const write = React.useCallback((v: string[]) => { try { localStorage.setItem(storeKey, JSON.stringify(v)); } catch { /* sin almacenamiento */ } listeners.forEach((l) => l()); }, [storeKey]);
  return [list, write];
}

export function StatsBoard<R extends Row>({ title, start, end, today, prevLabel, rows, prevRows, metrics, defaults, storeKey, note, children }: {
  title: string; start: string; end: string; today: string; prevLabel: string; rows: R[]; prevRows: R[];
  metrics: Metric<R>[]; defaults: string[]; storeKey: string; note?: React.ReactNode; children?: React.ReactNode;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [pending, startT] = React.useTransition();
  const [view, setView] = React.useState<"chart" | "table">("chart");
  const [panel, setPanel] = React.useState<null | "date" | "cfg">(null);
  const allKeys = React.useMemo(() => metrics.map((m) => m.key), [metrics]);
  const [cards, setCards] = usePrefs(storeKey, allKeys, defaults);

  const go = (a: string, b: string) => {
    const s = new URLSearchParams(params.toString());
    s.set("desde", a); s.set("hasta", b);
    setPanel(null);
    startT(() => router.push(`${path}?${s}`, { scroll: false }));
  };

  const total = React.useMemo(() => sumRows(rows), [rows]);
  const prevTotal = React.useMemo(() => sumRows(prevRows), [prevRows]);
  const chartRows = React.useMemo(() => bucket(rows), [rows]);
  const shown = cards.map((k) => metrics.find((m) => m.key === k)).filter((m): m is Metric<R> => !!m);

  return (
    <section className="overflow-hidden rounded-2xl border border-card-border bg-surface shadow-sm">
      <div className="relative flex flex-wrap items-center gap-2 border-b border-border px-4 py-3 sm:px-5">
        <h2 className="mr-auto text-base font-semibold tracking-tight">{title}</h2>
        <button type="button" onClick={() => setPanel(panel === "date" ? null : "date")} className="flex h-9 items-center gap-2 rounded-lg border border-card-border bg-field px-3 text-sm hover:bg-surface-2">
          <CalendarDays className="size-4 text-fg-muted" /> {fmtRange(start, end)}
        </button>
        <div className="flex rounded-lg border border-card-border bg-field p-0.5">
          {([["chart", LineChart, "Tarjetas"], ["table", Table2, "Tabla"]] as const).map(([k, Icon, l]) => (
            <button key={k} type="button" aria-label={l} title={l} onClick={() => setView(k)} className={cn("grid size-8 place-items-center rounded-md", view === k ? "bg-primary text-primary-fg" : "text-fg-muted hover:text-fg")}><Icon className="size-4" /></button>
          ))}
        </div>
        <button type="button" aria-label="Elegir qué ver" title="Elegir qué ver" onClick={() => setPanel(panel === "cfg" ? null : "cfg")} className={cn("grid size-9 place-items-center rounded-lg border border-card-border bg-field hover:bg-surface-2", panel === "cfg" && "bg-surface-2")}>
          <SlidersHorizontal className="size-4" />
        </button>

        {panel === "date" && <DatePanel start={start} end={end} today={today} onPick={go} onClose={() => setPanel(null)} />}
        {panel === "cfg" && (
          <Pop onClose={() => setPanel(null)} className="max-h-[60vh] w-72 overflow-y-auto">
            <p className="px-3 pb-2 pt-1 text-xs text-fg-subtle">Elegí qué tarjetas ver. Se guarda en este navegador.</p>
            {metrics.map((m) => {
              const on = cards.includes(m.key);
              return (
                <button key={m.key} type="button" onClick={() => setCards(on ? cards.filter((k) => k !== m.key) : [...cards, m.key])} className="flex w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-sm hover:bg-surface-2">
                  <span className={cn("grid size-4 place-items-center rounded border", on ? "border-primary bg-primary text-primary-fg" : "border-border-strong")}>{on && <Check className="size-3" />}</span>
                  <span className="flex-1">{m.label}</span>
                </button>
              );
            })}
            <button type="button" onClick={() => setCards(defaults)} className="mt-1 w-full rounded-md px-3 py-2 text-left text-xs text-fg-muted hover:bg-surface-2">Volver a las de siempre</button>
          </Pop>
        )}
      </div>

      {note && <div className="border-b border-border px-4 py-2 text-xs text-fg-muted sm:px-5">{note}</div>}

      <div className={cn("transition-opacity", pending && "opacity-50")}>
        {view === "chart" ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 [&>*]:border-b [&>*]:border-r [&>*]:border-border">
            {shown.map((m) => {
              const v = m.f(total), p = prevRows.length ? m.f(prevTotal) : null;
              const delta = v !== null && p !== null && p !== 0 ? ((v - p) / Math.abs(p)) * 100 : null;
              const good = delta === null ? null : m.lowerIsBetter ? delta <= 0 : delta >= 0;
              const color = m.tone ?? "var(--color-brand, #0e9fc2)";
              const body = (
                <>
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-medium text-fg-muted sm:text-[13px]">{m.label}</span>
                    <span title={m.info} className="cursor-help text-fg-subtle"><Info className="size-3.5" /></span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
                    <span className="text-lg font-semibold tabular-nums tracking-tight sm:text-[22px]">{fmtValue(v, m.kind)}</span>
                    {delta !== null && Number.isFinite(delta) && Math.abs(delta) >= 0.05 && (
                      <span title={`Período anterior (${prevLabel}): ${fmtValue(p, m.kind)}`} className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold tabular-nums", good ? "bg-accent-soft text-accent" : "bg-danger-soft text-danger")}>
                        {delta >= 0 ? "▲" : "▼"} {Math.abs(delta) >= 1000 ? "+999" : Math.abs(delta).toLocaleString("es-AR", { maximumFractionDigits: 0 })} %
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[11px] text-fg-subtle">antes: {fmtValue(p, m.kind)}</p>
                  <Spark id={`${storeKey}-${m.key}`} data={chartRows.map((d) => ({ date: d.date, v: m.f(d) }))} format={(n) => fmtValue(n, m.kind)} color={color} />
                </>
              );
              return m.href
                ? <a key={m.key} href={m.href} className="block min-w-0 px-3 pb-2 pt-3 hover:bg-surface-2/50 sm:px-4 sm:pt-4">{body}</a>
                : <div key={m.key} className="min-w-0 px-3 pb-2 pt-3 sm:px-4 sm:pt-4">{body}</div>;
            })}
            {!shown.length && <p className="col-span-full px-4 py-10 text-center text-sm text-fg-muted">Elegí alguna tarjeta con el botón de ajustes.</p>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs text-fg-subtle">
                <tr className="border-b border-border"><th className="sticky left-0 bg-surface px-4 py-2.5 font-medium">{chartRows.length < rows.length ? "Desde" : "Día"}</th>{shown.map((m) => <th key={m.key} className="whitespace-nowrap px-3 text-right font-medium">{m.label}</th>)}</tr>
              </thead>
              <tbody>
                {[...chartRows].reverse().map((d) => (
                  <tr key={d.date} className="border-b border-border/60 hover:bg-surface-2/50">
                    <td className="sticky left-0 whitespace-nowrap bg-surface px-4 py-2 text-fg-muted">{fmtDay(d.date)}</td>
                    {shown.map((m) => <td key={m.key} className="whitespace-nowrap px-3 text-right tabular-nums">{fmtValue(m.f(d), m.kind)}</td>)}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold"><td className="sticky left-0 bg-surface px-4 py-2.5">Total</td>{shown.map((m) => <td key={m.key} className="whitespace-nowrap px-3 text-right tabular-nums">{fmtValue(m.f(total), m.kind)}</td>)}</tr>
                {prevRows.length > 0 && <tr className="text-fg-subtle"><td className="sticky left-0 bg-surface px-4 pb-3 text-xs">Período anterior</td>{shown.map((m) => <td key={m.key} className="whitespace-nowrap px-3 pb-3 text-right text-xs tabular-nums">{fmtValue(m.f(prevTotal), m.kind)}</td>)}</tr>}
              </tfoot>
            </table>
          </div>
        )}
      </div>
      {children}
      <p className="px-4 py-2.5 text-[11px] text-fg-subtle sm:px-5">El ▲▼ compara con los {rows.length} días anteriores ({prevLabel}). Pasá el mouse por la <Info className="inline size-3" /> para ver qué mide cada tarjeta.</p>
    </section>
  );
}

function Spark({ id, data, format, color }: { id: string; data: { date: string; v: number | null }[]; format: (n: number) => string; color: string }) {
  const gid = `g-${id}`.replace(/[^\w-]/g, "");
  return (
    <div className="mt-2 h-14 w-full sm:h-16">
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.4} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <YAxis hide domain={[0, "auto"]} />
          <Tooltip
            cursor={{ stroke: "currentColor", strokeOpacity: 0.2 }}
            contentStyle={{ background: "var(--color-surface, #16191d)", border: "1px solid rgba(127,127,127,.25)", borderRadius: 8, fontSize: 12 }}
            labelFormatter={(_, p) => (p?.[0]?.payload?.date ? fmtDay(p[0].payload.date as string) : "")}
            formatter={(v) => [v === null || v === undefined ? "—" : format(Number(v)), ""]}
            separator=""
          />
          <Area type="monotone" dataKey="v" stroke={color} strokeWidth={2} fill={`url(#${gid})`} connectNulls isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function Pop({ children, onClose, className }: { children: React.ReactNode; onClose: () => void; className?: string }) {
  React.useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <>
      <button type="button" aria-label="Cerrar" className="fixed inset-0 z-30 cursor-default" onClick={onClose} />
      <div className={cn("absolute right-4 top-full z-40 mt-1 rounded-xl border border-card-border bg-surface p-1.5 shadow-2xl sm:right-5", className)}>{children}</div>
    </>
  );
}

function DatePanel({ start, end, today, onPick, onClose }: { start: string; end: string; today: string; onPick: (a: string, b: string) => void; onClose: () => void }) {
  const [a, setA] = React.useState(start), [b, setB] = React.useState(end);
  const back = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 864e5).toISOString().slice(0, 10);
  const m0 = `${today.slice(0, 7)}-01`;
  const pm = new Date(Date.parse(`${m0}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
  const presets: [string, string, string][] = [
    ["Este mes", m0, today], ["Mes pasado", `${pm.slice(0, 7)}-01`, pm], ["Últimos 7 días", back(6), today], ["Últimos 30 días", back(29), today],
    ["Últimos 90 días", back(89), today], ["Este año", `${today.slice(0, 4)}-01-01`, today], ["Últimos 12 meses", back(364), today],
  ];
  return (
    <Pop onClose={onClose} className="w-[min(92vw,420px)]">
      <div className="grid gap-2 sm:grid-cols-[150px_1fr]">
        <div className="flex flex-row flex-wrap gap-1 sm:flex-col">
          {presets.map(([l, x, y]) => (
            <button key={l} type="button" onClick={() => onPick(x, y)} className={cn("rounded-md px-3 py-1.5 text-left text-sm hover:bg-surface-2", x === start && y === end && "bg-surface-2 font-medium")}>{l}</button>
          ))}
        </div>
        <div className="space-y-2 p-2">
          <label className="block text-xs text-fg-subtle">Desde<input type="date" value={a} max={today} onChange={(e) => setA(e.target.value)} className="mt-1 block h-9 w-full rounded-md border border-card-border bg-field px-2 text-sm" /></label>
          <label className="block text-xs text-fg-subtle">Hasta<input type="date" value={b} max={today} onChange={(e) => setB(e.target.value)} className="mt-1 block h-9 w-full rounded-md border border-card-border bg-field px-2 text-sm" /></label>
          <div className="flex gap-2 pt-1">
            <button type="button" disabled={!a || !b} onClick={() => onPick(a <= b ? a : b, a <= b ? b : a)} className="h-9 flex-1 rounded-md bg-primary text-sm font-medium text-primary-fg disabled:opacity-40">Aplicar</button>
            <button type="button" aria-label="Cerrar" onClick={onClose} className="grid size-9 place-items-center rounded-md bg-field"><X className="size-4" /></button>
          </div>
          <p className="text-[11px] text-fg-subtle">Hasta 2 años.</p>
        </div>
      </div>
    </Pop>
  );
}

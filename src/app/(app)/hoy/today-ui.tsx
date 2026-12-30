"use client";
import * as React from "react";
import Link from "next/link";
import { CheckCircle2, Circle, PartyPopper } from "lucide-react";
import { Card } from "@/components/ui/primitives";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export type TodayStep = { id: string; group: string; tone: "danger" | "warn" | "neutral"; title: string; detail?: string | null; badge?: string; href: string; cta: string; amount?: number };

const KEY = (day: string) => `oct-hoy-${day}`;
function readDone(day: string): string[] { try { return JSON.parse(localStorage.getItem(KEY(day)) ?? "[]"); } catch { return []; } }

export function TodayChecklist({ day, steps }: { day: string; steps: TodayStep[] }) {
  const [done, setDone] = React.useState<Set<string>>(new Set());
  React.useEffect(() => { queueMicrotask(() => setDone(new Set(readDone(day)))); }, [day]);
  const toggle = (id: string) => setDone((cur) => {
    const n = new Set(cur);
    if (n.has(id)) n.delete(id); else n.add(id);
    try { localStorage.setItem(KEY(day), JSON.stringify([...n])); } catch { /* sin almacenamiento: queda solo en pantalla */ }
    return n;
  });
  const open = steps.filter((s) => !done.has(s.id));
  const closed = steps.filter((s) => done.has(s.id));
  const pct = steps.length ? Math.round((closed.length / steps.length) * 100) : 100;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Card className="p-4">
        <div className="flex items-center justify-between text-sm"><span className="font-semibold">{closed.length} de {steps.length} hechas</span><span className="text-fg-subtle">{pct}%</span></div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-field"><div className="h-full rounded-full bg-accent transition-all" style={{ width: `${pct}%` }} /></div>
      </Card>
      {!open.length && (
        <Card className="flex items-center gap-3 p-5 text-accent"><PartyPopper className="size-6" /><p className="font-semibold">No queda nada pendiente para hoy.</p></Card>
      )}
      <ol className="space-y-2">
        {open.map((s, i) => (
          <li key={s.id}>
            <Card className={cn("flex items-start gap-3 p-4", s.tone === "danger" && "border-danger/40", s.tone === "warn" && "border-warn/40")}>
              <button type="button" onClick={() => toggle(s.id)} className="mt-0.5 shrink-0 text-fg-subtle hover:text-accent" title="Marcar como hecho"><Circle className="size-6" /></button>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">{i + 1} · {s.group}</p>
                <p className="font-semibold">{s.title}{s.badge && <span className={cn("ml-2 rounded-full px-2 py-0.5 align-middle text-xs font-medium", s.tone === "danger" ? "bg-danger-soft text-danger" : s.tone === "warn" ? "bg-warn-soft text-warn" : "bg-field text-fg-muted")}>{s.badge}</span>}</p>
                {s.detail && <p className="mt-0.5 text-sm text-fg-muted">{s.detail}</p>}
                {s.amount ? <p className="mt-0.5 text-sm font-medium tabular-nums">{formatMoney(s.amount, "ARS")}</p> : null}
              </div>
              <Link href={s.href} className="shrink-0 rounded-xl border border-card-border bg-field px-3 py-2 text-sm font-medium hover:bg-surface-solid">{s.cta}</Link>
            </Card>
          </li>
        ))}
      </ol>
      {closed.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Hecho hoy</p>
          <ul className="space-y-1">
            {closed.map((s) => (
              <li key={s.id} className="flex items-center gap-2 text-sm text-fg-subtle">
                <button type="button" onClick={() => toggle(s.id)} title="Volver a pendiente"><CheckCircle2 className="size-5 text-accent" /></button>
                <span className="line-through">{s.title}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

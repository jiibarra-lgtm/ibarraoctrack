"use client";
import * as React from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, SkipBack, SkipForward } from "lucide-react";
import { cn } from "@/lib/utils";

type T = { id: string; level: "urgente" | "semana" | "cuando"; title: string; detail: string; href: string; cta: string; amount?: string; count?: number };

const LEVEL = {
  urgente: { label: "Urgente", dot: "bg-[#ff5b5b]", art: "from-[#3b1d6e] via-[#2b2f8f] to-[#1b4fd6]" },
  semana: { label: "Esta semana", dot: "bg-[#f5c46b]", art: "from-[#5a3a12] via-[#8a5a1a] to-[#d08a2a]" },
  cuando: { label: "Cuando puedas", dot: "bg-[#5fd3ef]", art: "from-[#0f3b47] via-[#13606f] to-[#1aa0b8]" },
};
const initials = (s: string) => s.replace(/^\d+\s*/, "").split(/\s+/).filter((w) => w.length > 2).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "OC";

/** Lo pendiente de a una tarjeta, con anterior / siguiente, como un reproductor. */
export function TaskPlayer({ tasks }: { tasks: T[] }) {
  const [i, setI] = React.useState(0);
  if (!tasks.length) return (
    <div className="flex h-full min-h-44 items-center gap-4 p-5">
      <span className="grid size-24 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#1f7a45] to-[#2e9e5b]"><CheckCircle2 className="size-10 text-white" /></span>
      <div><p className="text-lg font-semibold">Estás al día</p><p className="text-sm text-white/50">No hay nada pendiente para hoy.</p></div>
    </div>
  );
  const t = tasks[Math.min(i, tasks.length - 1)];
  const L = LEVEL[t.level];
  const go = (d: number) => setI((x) => (x + d + tasks.length) % tasks.length);
  return (
    <div className="flex h-full min-h-44 gap-4 p-4 sm:p-5">
      <div className={cn("relative grid aspect-square w-28 shrink-0 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br shadow-lg sm:w-36", L.art)}>
        <span aria-hidden className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,.25),transparent_55%)]" />
        <span className="relative text-3xl font-bold tracking-tight text-white sm:text-4xl">{t.count ?? initials(t.title)}</span>
        <span className="absolute inset-x-2 bottom-2 rounded-md bg-black/35 px-1.5 py-0.5 text-center text-[9px] font-bold uppercase tracking-wider text-white/90">{L.label}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="flex items-center gap-1.5 text-[11px] text-white/50">Qué hacer hoy · <span className={cn("size-1.5 rounded-full", L.dot)} /> {L.label}<span className="ml-auto tabular-nums">{i + 1} / {tasks.length}</span></p>
        <p className="mt-1 line-clamp-2 text-[15px] font-semibold leading-snug sm:text-base">{t.title}</p>
        <p className="line-clamp-1 text-xs text-white/50">{t.detail}{t.amount ? ` · ${t.amount}` : ""}</p>
        <div className="mt-auto flex items-center justify-center gap-5 pt-3 sm:justify-start sm:gap-6">
          <button type="button" onClick={() => go(-1)} aria-label="Anterior" className="grid size-9 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"><SkipBack className="size-4" /></button>
          <Link href={t.href} className="flex h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-black shadow-lg hover:bg-white/90">{t.cta}<ArrowRight className="size-4" /></Link>
          <button type="button" onClick={() => go(1)} aria-label="Siguiente" className="grid size-9 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"><SkipForward className="size-4" /></button>
        </div>
      </div>
      <div className="hidden w-6 flex-col items-center gap-2 sm:flex" aria-hidden>
        <div className="relative w-1 flex-1 rounded-full bg-white/15"><span className="absolute inset-x-0 top-0 rounded-full bg-white" style={{ height: `${((i + 1) / tasks.length) * 100}%` }} /></div>
      </div>
    </div>
  );
}

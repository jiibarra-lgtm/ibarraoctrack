"use client";
import * as React from "react";
import { Printer, X } from "lucide-react";
import { cn } from "@/lib/utils";

type Ctx = { sel: Set<string>; toggle: (id: string) => void; setAll: (ids: string[], on: boolean) => void };
const C = React.createContext<Ctx | null>(null);

/** Tildás remitos en una lista y aparece una barra para imprimirlos todos juntos en un PDF. */
export function PrintPicker({ children, back }: { children: React.ReactNode; back: string }) {
  const [sel, setSel] = React.useState<Set<string>>(new Set());
  const toggle = React.useCallback((id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);
  const setAll = React.useCallback((ids: string[], on: boolean) => setSel((s) => { const n = new Set(s); ids.forEach((i) => (on ? n.add(i) : n.delete(i))); return n; }), []);
  const ids = [...sel];
  return (
    <C.Provider value={{ sel, toggle, setAll }}>
      {children}
      {ids.length > 0 && (
        <div className="fixed inset-x-0 bottom-20 z-40 flex justify-center px-4 lg:bottom-6">
          <div className="flex items-center gap-2 rounded-full border border-card-border bg-surface-solid py-1.5 pl-4 pr-1.5 shadow-xl">
            <span className="text-sm font-medium tabular-nums">{ids.length} tildado{ids.length === 1 ? "" : "s"}</span>
            <button type="button" onClick={() => setSel(new Set())} className="grid size-8 place-items-center rounded-full text-fg-muted hover:bg-field hover:text-fg" aria-label="Destildar todo"><X className="size-4" /></button>
            <a href={`/imprimir/remitos?ids=${ids.join(",")}&volver=${encodeURIComponent(back)}`} target="_blank" rel="noreferrer"
              className="inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-fg hover:opacity-90"><Printer className="size-4" /> Imprimir en un PDF</a>
          </div>
        </div>
      )}
    </C.Provider>
  );
}

export function PickBox({ id, className }: { id: string; className?: string }) {
  const c = React.useContext(C);
  if (!c) return null;
  const on = c.sel.has(id);
  return (
    <label className={cn("grid size-9 shrink-0 cursor-pointer place-items-center", className)} onClick={(e) => e.stopPropagation()}>
      <input type="checkbox" checked={on} onChange={() => c.toggle(id)} className="size-4 cursor-pointer accent-[var(--color-primary,#2563eb)]" aria-label="Tildar para imprimir" />
    </label>
  );
}

export function PickAll({ ids, label = "Tildar todos" }: { ids: string[]; label?: string }) {
  const c = React.useContext(C);
  if (!c || !ids.length) return null;
  const all = ids.every((i) => c.sel.has(i));
  return (
    <button type="button" onClick={() => c.setAll(ids, !all)} className="text-xs font-medium text-fg-muted hover:text-fg">{all ? "Destildar todos" : label}</button>
  );
}

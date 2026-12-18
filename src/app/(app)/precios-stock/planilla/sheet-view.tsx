"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, Search, X } from "lucide-react";
import { Card, Input } from "@/components/ui/primitives";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Style } from "@/lib/xlsx-styled";

export type ViewCell = { v: string | number | null; s: Style };
export type ViewSheet = { name: string; headerRow: number | null; rows: ViewCell[][] };

const MONEY: Style[] = ["money", "moneyBold", "moneyRed", "moneyGreen"];
const PCT: Style[] = ["pct", "pctRed", "pctGreen"];
const INT: Style[] = ["int", "intBold"];
const HEAD: Record<string, string> = {
  headDark: "bg-fg/90 text-bg", headRed: "bg-danger text-white", headGreen: "bg-accent text-white", headAmber: "bg-warn text-white",
  headGrey: "bg-fg-subtle text-white", headBlue: "bg-brand text-brand-fg",
};
const TAB_TONE: Record<string, string> = { headRed: "bg-danger", headGreen: "bg-accent", headAmber: "bg-warn", headGrey: "bg-fg-subtle", headBlue: "bg-brand", headDark: "bg-fg" };

function show(c: ViewCell) {
  if (c.v === null || c.v === "") return "";
  if (typeof c.v === "number") {
    if (MONEY.includes(c.s)) return formatMoney(c.v);
    if (PCT.includes(c.s)) return `${(c.v * 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })}%`;
    return c.v.toLocaleString("es-AR", { maximumFractionDigits: 2 });
  }
  return c.v;
}
const tone = (s: Style) => cn(
  (s === "moneyRed" || s === "pctRed") && "text-danger",
  (s === "moneyGreen" || s === "pctGreen") && "text-accent",
  (s === "moneyBold" || s === "intBold" || s === "totalLabel" || s === "label") && "font-semibold",
  s === "missing" && "text-warn",
);
const numeric = (c: ViewCell) => typeof c.v === "number" || MONEY.includes(c.s) || PCT.includes(c.s) || INT.includes(c.s);

export function SheetView({ sheets, initial }: { sheets: ViewSheet[]; initial: string | null }) {
  const router = useRouter();
  const params = useSearchParams();
  const [tab, setTab] = React.useState(() => Math.max(0, sheets.findIndex((s) => s.name === initial)));
  const [q, setQ] = React.useState("");
  const [conv, setConv] = React.useState("");
  const [sort, setSort] = React.useState<{ col: number; dir: 1 | -1 } | null>(null);
  const sh = sheets[tab];

  const pick = (i: number) => {
    setTab(i); setSort(null);
    const p = new URLSearchParams(params.toString()); p.set("h", sheets[i].name);
    router.replace(`?${p.toString()}`, { scroll: false });
  };

  return (
    <>
      {/* hojas, como las pestañas del Excel */}
      <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1">
        {sheets.map((s, i) => {
          const head = s.headerRow !== null ? s.rows[s.headerRow]?.[0]?.s : null;
          const n = s.headerRow !== null ? s.rows.slice(s.headerRow + 1).filter((r) => r.length > 1 && r[0]?.s !== "totalLabel").length : null;
          return (
            <button key={s.name} type="button" onClick={() => pick(i)}
              className={cn("flex shrink-0 items-center gap-2 rounded-lg border px-3 py-1.5 text-sm", i === tab ? "border-fg/40 bg-field font-medium" : "border-border text-fg-muted hover:text-fg")}>
              {head && <span className={cn("size-2 rounded-full", TAB_TONE[head] ?? "bg-fg-subtle")} />}
              {s.name}{n !== null && <span className="tabular text-xs text-fg-subtle">{n}</span>}
            </button>
          );
        })}
      </div>
      {sh.headerRow === null
        ? <Summary sh={sh} onGo={(name) => { const i = sheets.findIndex((s) => s.name === name); if (i >= 0) pick(i); }} />
        : <Table key={sh.name} sh={sh} q={q} setQ={setQ} conv={conv} setConv={setConv} sort={sort} setSort={setSort} />}
    </>
  );
}

/** Hoja Resumen: cuadros chicos; "→ hoja «X»" lleva a esa hoja. */
function Summary({ sh, onGo }: { sh: ViewSheet; onGo: (name: string) => void }) {
  return (
    <Card className="overflow-x-auto p-4 sm:p-5">
      <table className="w-full min-w-[560px] text-sm">
        <tbody>
          {sh.rows.map((r, i) => {
            if (!r.length) return <tr key={i}><td className="h-3" colSpan={6} /></tr>;
            const first = r[0];
            if (first.s === "title") return <tr key={i}><td colSpan={6} className="pb-1 text-lg font-semibold">{first.v}</td></tr>;
            if (first.s === "subtitle") return <tr key={i}><td colSpan={6} className="text-xs text-fg-muted">{first.v}</td></tr>;
            const isHead = first.s.startsWith("head");
            const cells = r.filter((c, j) => j === 0 || c.v !== "" || isHead);
            return (
              <tr key={i} className={cn(!isHead && "border-b border-border")}>
                {cells.map((c, j) => {
                  const go = typeof c.v === "string" ? c.v.match(/hoja «([^»]+)»/) : null;
                  return (
                    <td key={j} className={cn("px-2 py-1.5", isHead && cn(HEAD[c.s], "text-xs font-medium", j === 0 && "rounded-l-md", j === cells.length - 1 && "rounded-r-md"), numeric(c) && "text-right tabular", tone(c.s))}>
                      {go && go[1] !== "Todos" ? <button type="button" onClick={() => onGo(go[1])} className="text-left hover:underline">{show(c)}</button> : show(c)}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

function Table({ sh, q, setQ, conv, setConv, sort, setSort }: {
  sh: ViewSheet; q: string; setQ: (v: string) => void; conv: string; setConv: (v: string) => void;
  sort: { col: number; dir: 1 | -1 } | null; setSort: (v: { col: number; dir: 1 | -1 } | null) => void;
}) {
  const h = sh.headerRow!;
  const title = sh.rows[0]?.[0]?.v, note = sh.rows[1]?.[0]?.v;
  const head = sh.rows[h];
  const all = sh.rows.slice(h + 1).filter((r) => r.length > 1);
  const total = all.find((r) => r[0]?.s === "totalLabel");
  const body = all.filter((r) => r !== total);
  const convs = [...new Set(body.map((r) => String(r[0]?.v ?? "")))].filter(Boolean).sort();
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let rows = body.filter((r) => (!conv || r[0]?.v === conv) && (!words.length || words.every((w) => r.some((c) => String(c.v ?? "").toLowerCase().includes(w)))));
  if (sort) {
    const { col, dir } = sort;
    rows = [...rows].sort((a, b) => {
      const x = a[col]?.v, y = b[col]?.v;
      if (x === null || x === undefined || x === "") return 1;
      if (y === null || y === undefined || y === "") return -1;
      if (typeof x === "number" && typeof y === "number") return (x - y) * dir;
      // renglón "12.2" y textos
      const nx = Number(x), ny = Number(y);
      if (Number.isFinite(nx) && Number.isFinite(ny)) return (nx - ny) * dir;
      return String(x).localeCompare(String(y), "es") * dir;
    });
  }
  const clickHead = (j: number) => setSort(sort?.col === j ? (sort.dir === 1 ? { col: j, dir: -1 } : null) : { col: j, dir: 1 });
  const wide = (label: string) => /producto|qué hacer/i.test(label);

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <p className="font-semibold">{title}</p>
          {note && <p className="text-xs text-fg-muted">{note}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {convs.length > 1 && (
            <select value={conv} onChange={(e) => setConv(e.target.value)} className="h-9 rounded-md border border-border bg-field px-2 text-sm">
              <option value="">Todos los convenios</option>
              {convs.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          )}
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar producto, renglón…" className="w-56 pl-8 pr-7" />
            {q && <button type="button" onClick={() => setQ("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg"><X className="size-3.5" /></button>}
          </div>
          <span className="tabular text-xs text-fg-subtle">{rows.length} de {body.length}</span>
        </div>
      </div>
      <div className="max-h-[calc(100vh-15rem)] overflow-auto">
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10">
            <tr>
              {head.map((c, j) => (
                <th key={j} onClick={() => clickHead(j)} title="Ordenar"
                  className={cn("cursor-pointer select-none whitespace-nowrap px-2.5 py-2 text-left font-medium", HEAD[c.s] ?? "bg-field", j >= 3 && !wide(String(c.v)) && "text-right")}>
                  <span className="inline-flex items-center gap-1">{c.v}{sort?.col === j && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b border-border hover:bg-field/60">
                {head.map((hc, j) => {
                  const c = r[j] ?? { v: null, s: "text" as const };
                  return (
                    <td key={j} className={cn("px-2.5 py-1.5 align-top", numeric(c) ? "whitespace-nowrap text-right tabular" : wide(String(hc.v)) ? "min-w-[240px]" : "whitespace-nowrap", tone(c.s),
                      c.s === "missing" && "text-[11px]")}>
                      {show(c)}
                    </td>
                  );
                })}
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={head.length} className="px-4 py-8 text-center text-sm text-fg-muted">{body.length ? "Nada coincide con la búsqueda." : "No hay renglones en esta situación."}</td></tr>}
          </tbody>
          {total && !q && !conv && (
            <tfoot className="sticky bottom-0 bg-bg">
              <tr className="border-t-2 border-border">{head.map((_, j) => <td key={j} className={cn("px-2.5 py-2", numeric(total[j] ?? { v: null, s: "text" }) && "text-right tabular", tone(total[j]?.s ?? "text"))}>{total[j] ? show(total[j]) : ""}</td>)}</tr>
            </tfoot>
          )}
        </table>
      </div>
    </Card>
  );
}

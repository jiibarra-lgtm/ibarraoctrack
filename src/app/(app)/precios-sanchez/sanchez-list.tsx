"use client";

import * as React from "react";
import { ChevronDown, Search, SlidersHorizontal, X } from "lucide-react";
import { Card, Input } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import RAW from "@/data/precios-sanchez.json";

/**
 * Lista de precios de Sánchez ("Mis costos de limpieza", hoja "Detalle" del Excel guardado el 31/05/2026).
 * Los precios se copiaron tal cual del archivo, sin redondear. La lista no incluye IVA.
 * Fila: [código, nombre, nombre en la lista, marca (índice), sección (índice), forma de venta (índice), unidades por venta, precio de lista, bulto?, precio L2?]
 */
type Row = [string, string, string, number, number, number, number, number, string?, number?];
const D = RAW as unknown as { s: [string, string][]; u: string[]; b: string[]; i: Row[] };

type Item = { i: number; c: string; n: string; o: string; b: string; s: string; t: string; u: string; q: number; p: number; k: string; p2: number; h1: string; h2: string };

const NB = "Sin marca indicada";
const PL: Record<string, string> = { unidad: "por unidad", docena: "por docena", pack: "por pack", kilo: "por kilo", caja: "por caja", par: "por par", juego: "por juego", "blíster": "por blíster", metro: "por metro", bolsa: "por bolsa" };

/** Normaliza para buscar: sin acentos, "12 L" = "12l", "1.5" = "1,5", "x" entre números. */
const nor = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/(\d)\s*[x×]\s*(?=\d)/g, "$1x").replace(/(\d)\.(\d)/g, "$1,$2")
  .replace(/(\d)\s+(l|lts?|litros?|cm|g|gr|ml|cc|m|mts?|kg|mm)\b/g, (_m, a: string, u: string) => a + (({ lt: "l", lts: "l", litro: "l", litros: "l", gr: "g", mt: "m", mts: "m" } as Record<string, string>)[u] ?? u))
  .replace(/(\d)(lts?|gr|mts?)\b/g, (_m, a: string, u: string) => a + u[0]);

const ITEMS: Item[] = D.i.map((a, i) => {
  const o = { i, c: a[0], n: a[1], o: a[2], b: D.b[a[3]], s: D.s[a[4]][1], t: D.s[a[4]][0], u: D.u[a[5]], q: a[6], p: a[7], k: a[8] || "", p2: a[9] || 0, h1: "", h2: "" };
  o.h1 = " " + nor(`${o.n} ${o.b} ${o.c}`);
  o.h2 = `${o.h1} ${nor(`${o.o} ${o.s}`)}`;
  return o;
});
const RUBROS = [...new Set(D.s.map((x) => x[0]))];
const SECCIONES = D.s.map((x) => x[1]);
const bn = (o: Item) => o.b || NB;
const byN = (a: string, b: string) => Number(a === NB) - Number(b === NB) || a.localeCompare(b, "es");
const MARCAS = [...new Set(ITEMS.map(bn))].sort(byN);

const SY: Record<string, string> = { basurero: "tacho", basureros: "tacho", bowl: "bols", bowls: "bols", canilla: "grifer" };
const vars = (t: string) => { t = SY[t] ?? t; const v = [t]; if (t.length > 3 && /s$/.test(t)) v.push(t.slice(0, -1)); if (t.length > 5 && /es$/.test(t)) v.push(t.slice(0, -2)); return v; };
const has = (h: string, t: string) => (/^\d/.test(t) || t.length < 3 ? h.includes(" " + t) || h.includes("(" + t) || h.includes("-" + t) : h.includes(t));
const pct = (v: string, d: number) => { const n = parseFloat(v.replace(",", ".")); return n >= 0 && n <= 100 ? n : d; };
const money = (n: number) => "$ " + n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money0 = (n: number) => (n < 100 ? money(n) : "$ " + n.toLocaleString("es-AR", { maximumFractionDigits: 0 }));
const r2 = (x: number) => Math.round(x * 100) / 100;
const KEY = "octrack:sanchez";

function Sel({ label, value, set, all, names, m }: { label: string; value: string; set: (v: string) => void; all: string; names: string[]; m: Map<string, number> }) {
return (
  <label className="grid gap-1 text-xs font-medium text-fg-muted">{label}
    <select value={value} onChange={(e) => set(e.target.value)} className="h-9 rounded-lg border border-card-border bg-field px-2 text-sm text-fg">
      <option value="">{all}</option>
      {names.filter((x) => m.has(x) || x === value).map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)} ({m.get(x) ?? 0})</option>)}
    </select>
  </label>
);
}

export function SanchezList() {
  const [dto, setDto] = React.useState("30");
  const [iva, setIva] = React.useState("21");
  const [q, setQ] = React.useState("");
  const [rubro, setRubro] = React.useState("");
  const [seccion, setSeccion] = React.useState("");
  const [marca, setMarca] = React.useState("");
  const [forma, setForma] = React.useState("");
  const [lo, setLo] = React.useState("");
  const [hi, setHi] = React.useState("");
  const [orden, setOrden] = React.useState("");
  const [sinPrecio, setSinPrecio] = React.useState(false);
  const [grupo, setGrupo] = React.useState<"t" | "b">("t");
  const [open, setOpen] = React.useState<Set<number>>(new Set());
  const [shown, setShown] = React.useState(60);
  const [filtros, setFiltros] = React.useState(false);

  // descuento e IVA guardados en este dispositivo
  React.useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { dto?: string; iva?: string };
      // eslint-disable-next-line react-hooks/set-state-in-effect -- se lee una sola vez lo guardado en el navegador
      if (v.dto) setDto(v.dto);
      if (v.iva) setIva(v.iva);
    } catch { /* sin almacenamiento */ }
  }, []);
  const saveDI = (d: string, i: string) => { try { localStorage.setItem(KEY, JSON.stringify({ dto: d, iva: i })); } catch { /* */ } };

  const D_ = pct(dto, 30), V_ = pct(iva, 21);
  const cost = React.useCallback((p: number) => p * (1 - D_ / 100) * (1 + V_ / 100), [D_, V_]);
  const cu = React.useCallback((o: Item) => cost(o.p) / (o.q || 1), [cost]);
  const num = (v: string) => { const n = parseFloat(v.replace(/[^\d,]/g, "").replace(",", ".")); return Number.isNaN(n) ? null : n; };

  const { list, approx, counts } = React.useMemo(() => {
    const ts = nor(q).replace(/[^a-z0-9ñ,/-]+/g, " ").trim().split(" ").filter((t) => t && !["de", "para", "con", "el", "la", "por", "y"].includes(t)).map(vars);
    const l = num(lo), h = num(hi);
    let r = ITEMS.filter((o) => !(sinPrecio && !o.p) && (l === null || (o.p && cu(o) >= l)) && (h === null || (o.p && cu(o) <= h)));
    let ap = false;
    const z = new Map<number, number>();
    if (ts.length) {
      let m = r.filter((o) => ts.every((v) => v.some((t) => has(o.h2, t))));
      if (!m.length) {
        const near = (a: string, w: string) => { if (Math.abs(a.length - w.length) > 1) w = w.slice(0, a.length); let i = 0; while (i < a.length && a[i] === w[i]) i++; const A = a.slice(i), W = w.slice(i); return A.slice(1) === W.slice(1) || A.slice(1) === W || A === W.slice(1) || (A[0] === W[1] && A[1] === W[0] && A.slice(2) === W.slice(2)); };
        m = r.filter((o) => { const ws = o.h2.split(" "); return ts.every((v) => v.some((t) => has(o.h2, t) || (t.length > 3 && !/\d/.test(t) && ws.some((w) => w.length > 2 && near(t, w))))); });
        ap = m.length > 0;
      }
      for (const o of m) z.set(o.i, ts.every((v) => v.some((t) => has(o.h1, t))) ? (ts[0].some((t) => o.h1.startsWith(" " + t)) ? 0 : 1) : 2);
      r = m;
    }
    const base = (o: Item, skip?: string) => (skip === "t" || !rubro || o.t === rubro) && (skip === "t" || skip === "s" || !seccion || o.s === seccion) && (skip === "b" || !marca || bn(o) === marca) && (skip === "u" || !forma || o.u === forma);
    const cnt = (a: Item[], k: (o: Item) => string) => { const mm = new Map<string, number>(); for (const o of a) mm.set(k(o), (mm.get(k(o)) ?? 0) + 1); return mm; };
    const counts = { t: cnt(r.filter((o) => base(o, "t")), (o) => o.t), s: cnt(r.filter((o) => base(o, "s")), (o) => o.s), b: cnt(r.filter((o) => base(o, "b")), bn), u: cnt(r.filter((o) => base(o, "u")), (o) => o.u) };
    const T = new Map(RUBROS.map((x, i) => [x, i]));
    const out = r.filter((o) => base(o));
    out.sort(orden === "az" ? (x, y) => x.n.localeCompare(y.n, "es", { numeric: true })
      : orden ? (x, y) => (Number(!x.p) - Number(!y.p)) || (orden === "up" ? cu(x) - cu(y) : cu(y) - cu(x))
      : grupo === "b" ? (x, y) => byN(bn(x), bn(y)) || x.i - y.i
      : (x, y) => (z.get(x.i) ?? 0) - (z.get(y.i) ?? 0) || T.get(x.t)! - T.get(y.t)! || x.i - y.i);
    return { list: out, approx: ap, counts };
  }, [q, lo, hi, sinPrecio, rubro, seccion, marca, forma, orden, grupo, cu]);

  React.useEffect(() => { setShown(60); }, [q, lo, hi, sinPrecio, rubro, seccion, marca, forma, orden, grupo]); // eslint-disable-line react-hooks/set-state-in-effect

  const clear = () => { setQ(""); setRubro(""); setSeccion(""); setMarca(""); setForma(""); setLo(""); setHi(""); setOrden(""); setSinPrecio(false); };
  const sinP = list.filter((o) => !o.p).length;
  const active = [["Rubro", rubro, () => setRubro("")], ["Sección", seccion, () => setSeccion("")], ["Marca", marca, () => setMarca("")], ["Forma", forma && PL[forma], () => setForma("")], ["Desde", lo && `Desde $ ${lo}`, () => setLo("")], ["Hasta", hi && `Hasta $ ${hi}`, () => setHi("")]].filter((x) => x[1]) as [string, string, () => void][];
  const toggle = (i: number) => setOpen((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });

  const filters = (
    <div className="grid gap-3">
      <Sel label="Rubro" value={rubro} set={(v) => { setRubro(v); setSeccion(""); }} all="Todos los rubros" names={RUBROS} m={counts.t} />
      <Sel label="Sección" value={seccion} set={(v) => { setSeccion(v); if (v) setRubro(D.s.find((x) => x[1] === v)![0]); }} all="Todas las secciones" names={SECCIONES} m={counts.s} />
      <Sel label="Marca" value={marca} set={setMarca} all="Todas las marcas" names={MARCAS} m={counts.b} />
      <Sel label="Se vende por" value={forma} set={setForma} all="Todas las formas" names={D.u} m={counts.u} />
      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1 text-xs font-medium text-fg-muted">Costo desde<Input inputMode="numeric" placeholder="$" value={lo} onChange={(e) => setLo(e.target.value)} /></label>
        <label className="grid gap-1 text-xs font-medium text-fg-muted">Hasta<Input inputMode="numeric" placeholder="$" value={hi} onChange={(e) => setHi(e.target.value)} /></label>
      </div>
      <label className="grid gap-1 text-xs font-medium text-fg-muted">Ordenar
        <select value={orden} onChange={(e) => setOrden(e.target.value)} className="h-9 rounded-lg border border-card-border bg-field px-2 text-sm text-fg">
          <option value="">Como la lista</option><option value="az">Por nombre, A a Z</option><option value="up">Más barato primero</option><option value="dn">Más caro primero</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={sinPrecio} onChange={(e) => setSinPrecio(e.target.checked)} className="size-4" />Ocultar los que no tienen precio</label>
      <button type="button" onClick={clear} className="h-9 rounded-lg border border-card-border text-sm font-medium hover:bg-field">Limpiar filtros</button>
    </div>
  );

  const page = list.slice(0, shown);
  const groupOf = (o: Item) => (orden ? "" : grupo === "b" ? bn(o) : `${o.t}|${o.s}`);
  return (
    <>
      <Card className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <span>Lista menos</span>
          <Input value={dto} inputMode="decimal" onChange={(e) => { setDto(e.target.value); saveDI(e.target.value, iva); }} className="w-16 text-center" aria-label="Descuento en porcentaje" /><span>%</span>
          <span>más IVA</span>
          <Input value={iva} inputMode="decimal" onChange={(e) => { setIva(e.target.value); saveDI(dto, e.target.value); }} className="w-16 text-center" aria-label="IVA en porcentaje" /><span>%</span>
          {(pct(dto, -1) < 0 || pct(iva, -1) < 0) && <span className="text-xs text-danger">Poné un número de 0 a 100</span>}
        </div>
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar: trapo gris, balde 12…" className="pl-9 pr-8" aria-label="Buscar por nombre, marca o código" />
          {q && <button type="button" onClick={() => setQ("")} aria-label="Borrar búsqueda" className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg"><X className="size-4" /></button>}
        </div>
        <button type="button" onClick={() => setFiltros((v) => !v)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-card-border px-3 text-sm font-medium lg:hidden">
          <SlidersHorizontal className="size-4" /> Filtros{active.length ? ` (${active.length})` : ""}
        </button>
      </Card>

      <div className="lg:grid lg:grid-cols-[250px_minmax(0,1fr)] lg:items-start lg:gap-6">
        <Card className={cn("mb-4 p-4 lg:sticky lg:top-4 lg:block", filtros ? "block" : "hidden")}>{filters}</Card>
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex rounded-lg bg-field p-0.5">
              {([["t", "Por rubro"], ["b", "Por marca"]] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setGrupo(k)} className={cn("rounded-md px-3 py-1.5 text-xs font-medium", grupo === k ? "bg-primary text-primary-fg" : "text-fg-muted hover:text-fg")}>{l}</button>
              ))}
            </div>
            <p className="text-sm text-fg-muted">{list.length === 1 ? "1 artículo" : `${list.length.toLocaleString("es-AR")} artículos`}{approx ? " parecidos a lo que escribiste" : ""}{sinP ? `, ${sinP} sin precio` : ""}</p>
          </div>
          {active.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {active.map(([k, v, f]) => <button key={k} type="button" onClick={f} className="rounded-full bg-brand/15 px-3 py-1 text-xs font-medium text-brand">{v} ×</button>)}
            </div>
          )}
          <Card className="overflow-hidden">
            {page.map((o, idx) => {
              const g = groupOf(o);
              const head = idx === 0 || groupOf(page[idx - 1]) !== g;
              const isOpen = open.has(o.i);
              const n = r2(o.p * (1 - D_ / 100)), c = r2(cost(o.p));
              return (
                <React.Fragment key={o.i}>
                  {head && g && (
                    <div className="border-b border-border bg-field/60 px-4 py-2">
                      {grupo === "b" ? <p className="font-semibold">{g}</p> : <><p className="text-[11px] uppercase tracking-wide text-fg-subtle">{o.t}</p><p className="font-semibold">{o.s}</p></>}
                    </div>
                  )}
                  <button type="button" onClick={() => toggle(o.i)} aria-expanded={isOpen} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-start gap-3 border-b border-border px-4 py-2.5 text-left hover:bg-field/50">
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 font-medium"><ChevronDown className={cn("size-3.5 shrink-0 text-fg-subtle transition-transform", isOpen && "rotate-180")} />{o.n}</span>
                      <span className="block pl-5 text-xs text-fg-muted">{o.b && <b className="font-semibold text-brand">{o.b} · </b>}{o.c}{orden ? ` · ${o.s}` : ""}</span>
                    </span>
                    <span className="text-right">
                      {o.p ? (
                        <>
                          <span className="tabular block text-lg font-semibold leading-tight">{money0(cost(o.p))}</span>
                          <span className="block text-[11px] text-fg-muted">{PL[o.u]}</span>
                          {o.q > 0 && <span className="tabular block text-xs font-medium">{money0(cu(o))} c/u</span>}
                        </>
                      ) : <span className="text-xs text-fg-muted">Sin precio</span>}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="border-b border-border bg-field/40 px-4 py-3 text-sm">
                      {o.p ? (
                        <dl className="grid max-w-md grid-cols-[1fr_auto] gap-x-4 gap-y-1 tabular">
                          <dt>Precio de lista</dt><dd className="text-right">{money(o.p)}</dd>
                          <dt>Descuento {D_.toLocaleString("es-AR")}%</dt><dd className="text-right">− {money(r2(o.p) - n)}</dd>
                          <dt>Queda sin IVA</dt><dd className="text-right">{money(n)}</dd>
                          <dt>IVA {V_.toLocaleString("es-AR")}%</dt><dd className="text-right">+ {money(c - n)}</dd>
                          <dt className="mt-1 border-t-2 border-fg pt-1 font-semibold">Tu costo {PL[o.u]}</dt><dd className="mt-1 border-t-2 border-fg pt-1 text-right font-semibold">{money(c)}</dd>
                          {o.q > 0 && <><dt>Cada uno (son {o.q})</dt><dd className="text-right">{money(cu(o))}</dd></>}
                        </dl>
                      ) : <p>En la lista figura con precio $ 0. Hay que consultarlo con el proveedor.</p>}
                      {o.p2 > 0 && <p className="mt-2 text-xs text-fg-muted">La lista trae además un segundo precio (L2) de {money(o.p2)}: con ese, el costo sería {money(cost(o.p2))}.</p>}
                      <p className="mt-2 text-xs text-fg-muted">En la lista: {o.o} · Código {o.c}{o.k ? ` · Bulto: ${o.k}` : ""}<br />{o.t}, {o.s}</p>
                    </div>
                  )}
                </React.Fragment>
              );
            })}
            {!list.length && <p className="px-4 py-8 text-center text-sm text-fg-muted">No hay artículos con esa búsqueda y esos filtros. Probá con menos palabras o limpiá los filtros.</p>}
          </Card>
          {shown < list.length && (
            <button type="button" onClick={() => setShown((s) => s + 120)} className="mt-3 h-10 w-full rounded-lg border border-card-border text-sm font-medium hover:bg-field">
              Ver más (quedan {(list.length - shown).toLocaleString("es-AR")})
            </button>
          )}
          <p className="mt-4 text-xs text-fg-subtle">Los precios salen de la hoja “Detalle” del Excel, guardado por última vez el 31/05/2026. La lista no incluye IVA. Cuando algo se vende por docena o por pack, el filtro de costo y el orden por precio usan lo que sale cada uno.</p>
        </div>
      </div>
    </>
  );
}

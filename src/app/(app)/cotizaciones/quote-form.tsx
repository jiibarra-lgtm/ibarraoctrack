"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Eye, EyeOff, Loader2, Percent, Plus, Save, Search, Trash2, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/primitives";
import { QuoteSheet } from "@/components/quote/quote-sheet";
import { formatMoney } from "@/lib/format";
import type { RemitoIssuer } from "@/lib/remitos";
import { quoteTotals, type QuoteLine } from "@/lib/quotes";
import type { Recipient } from "@/lib/recipients";
import { safeAction } from "@/lib/safe-action";
import { cn } from "@/lib/utils";
import { saveQuote, searchQuoteProducts, type ProductHit } from "./actions";

export type QuoteInitial = {
  id: string; number: number; customer_id: string | null; recipient_name: string; recipient_address: string | null; recipient_cuit: string | null; recipient_iva: string | null;
  attention: string | null; reference: string | null; notes: string | null; payment_terms: string | null; delivery_terms: string | null;
  issued_on: string; valid_until: string | null; iva_pct: number; show_iva: boolean;
  items: { description: string; detail: string | null; quantity: number; unit: string | null; unit_price: number; cost: number | null; price_list_id: string | null }[];
};
type Row = { key: string; description: string; detail: string; quantity: string; unit: string; unit_price: string; cost: string; price_list_id: string | null };

const uid = () => Math.random().toString(36).slice(2, 10);
const num = (s: string) => { const n = Number(String(s).replace(/\./g, "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
/** "1234.5" → "1234,5" para escribir con coma */
const toInput = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n).replace(".", ","));
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Armar o cambiar un presupuesto, con la hoja a la vista mientras se completa. */
export function QuoteForm({ recipients, issuer, defaults, initial, today, nextNumber }: {
  recipients: Recipient[]; issuer: RemitoIssuer; today: string; nextNumber: number;
  defaults: { valid_days: number; iva_pct: number; payment_terms: string; delivery_terms: string; footer: string };
  initial?: QuoteInitial | null;
}) {
  const router = useRouter();
  const [rec, setRec] = React.useState({ name: initial?.recipient_name ?? "", address: initial?.recipient_address ?? "", cuit: initial?.recipient_cuit ?? "", iva: initial?.recipient_iva ?? "" });
  const [customerId, setCustomerId] = React.useState<string | null>(initial?.customer_id ?? null);
  const [attention, setAttention] = React.useState(initial?.attention ?? "");
  const [reference, setReference] = React.useState(initial?.reference ?? "");
  const [issuedOn, setIssuedOn] = React.useState(initial?.issued_on ?? today);
  const [validUntil, setValidUntil] = React.useState(initial?.valid_until ?? plusDays(today, defaults.valid_days));
  const [ivaPct, setIvaPct] = React.useState(String(initial?.iva_pct ?? defaults.iva_pct).replace(".", ","));
  const [showIva, setShowIva] = React.useState(initial?.show_iva ?? true);
  const [notes, setNotes] = React.useState(initial?.notes ?? "");
  const [payment, setPayment] = React.useState(initial?.payment_terms ?? defaults.payment_terms);
  const [delivery, setDelivery] = React.useState(initial?.delivery_terms ?? defaults.delivery_terms);
  const [rows, setRows] = React.useState<Row[]>(() => initial?.items.length
    ? initial.items.map((i) => ({ key: uid(), description: i.description, detail: i.detail ?? "", quantity: toInput(Number(i.quantity)), unit: i.unit ?? "", unit_price: toInput(Number(i.unit_price)), cost: toInput(i.cost), price_list_id: i.price_list_id }))
    : []);
  const [showCost, setShowCost] = React.useState(() => !!initial?.items.some((i) => i.cost !== null));
  const [updatePrices, setUpdatePrices] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [preview, setPreview] = React.useState(false);

  const lines: QuoteLine[] = rows.filter((r) => r.description.trim()).map((r) => ({
    description: r.description.trim(), detail: r.detail.trim(), quantity: num(r.quantity), unit: r.unit.trim(), unit_price: num(r.unit_price), cost: r.cost.trim() ? num(r.cost) : null,
  }));
  const t = quoteTotals(lines, showIva ? num(ivaPct) : 0);
  const setRow = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const move = (key: string, d: -1 | 1) => setRows((rs) => { const i = rs.findIndex((r) => r.key === key); const j = i + d; if (j < 0 || j >= rs.length) return rs; const c = [...rs]; [c[i], c[j]] = [c[j], c[i]]; return c; });
  const addHit = (h: ProductHit) => {
    setRows((rs) => [...rs.filter((r) => r.description.trim() || r.unit_price.trim()), { key: uid(), description: h.name, detail: h.detail.startsWith("Convenio") ? "" : h.detail, quantity: "1", unit: h.unit, unit_price: toInput(h.price), cost: toInput(h.cost), price_list_id: h.price_list_id }]);
    if (h.cost !== null) setShowCost(true);
  };

  const save = async () => {
    if (!rec.name.trim()) return toast.error("Poné a quién va el presupuesto");
    if (!lines.length) return toast.error("Agregá al menos un producto");
    const bad = lines.find((l) => l.quantity <= 0);
    if (bad) return toast.error(`Revisá la cantidad de «${bad.description}»`);
    setSaving(true);
    const r = await safeAction(() => saveQuote({
      id: initial?.id ?? null, customer_id: customerId, recipient_name: rec.name, recipient_address: rec.address, recipient_cuit: rec.cuit, recipient_iva: rec.iva,
      attention, reference, notes, payment_terms: payment, delivery_terms: delivery, issued_on: issuedOn, valid_until: validUntil || null,
      iva_pct: num(ivaPct), show_iva: showIva, update_prices: updatePrices,
      items: rows.filter((r) => r.description.trim()).map((r) => ({ description: r.description, detail: r.detail, quantity: num(r.quantity), unit: r.unit, unit_price: num(r.unit_price), cost: r.cost.trim() ? num(r.cost) : null, price_list_id: r.price_list_id })),
    }));
    setSaving(false);
    if (!r.ok) { if (r.error) toast.error(r.error); return; }
    toast.success(initial ? "Presupuesto guardado" : "Presupuesto creado");
    router.push(`/cotizaciones/${(r as { id: string }).id}`);
  };

  const sheet = (
    <div className="overflow-hidden rounded-xl border border-card-border bg-white" style={{ height: 1056 * 0.56 }}>
      <div style={{ transform: "scale(0.56)", transformOrigin: "top left", width: 816 }}>
        <QuoteSheet data={{
          number: initial?.number ?? nextNumber, issuedOn, validUntil: validUntil || null, recipient: { ...rec, attention }, reference, items: lines,
          ivaPct: num(ivaPct), showIva, notes, paymentTerms: payment, deliveryTerms: delivery, footer: defaults.footer, issuer,
        }} />
      </div>
    </div>
  );

  return (
    <div className="grid gap-5 pb-24 xl:grid-cols-[minmax(0,1fr)_480px]">
      <div className="min-w-0 space-y-5">
        {/* Cliente */}
        <Section n={1} title="¿Para quién es?">
          <RecipientPicker recipients={recipients} onPick={(r) => { setRec({ name: r.name, address: r.address ?? "", cuit: r.cuit ?? "", iva: r.iva ?? "" }); setCustomerId(r.customer_id ?? null); }} />
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <F label="Nombre o razón social"><Input value={rec.name} onChange={(e) => { setRec({ ...rec, name: e.target.value }); setCustomerId(null); }} placeholder="Ej.: Clínica San Martín S.A." /></F>
            <F label="Domicilio"><Input value={rec.address} onChange={(e) => setRec({ ...rec, address: e.target.value })} /></F>
            <F label="CUIT"><Input value={rec.cuit} onChange={(e) => setRec({ ...rec, cuit: e.target.value })} inputMode="numeric" /></F>
            <F label="Condición de IVA"><Input value={rec.iva} onChange={(e) => setRec({ ...rec, iva: e.target.value })} placeholder="Responsable Inscripto" list="iva-opts" /></F>
            <F label="Atención (persona)"><Input value={attention} onChange={(e) => setAttention(e.target.value)} placeholder="Ej.: Sr. Pérez, Compras" /></F>
            <F label="Referencia (pedido, expediente, teléfono…)"><Input value={reference} onChange={(e) => setReference(e.target.value)} /></F>
          </div>
          <datalist id="iva-opts">{["Responsable Inscripto", "Exento", "Monotributo", "Consumidor Final"].map((x) => <option key={x} value={x} />)}</datalist>
        </Section>

        {/* Productos */}
        <Section n={2} title="¿Qué le cotizás?" action={
          <label className="flex items-center gap-2 text-xs text-fg-muted"><input type="checkbox" checked={showCost} onChange={(e) => setShowCost(e.target.checked)} /> Ver costo y ganancia (no sale impreso)</label>
        }>
          <ProductPicker onPick={addHit} />
          {rows.length > 0 && (
            <div className="mt-3 space-y-2">
              {rows.map((r, i) => {
                const sub = num(r.quantity) * num(r.unit_price);
                const m = r.cost.trim() && num(r.unit_price) > 0 ? (num(r.unit_price) - num(r.cost)) / num(r.unit_price) : null;
                return (
                  <div key={r.key} className="rounded-xl border border-card-border bg-surface p-3">
                    <div className="flex items-start gap-2">
                      <span className="mt-2 w-5 shrink-0 text-right text-xs tabular-nums text-fg-subtle">{i + 1}</span>
                      <div className="grid min-w-0 flex-1 gap-2">
                        <Input value={r.description} onChange={(e) => setRow(r.key, { description: e.target.value, price_list_id: r.price_list_id })} placeholder="Producto" className="font-medium" />
                        <Input value={r.detail} onChange={(e) => setRow(r.key, { detail: e.target.value })} placeholder="Detalle: marca, presentación, medida… (opcional)" className="h-8 text-xs" />
                        <div className={cn("grid gap-2", showCost ? "grid-cols-2 sm:grid-cols-5" : "grid-cols-2 sm:grid-cols-4")}>
                          <Mini label="Cantidad"><Input value={r.quantity} onChange={(e) => setRow(r.key, { quantity: e.target.value })} inputMode="decimal" className="text-right tabular-nums" /></Mini>
                          <Mini label="Unidad"><Input value={r.unit} onChange={(e) => setRow(r.key, { unit: e.target.value })} placeholder="u., cajas, L" list="unit-opts" /></Mini>
                          <Mini label="Precio unitario"><Input value={r.unit_price} onChange={(e) => setRow(r.key, { unit_price: e.target.value })} inputMode="decimal" className="text-right tabular-nums" placeholder="0" /></Mini>
                          {showCost && <Mini label={m !== null ? `Costo · ganás ${Math.round(m * 100)}%` : "Costo"}><Input value={r.cost} onChange={(e) => setRow(r.key, { cost: e.target.value })} inputMode="decimal" className={cn("text-right tabular-nums", m !== null && m < 0.1 && "text-danger")} /></Mini>}
                          <Mini label="Subtotal"><div className="flex h-9 items-center justify-end rounded-xl bg-field px-3 text-sm font-semibold tabular-nums">{formatMoney(sub)}</div></Mini>
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col">
                        <button type="button" aria-label="Subir" onClick={() => move(r.key, -1)} className="grid size-7 place-items-center rounded-lg text-fg-subtle hover:bg-field hover:text-fg"><ArrowUp className="size-3.5" /></button>
                        <button type="button" aria-label="Bajar" onClick={() => move(r.key, 1)} className="grid size-7 place-items-center rounded-lg text-fg-subtle hover:bg-field hover:text-fg"><ArrowDown className="size-3.5" /></button>
                        <button type="button" aria-label="Sacar" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="grid size-7 place-items-center rounded-lg text-fg-subtle hover:bg-danger-soft hover:text-danger"><Trash2 className="size-3.5" /></button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <datalist id="unit-opts">{["u.", "cajas", "bultos", "packs", "bidones", "litros", "kg", "rollos", "pares", "resmas"].map((x) => <option key={x} value={x} />)}</datalist>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setRows((rs) => [...rs, { key: uid(), description: "", detail: "", quantity: "1", unit: "", unit_price: "", cost: "", price_list_id: null }])}><Plus /> Renglón en blanco</Button>
            {rows.length > 1 && <BulkPct onApply={(p) => setRows((rs) => rs.map((r) => (r.unit_price.trim() ? { ...r, unit_price: toInput(Math.round(num(r.unit_price) * (1 + p / 100) * 100) / 100) } : r)))} />}
          </div>
        </Section>

        {/* Condiciones */}
        <Section n={3} title="Condiciones">
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Fecha"><Input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} /></F>
            <F label="Válido hasta">
              <div className="flex gap-1.5">
                <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className="flex-1" />
                {[7, 15, 30].map((d) => <button key={d} type="button" onClick={() => setValidUntil(plusDays(issuedOn, d))} className="rounded-lg border border-card-border px-2 text-xs text-fg-muted hover:bg-field hover:text-fg">{d} d</button>)}
              </div>
            </F>
            <F label="IVA">
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showIva} onChange={(e) => setShowIva(e.target.checked)} /> Sumar IVA al total</label>
                {showIva && <Input value={ivaPct} onChange={(e) => setIvaPct(e.target.value)} inputMode="decimal" className="w-20 text-right" aria-label="Porcentaje de IVA" />}
                {showIva && <span className="text-sm text-fg-muted">%</span>}
              </div>
            </F>
            <F label="Forma de pago"><Input value={payment} onChange={(e) => setPayment(e.target.value)} /></F>
            <F label="Entrega" className="sm:col-span-2"><Input value={delivery} onChange={(e) => setDelivery(e.target.value)} /></F>
            <F label="Observaciones (salen impresas)" className="sm:col-span-2"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></F>
          </div>
        </Section>

        <div className="xl:hidden">
          <Button type="button" variant="secondary" onClick={() => setPreview((v) => !v)}>{preview ? <EyeOff /> : <Eye />} {preview ? "Ocultar la hoja" : "Ver cómo queda"}</Button>
          {preview && <div className="mt-3 overflow-x-auto">{sheet}</div>}
        </div>
      </div>

      {/* Hoja + totales */}
      <aside className="hidden xl:block">
        <div className="sticky top-4 space-y-3">
          {sheet}
          <Totals t={t} showIva={showIva} ivaPct={ivaPct} />
        </div>
      </aside>

      {/* Barra para guardar */}
      <div className="fixed inset-x-0 z-30 border-t border-card-border bg-surface/90 px-4 py-3 backdrop-blur" style={{ bottom: "var(--bottom-nav, 0px)" }}>
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-lg font-semibold tabular-nums leading-tight">{formatMoney(t.total)}</p>
            <p className="truncate text-xs text-fg-subtle">{lines.length} producto{lines.length === 1 ? "" : "s"}{showIva ? ` · con IVA ${ivaPct}%` : " · sin IVA"}{t.margin !== null ? ` · ganancia ${Math.round(t.margin * 100)}%` : ""}</p>
          </div>
          <label className="hidden items-center gap-2 text-xs text-fg-muted sm:flex" title="Los precios que pusiste quedan guardados en la Lista de precios (y los productos nuevos se agregan)">
            <input type="checkbox" checked={updatePrices} onChange={(e) => setUpdatePrices(e.target.checked)} /> Guardar estos precios en la lista
          </label>
          <Button onClick={save} disabled={saving} className="h-11 px-6">{saving ? <Loader2 className="animate-spin" /> : <Save />} {initial ? "Guardar cambios" : "Guardar presupuesto"}</Button>
        </div>
      </div>
    </div>
  );
}

function Totals({ t, showIva, ivaPct }: { t: ReturnType<typeof quoteTotals>; showIva: boolean; ivaPct: string }) {
  return (
    <div className="rounded-xl border border-card-border bg-surface p-4 text-sm">
      <div className="flex justify-between"><span className="text-fg-muted">Subtotal</span><span className="tabular-nums">{formatMoney(t.subtotal)}</span></div>
      {showIva && <div className="flex justify-between"><span className="text-fg-muted">IVA {ivaPct}%</span><span className="tabular-nums">{formatMoney(t.iva)}</span></div>}
      <div className="mt-1 flex justify-between border-t border-border pt-1 text-base font-semibold"><span>Total</span><span className="tabular-nums">{formatMoney(t.total)}</span></div>
      {t.cost !== null && (
        <div className="mt-2 rounded-lg bg-field px-3 py-2 text-xs text-fg-muted">
          Costo {formatMoney(t.cost)} · ganancia <b className={cn(t.margin !== null && t.margin < 0.1 ? "text-danger" : "text-accent")}>{t.margin !== null ? `${Math.round(t.margin * 100)}%` : "—"}</b> (de los renglones con costo) · solo lo ves vos
        </div>
      )}
    </div>
  );
}

function Section({ n, title, action, children }: { n: number; title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-card-border bg-surface p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold"><span className="grid size-6 place-items-center rounded-full bg-primary text-xs text-primary-fg">{n}</span>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
function F({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return <label className={cn("grid gap-1 text-xs font-medium text-fg-muted", className)}>{label}{children}</label>;
}
function Mini({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="grid gap-0.5 text-[11px] text-fg-subtle">{label}{children}</label>;
}

function BulkPct({ onApply }: { onApply: (p: number) => void }) {
  const [v, setV] = React.useState("");
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-card-border px-2 py-1 text-xs text-fg-muted">
      <Percent className="size-3.5" /> Ajustar todos
      <input value={v} onChange={(e) => setV(e.target.value)} placeholder="+10" className="w-14 rounded-md bg-field px-1.5 py-0.5 text-right text-fg outline-none" inputMode="decimal" />
      <button type="button" className="rounded-md px-1.5 py-0.5 font-medium text-fg hover:bg-field" onClick={() => { const p = Number(v.replace(",", ".")); if (Number.isFinite(p) && p !== 0) { onApply(p); setV(""); toast.success(`Precios ${p > 0 ? "subidos" : "bajados"} ${Math.abs(p)}%`); } }}>Aplicar</button>
    </span>
  );
}

function RecipientPicker({ recipients, onPick }: { recipients: Recipient[]; onPick: (r: Recipient) => void }) {
  const [q, setQ] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const t = fold(q.trim());
  const hits = t.length < 2 ? [] : recipients.filter((r) => fold(`${r.name} ${r.address ?? ""} ${r.cuit ?? ""}`).includes(t)).slice(0, 8);
  return (
    <div className="relative">
      <UserRound className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
      <Input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} placeholder="Buscar un cliente u hospital guardado…" className="pl-9" />
      {open && hits.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-auto rounded-xl border border-card-border bg-surface-solid shadow-xl">
          {hits.map((r) => (
            <li key={r.key}><button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(r); setQ(""); setOpen(false); }} className="block w-full px-3 py-2 text-left hover:bg-field">
              <span className="block text-sm font-medium">{r.name}</span>
              <span className="block truncate text-xs text-fg-subtle">{[r.address, r.cuit].filter(Boolean).join(" · ") || "Sin datos"}</span>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ProductPicker({ onPick }: { onPick: (h: ProductHit) => void }) {
  const [q, setQ] = React.useState("");
  const [hits, setHits] = React.useState<ProductHit[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    const v = q.trim();
    if (v.length < 2) return;
    const id = setTimeout(async () => {
      setBusy(true);
      const r = await searchQuoteProducts(v).catch(() => []);
      setBusy(false);
      setHits(r);
    }, 250);
    return () => clearTimeout(id);
  }, [q]);
  const shown = q.trim().length >= 2 ? hits : [];
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
      <Input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="Buscar producto: lavandina, toallas, bolsa mortuoria…" className="h-11 pl-9 text-[15px]" />
      {busy && <Loader2 className="absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-fg-subtle" />}
      {open && shown.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-96 overflow-auto rounded-xl border border-card-border bg-surface-solid shadow-xl">
          {shown.map((h) => (
            <li key={h.key}><button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(h); setQ(""); setOpen(false); }} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-field">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{h.name}</span>
                <span className="block truncate text-xs text-fg-subtle">{[h.detail, h.source, h.when ? `cotizado el ${h.when.split("-").reverse().join("/")}` : null].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-sm font-semibold tabular-nums">{h.price !== null ? formatMoney(h.price) : <span className="text-fg-subtle">sin precio</span>}</span>
                {h.cost !== null && <span className="block text-[11px] text-fg-subtle tabular-nums">costo {formatMoney(h.cost)}</span>}
              </span>
            </button></li>
          ))}
        </ul>
      )}
      {open && q.trim().length >= 2 && !busy && !shown.length && <p className="mt-1 text-xs text-fg-subtle">No está en la lista: agregá un renglón en blanco y escribilo.</p>}
    </div>
  );
}

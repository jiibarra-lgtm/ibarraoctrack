"use client";
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Input } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { extraCost, type LabelPrefs, type ProfitRules } from "@/lib/ml/prefs";
import { requestTestPrint, saveLabelPrefs, saveProfitRules } from "./actions";

function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="flex w-fit flex-wrap rounded-lg bg-field p-0.5">
      {options.map(([v, l]) => (
        <button key={v} type="button" onClick={() => onChange(v)} className={cn("rounded-md px-3 py-1.5 text-xs font-medium", value === v ? "bg-primary text-primary-fg" : "text-fg-muted hover:text-fg")}>{l}</button>
      ))}
    </div>
  );
}
function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 accent-white" />
      <span><span className="block text-sm">{label}</span>{hint && <span className="block text-xs text-fg-subtle">{hint}</span>}</span>
    </label>
  );
}
function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-2 border-t border-border py-3 first:border-0 first:pt-0 sm:grid-cols-[220px_1fr] sm:items-center">
      <div><p className="text-sm font-medium">{label}</p>{hint && <p className="text-xs text-fg-subtle">{hint}</p>}</div>
      <div>{children}</div>
    </div>
  );
}
function Num({ value, onChange, suffix, prefix }: { value: number; onChange: (v: number) => void; suffix?: string; prefix?: string }) {
  const [t, setT] = React.useState(String(value).replace(".", ","));
  return (
    <div className="relative w-40">
      {prefix && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-fg-subtle">{prefix}</span>}
      <Input value={t} inputMode="decimal" className={cn("h-9 tabular", prefix && "pl-6", suffix && "pr-8")}
        onChange={(e) => { setT(e.target.value); const n = Number(e.target.value.replace(/\./g, "").replace(",", ".")); onChange(Number.isFinite(n) && n >= 0 ? n : 0); }} />
      {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-fg-subtle">{suffix}</span>}
    </div>
  );
}

type Agent = { created_at: string; last_seen_at: string | null; last_printed_at: string | null; printed_total: number; pc: string | null } | null;
const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 2 ? "recién" : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} días`;
};

/** Agente de impresión: estado y botón para bajar el instalador de Windows. */
function PrinterAgent({ agent, canEdit }: { agent: Agent; canEdit: boolean }) {
  const [busy, setBusy] = React.useState(false);
  const [now] = React.useState(() => Date.now());
  const alive = agent?.last_seen_at && now - Date.parse(agent.last_seen_at) < 15 * 60_000;
  const [testing, setTesting] = React.useState(false);
  const test = async () => {
    setTesting(true);
    const r = await requestTestPrint().catch(() => ({ ok: false as const, error: "No se pudo pedir" }));
    setTesting(false);
    if (r.ok) toast.success("Listo: la hoja de prueba sale en la próxima revisión del programa (hasta 1 minuto)");
    else toast.error(r.error);
  };
  const get = () => {
    if (agent && !window.confirm("Si bajás el programa de nuevo, el de la otra PC deja de andar (hay que instalarlo de nuevo ahí). ¿Seguimos?")) return;
    setBusy(true);
    const a = document.createElement("a");
    a.href = "/api/ml/etiquetas/agente/descarga"; a.download = "Instalar etiquetas ML.exe";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => { setBusy(false); toast.success("Programa descargado: abrilo en la PC de las etiquetas"); }, 2500);
  };
  return (
    <div className="space-y-2 text-sm">
      {agent?.last_seen_at ? (
        <p className="flex flex-wrap items-center gap-2">
          <span className={cn("inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium", alive ? "bg-accent-soft text-accent" : "bg-warn-soft text-warn")}>
            <span className={cn("size-1.5 rounded-full", alive ? "bg-accent" : "bg-warn")} />{alive ? "Andando" : "Sin señal"}
          </span>
          <span className="text-fg-muted">{agent.pc ? `${agent.pc} · ` : ""}revisó {ago(agent.last_seen_at)}{agent.last_printed_at ? ` · última impresión ${ago(agent.last_printed_at)}` : ""} · {agent.printed_total} impresas</span>
        </p>
      ) : agent ? <p className="text-fg-muted">Instalador generado {ago(agent.created_at)}, todavía no se conectó ninguna PC.</p> : null}
      <div className="flex flex-wrap gap-2">
        {canEdit && agent?.last_seen_at && <Button type="button" size="sm" loading={testing} onClick={test}>Imprimir hoja de prueba</Button>}
        {canEdit && <Button type="button" variant="secondary" size="sm" loading={busy} onClick={get}>{agent ? "Bajar programa de nuevo" : "Bajar programa para Windows"}</Button>}
      </div>
      <ol className="list-decimal space-y-0.5 pl-4 text-xs text-fg-muted">
        <li>Abrí <b>Instalar etiquetas ML.exe</b> en la PC que tiene la impresora (anda en Windows 7 en adelante; si Windows avisa, “Más información” → “Ejecutar de todas formas”). Al terminar te muestra un cartel de “Listo”.</li>
        <li>Imprime en la <b>impresora predeterminada</b> de Windows, con el diseño de hoja de acá abajo.</li>
        <li>Si en esa PC usabas Chrome con la pestaña de etiquetas, cerrala: si no, salen dos veces.</li>
      </ol>
    </div>
  );
}

export function LabelSettings({ initial, canEdit, agent = null }: { initial: LabelPrefs; canEdit: boolean; agent?: Agent }) {
  const [p, setP] = React.useState(initial);
  const [busy, setBusy] = React.useState(false);
  const set = <K extends keyof LabelPrefs>(k: K, v: LabelPrefs[K]) => setP({ ...p, [k]: v });
  const go = async () => { setBusy(true); const r = await saveLabelPrefs(p); setBusy(false); if (r.ok) toast.success("Etiquetas guardadas"); else toast.error(r.error); };
  return (
    <Card id="etiquetas">
      <CardHeader title="Etiquetas" description="Qué imprime el botón «Etiquetas» y la impresión automática, y qué lleva la hoja de cada venta." />
      <CardBody>
        <Row label="Qué ventas" hint="Siempre sólo las listas para despachar (sin Full).">
          <Seg value={p.scope} onChange={(v) => set("scope", v)} options={[["pendientes", "Todo lo pendiente"], ["hoy", "Sólo ventas de hoy"]]} />
        </Row>
        <Row label="Tipos de envío">
          <div className="space-y-2">
            <Check checked={p.flex} onChange={(v) => set("flex", v)} label="Flex" hint="Envíos que entregás vos" />
            <Check checked={p.colecta} onChange={(v) => set("colecta", v)} label="Colecta y correo" hint="Los que retira Mercado Libre o llevás a un punto" />
          </div>
        </Row>
        <Row label="Reimpresiones">
          <Check checked={p.onlyNew} onChange={(v) => set("onlyNew", v)} label="Sólo las que todavía no imprimí" hint="Si lo destildás, vuelve a traer las ya impresas" />
        </Row>
        <Row label="Formato">
          <Seg value={p.format} onChange={(v) => set("format", v)} options={[["pdf", "PDF (impresora común)"], ["zpl", "Zebra (térmica)"]]} />
        </Row>
        <Row label="Hoja" hint="Tamaño del papel y orden en que salen.">
          <div className="space-y-2">
            <Seg value={p.paper} onChange={(v) => set("paper", v)} options={[["a4", "A4"], ["carta", "Carta"]]} />
            <Seg value={p.sortBy} onChange={(v) => set("sortBy", v)} options={[["limite", "Primero lo que vence antes"], ["producto", "Agrupadas por producto"]]} />
          </div>
        </Row>
        <Row label="Contenido del paquete" hint="Arriba de todo, para armar el pedido sin equivocarte.">
          <div className="space-y-2">
            <Check checked={p.content} onChange={(v) => set("content", v)} label="Mostrar qué va en el paquete" />
            {p.content && (
              <div className="ml-6 space-y-2 border-l border-border pl-3">
                <Check checked={p.bigText} onChange={(v) => set("bigText", v)} label="Letra extra grande" hint="Para leerlo de lejos en el depósito" />
                <Check checked={p.showSku} onChange={(v) => set("showSku", v)} label="Variante y SKU" />
                <Check checked={p.showBuyer} onChange={(v) => set("showBuyer", v)} label="Comprador y número de venta" />
              </div>
            )}
            <label className="block text-xs text-fg-muted">Aviso grande en todas las hojas (opcional)
              <input value={p.banner} maxLength={40} onChange={(e) => set("banner", e.target.value)} placeholder="Ej.: FRÁGIL · NO APILAR · ESTE LADO ARRIBA" className="mt-1 block w-full rounded-lg border border-card-border bg-field px-3 py-2 text-sm text-fg" />
            </label>
          </div>
        </Row>
        <Row label="Tarjeta de agradecimiento" hint="Para recortar y meter en la caja.">
          <div className="space-y-2">
            <Check checked={p.card} onChange={(v) => set("card", v)} label="Imprimir tarjeta" />
            {p.card && (
              <div className="ml-6 space-y-2 border-l border-border pl-3">
                <Seg value={p.cardMode} onChange={(v) => set("cardMode", v)} options={[["misma", "En la misma hoja"], ["aparte", "En hoja aparte (6 por hoja)"]]} />
                <Check checked={p.logo} onChange={(v) => set("logo", v)} label="Con el logo de Ibarra" />
                <Check checked={p.cardRate} onChange={(v) => set("cardRate", v)} label="Pedir que califiquen la compra" />
                <Check checked={p.cardQr} onChange={(v) => set("cardQr", v)} label="QR para calificar" hint="Lleva a Mis compras de Mercado Libre" />
                <label className="block text-xs text-fg-muted">Título
                  <input value={p.cardTitle} maxLength={60} onChange={(e) => set("cardTitle", e.target.value)} className="mt-1 block w-full rounded-lg border border-card-border bg-field px-3 py-2 text-sm text-fg" />
                </label>
                <label className="block text-xs text-fg-muted">Mensaje (si lo dejás vacío va el de siempre)
                  <textarea value={p.cardMsg} maxLength={280} onChange={(e) => set("cardMsg", e.target.value)} rows={3} placeholder="Ej.: ¡Gracias por elegirnos! Cualquier consulta escribinos por la mensajería de la compra." className="mt-1 block w-full rounded-lg border border-card-border bg-field px-3 py-2 text-sm text-fg" />
                </label>
                <p className="text-[11px] text-fg-subtle">No pongas teléfono, WhatsApp ni web para comprar por fuera: Mercado Libre lo prohíbe.</p>
              </div>
            )}
          </div>
        </Row>
        <Row label="Impresora sin Chrome" hint="Un programita en la PC del depósito que imprime solo cada venta. Arranca al prender la PC; no hay que abrir nada.">
          <PrinterAgent agent={agent} canEdit={canEdit} />
        </Row>
        <Row label="Impresión automática" hint="Cada cuánto revisa y en qué horario (vale para el programita y para la pestaña de Chrome).">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-fg-muted">Revisar cada</span>
            <select value={p.every} onChange={(e) => set("every", Number(e.target.value))} className="h-9 rounded-lg border border-card-border bg-field px-2">{[1, 2, 5, 10].map((n) => <option key={n} value={n}>{n} min</option>)}</select>
            <span className="text-fg-muted">de</span>
            <select value={p.hoursFrom} onChange={(e) => set("hoursFrom", Number(e.target.value))} className="h-9 rounded-lg border border-card-border bg-field px-2">{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h} hs</option>)}</select>
            <span className="text-fg-muted">a</span>
            <select value={p.hoursTo} onChange={(e) => set("hoursTo", Number(e.target.value))} className="h-9 rounded-lg border border-card-border bg-field px-2">{Array.from({ length: 24 }, (_, h) => h + 1).map((h) => <option key={h} value={h}>{h} hs</option>)}</select>
          </div>
          <div className="mt-2 flex flex-wrap gap-3 text-xs">
            <a href="/imprimir/etiquetas?vista=1" target="_blank" rel="noreferrer" className="font-medium text-brand hover:underline">Ver cómo queda la hoja</a>
            <a href="/imprimir/etiquetas?auto=1" target="_blank" rel="noreferrer" className="font-medium text-brand hover:underline">Abrir impresión automática en Chrome</a>
          </div>
        </Row>
        {canEdit && <div className="pt-3"><Button onClick={go} loading={busy}>Guardar</Button></div>}
      </CardBody>
    </Card>
  );
}

const money = (n: number) => new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(n);

export function ProfitSettings({ initial, canEdit }: { initial: ProfitRules; canEdit: boolean }) {
  const [r, setR] = React.useState(initial);
  const [busy, setBusy] = React.useState(false);
  const set = <K extends keyof ProfitRules>(k: K, v: ProfitRules[K]) => setR({ ...r, [k]: v });
  const go = async () => { setBusy(true); const x = await saveProfitRules(r); setBusy(false); if (x.ok) toast.success("Reglas guardadas: Stats ya calcula con estos números"); else toast.error(x.error); };
  // ejemplo: venta de $100.000, 2 unidades, comisión 14 %
  const ex = { total: 100000, units: 2, fee: 14000, cost: 50000, ship: r.shipMode === "ninguno" ? 0 : r.shipMode === "fijo" ? r.shipFixed : 6500 };
  const extra = extraCost(r, ex.total, ex.units);
  const gain = ex.total - ex.fee - ex.cost - ex.ship - extra;
  return (
    <Card id="rentabilidad">
      <CardHeader title="Reglas de rentabilidad" description="Cómo se calcula la ganancia real de cada venta y publicación en Stats: con tus costos, no con un promedio." />
      <CardBody>
        <Row label="Envío a tu cargo" hint="Lo que pagás vos cuando el envío es gratis para el comprador">
          <div className="flex flex-wrap items-center gap-3">
            <Seg value={r.shipMode} onChange={(v) => set("shipMode", v)} options={[["estimado", "Según la publicación"], ["fijo", "Monto fijo"], ["ninguno", "No descontar"]]} />
            {r.shipMode === "fijo" && <Num value={r.shipFixed} onChange={(v) => set("shipFixed", v)} prefix="$" />}
          </div>
        </Row>
        <Row label="Costo de cobro" hint="Si tenés un cargo aparte por cobrar (además de la comisión de ML)"><Num value={r.paymentPct} onChange={(v) => set("paymentPct", v)} suffix="%" /></Row>
        <Row label="Impuestos sobre la venta" hint="Ingresos brutos, débitos y créditos, retenciones…"><Num value={r.taxesPct} onChange={(v) => set("taxesPct", v)} suffix="%" /></Row>
        <Row label="Costo fijo por venta" hint="Embalaje, etiqueta, traslado…"><Num value={r.perSale} onChange={(v) => set("perSale", v)} prefix="$" /></Row>
        <Row label="Costo fijo por unidad" hint="Bolsa, caja o lo que lleve cada unidad"><Num value={r.perUnit} onChange={(v) => set("perUnit", v)} prefix="$" /></Row>
        <Row label="Publicidad">
          <Check checked={r.adsInProfit} onChange={(v) => set("adsInProfit", v)} label="Descontar la publicidad en la ganancia" hint="Product Ads del período" />
        </Row>
        <div className="mt-2 rounded-lg border border-border bg-field/40 px-4 py-3 text-xs">
          <p className="mb-1.5 font-medium text-fg-muted">Ejemplo: venta de {money(ex.total)} (2 unidades, costo {money(ex.cost)})</p>
          <div className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-0.5 tabular">
            <span className="text-fg-subtle">Comisión de ML (ej. 14 %)</span><span>−{money(ex.fee)}</span>
            <span className="text-fg-subtle">Costo de los productos</span><span>−{money(ex.cost)}</span>
            <span className="text-fg-subtle">Envío a tu cargo{r.shipMode === "estimado" ? " (ej.)" : ""}</span><span>−{money(ex.ship)}</span>
            <span className="text-fg-subtle">Costos adicionales</span><span>−{money(extra)}</span>
            <span className="border-t border-border pt-1 font-semibold">Ganancia</span><span className={cn("border-t border-border pt-1 font-semibold", gain < 0 ? "text-danger" : "text-accent")}>{money(gain)}</span>
          </div>
        </div>
        {canEdit && <div className="pt-4"><Button onClick={go} loading={busy}>Guardar reglas</Button></div>}
      </CardBody>
    </Card>
  );
}

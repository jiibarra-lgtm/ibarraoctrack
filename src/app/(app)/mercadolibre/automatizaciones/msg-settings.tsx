"use client";
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { MsgPrefs } from "@/lib/ml/messages";
import { mlSaveMsgPrefs } from "../pro-actions";

function Toggle({ on, set, label, hint }: { on: boolean; set: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="mt-0.5 size-4" />
      <span><span className="block text-sm font-medium">{label}</span>{hint && <span className="block text-xs text-fg-subtle">{hint}</span>}</span>
    </label>
  );
}
function Text({ value, set, label, vars }: { value: string; set: (v: string) => void; label: string; vars: string }) {
  return (
    <label className="block text-xs text-fg-muted">{label} <span className="text-fg-subtle">({value.length}/350 · podés usar {vars})</span>
      <textarea value={value} maxLength={350} rows={3} onChange={(e) => set(e.target.value)} className="mt-1 block w-full rounded-lg border border-card-border bg-field px-3 py-2 text-sm text-fg" />
    </label>
  );
}

export function MsgSettings({ initial, canEdit }: { initial: MsgPrefs; canEdit: boolean }) {
  const [p, setP] = React.useState(initial);
  const [busy, setBusy] = React.useState(false);
  const set = <K extends keyof MsgPrefs>(k: K, v: MsgPrefs[K]) => setP((x) => ({ ...x, [k]: v }));
  const save = async () => { setBusy(true); const r = await mlSaveMsgPrefs(p); setBusy(false); if (r.ok) toast.success("Mensajes automáticos guardados"); else toast.error(r.error); };
  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <p className="text-sm font-semibold">Cuando comprás</p>
        <Toggle on={p.buyInvoice} set={(v) => set("buyInvoice", v)} label="Pedirle al vendedor la Factura A apenas comprás" hint="Le escribe por la mensajería de la compra con el producto. Si la factura llega, no le escribe más." />
        {p.buyInvoice && (
          <div className="ml-6 space-y-3 border-l border-border pl-3">
            <Text value={p.buyText} set={(v) => set("buyText", v)} label="Mensaje al comprar" vars="{producto}" />
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-fg-muted">Si no llega, recordarle cada</span>
              <select value={p.remindDays} onChange={(e) => set("remindDays", Number(e.target.value))} className="h-9 rounded-lg border border-card-border bg-field px-2">{[1, 2, 3, 5, 7].map((n) => <option key={n} value={n}>{n} día{n === 1 ? "" : "s"}</option>)}</select>
              <span className="text-fg-muted">hasta</span>
              <select value={p.maxReminders} onChange={(e) => set("maxReminders", Number(e.target.value))} className="h-9 rounded-lg border border-card-border bg-field px-2">{[0, 1, 2, 3, 5].map((n) => <option key={n} value={n}>{n} vez{n === 1 ? "" : "es"}</option>)}</select>
            </div>
            <Text value={p.remindText} set={(v) => set("remindText", v)} label="Recordatorio" vars="{producto}" />
            <Text value={p.fixText} set={(v) => set("fixText", v)} label="Si te hace factura B o C (se manda una sola vez)" vars="{producto} {letra}" />
          </div>
        )}
      </section>

      <section className="space-y-3 border-t border-border pt-4">
        <p className="text-sm font-semibold">Cuando vendés</p>
        <Toggle on={p.saleMsg} set={(v) => set("saleMsg", v)} label="Mensaje al comprador apenas te compra"
          hint="Mercado Libre deja que el vendedor empiece la conversación con 1 solo mensaje por venta, de hasta 350 letras, y antes de que se entregue." />
        {p.saleMsg && <div className="ml-6 border-l border-border pl-3"><Text value={p.saleText} set={(v) => set("saleText", v)} label="Mensaje" vars="{nombre} {producto}" /></div>}
        <Toggle on={p.offHours} set={(v) => set("offHours", v)} label="Responder los mensajes que llegan fuera de horario"
          hint="Usa el horario de atención de esta pantalla. Contesta una vez cada 12 horas por conversación." />
        {p.offHours && <div className="ml-6 border-l border-border pl-3"><Text value={p.offHoursText} set={(v) => set("offHoursText", v)} label="Respuesta" vars="—" /></div>}
        <p className="text-[11px] text-fg-subtle">No pongas teléfono, WhatsApp, links ni mails: Mercado Libre bloquea esos mensajes.</p>
      </section>
      {canEdit && <Button onClick={save} loading={busy}>Guardar</Button>}
    </div>
  );
}

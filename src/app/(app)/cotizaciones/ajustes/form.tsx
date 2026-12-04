"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/primitives";
import { safeAction } from "@/lib/safe-action";
import { saveQuoteSettings } from "../actions";

export function QuoteSettingsForm({ initial, canEdit }: { initial: { valid_days: number; iva_pct: number; payment_terms: string; delivery_terms: string; footer: string }; canEdit: boolean }) {
  const router = useRouter();
  const [f, setF] = React.useState({ ...initial, valid_days: String(initial.valid_days), iva_pct: String(initial.iva_pct) });
  const [busy, setBusy] = React.useState(false);
  const L = "grid gap-1 text-sm font-medium";
  return (
    <form className="grid max-w-2xl gap-4 rounded-2xl border border-card-border bg-surface p-5" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      const r = await safeAction(() => saveQuoteSettings({ ...f, valid_days: Number(f.valid_days), iva_pct: Number(f.iva_pct.replace(",", ".")) }));
      setBusy(false);
      if (!r.ok) { if (r.error) toast.error(r.error); return; }
      toast.success("Guardado"); router.refresh();
    }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={L}>Validez (días)<Input value={f.valid_days} onChange={(e) => setF({ ...f, valid_days: e.target.value })} inputMode="numeric" disabled={!canEdit} /></label>
        <label className={L}>IVA (%)<Input value={f.iva_pct} onChange={(e) => setF({ ...f, iva_pct: e.target.value })} inputMode="decimal" disabled={!canEdit} /></label>
      </div>
      <label className={L}>Forma de pago<Input value={f.payment_terms} onChange={(e) => setF({ ...f, payment_terms: e.target.value })} disabled={!canEdit} /></label>
      <label className={L}>Entrega<Input value={f.delivery_terms} onChange={(e) => setF({ ...f, delivery_terms: e.target.value })} disabled={!canEdit} /></label>
      <label className={L}>Texto al pie<Textarea rows={3} value={f.footer} onChange={(e) => setF({ ...f, footer: e.target.value })} disabled={!canEdit} /></label>
      {canEdit && <div><Button type="submit" loading={busy}>Guardar</Button></div>}
    </form>
  );
}

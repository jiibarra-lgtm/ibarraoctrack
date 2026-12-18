"use client";
import * as React from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { setTenderStatus } from "./actions";

export const TENDER_STATUS = {
  "": { label: "Sin hacer", tone: "border-card-border bg-field text-fg-muted" },
  preparando: { label: "Preparando", tone: "border-warn/40 bg-warn-soft text-warn" },
  presentada: { label: "Ya la hice", tone: "border-accent/40 bg-accent-soft text-accent" },
  no_participo: { label: "No me presento", tone: "border-card-border bg-surface-2 text-fg-subtle line-through" },
} as const;
type K = keyof typeof TENDER_STATUS;

/** Desplegable para marcar si la licitación ya se hizo. */
export function TenderStatusSelect({ id, value }: { id: string; value: string | null }) {
  const [v, setV] = React.useState<K>((value ?? "") as K);
  const [busy, setBusy] = React.useState(false);
  return (
    <select
      value={v} disabled={busy} aria-label="Estado de la licitación"
      onChange={async (e) => {
        const prev = v, next = e.target.value as K;
        setV(next); setBusy(true);
        const r = await setTenderStatus(id, next || null).catch(() => ({ ok: false as const, error: "No se pudo guardar" }));
        setBusy(false);
        if (!r.ok) { setV(prev); toast.error(r.error); }
      }}
      className={cn("h-8 w-full rounded-lg border px-2 text-xs font-medium", TENDER_STATUS[v].tone)}
    >
      {(Object.keys(TENDER_STATUS) as K[]).map((k) => <option key={k} value={k}>{TENDER_STATUS[k].label}</option>)}
    </select>
  );
}

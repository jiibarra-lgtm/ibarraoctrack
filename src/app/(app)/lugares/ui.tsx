"use client";
import * as React from "react";
import { toast } from "sonner";
import { Check, Copy, Eye, Link2, Loader2, NotebookPen, Share2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { savePlaceNote, createPortal, revokePortal } from "./actions";

/** Notas del lugar: se guardan solas al salir del cuadro. */
export function PlaceNotes({ slug, initial, canEdit }: { slug: string; initial: string; canEdit: boolean }) {
  const [v, setV] = React.useState(initial);
  const [saved, setSaved] = React.useState(initial);
  const [busy, setBusy] = React.useState(false);
  const save = async () => {
    if (v === saved) return;
    setBusy(true);
    const r = await savePlaceNote(slug, v);
    setBusy(false);
    if (!r.ok) return toast.error(r.error);
    setSaved(v);
    toast.success("Nota guardada");
  };
  return (
    <section className="rounded-2xl border border-card-border bg-surface p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><NotebookPen className="size-4 text-fg-muted" /> Notas del lugar</h2>
        <span className="text-[11px] text-fg-subtle">{busy ? "Guardando…" : v !== saved ? "Sin guardar" : saved ? "Guardado" : ""}</span>
      </div>
      <textarea value={v} onChange={(e) => setV(e.target.value)} onBlur={save} disabled={!canEdit} rows={3} maxLength={4000}
        placeholder="Ej.: entrar por Uspallata, preguntar por farmacia (Marta, int. 245). Reciben de 8 a 12."
        className="w-full resize-y rounded-xl border border-card-border bg-field p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
    </section>
  );
}

/** Link privado para el hospital: ve sus órdenes y remitos sin entrar al sistema. */
export function PortalBox({ slug, portal, canEdit }: { slug: string; portal: { token: string; views: number; last_view_at: string | null } | null; canEdit: boolean }) {
  const [token, setToken] = React.useState(portal?.token ?? null);
  const [busy, setBusy] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const url = token ? `${typeof window === "undefined" ? "" : window.location.origin}/p/${token}` : "";
  const create = async () => {
    setBusy(true);
    const r = await createPortal(slug);
    setBusy(false);
    if (!r.ok) return toast.error(r.error);
    setToken(r.token);
  };
  const revoke = async () => {
    setBusy(true);
    const r = await revokePortal(slug);
    setBusy(false);
    if (!r.ok) return toast.error(r.error);
    setToken(null);
    toast.success("Link desactivado: el que lo tenga ya no puede entrar");
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { toast.error("No se pudo copiar"); }
  };
  return (
    <section className="rounded-2xl border border-card-border bg-surface p-4">
      <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold"><Share2 className="size-4 text-fg-muted" /> Link para el hospital</h2>
      <p className="mb-3 text-xs text-fg-subtle">Ven el estado de sus órdenes y bajan sus remitos, sin usuario. No ven precios de costo ni nada de otros lugares.</p>
      {token ? (
        <div className="space-y-2">
          <div className="flex gap-2">
            <input readOnly value={url} onFocus={(e) => e.target.select()} className="h-9 min-w-0 flex-1 rounded-xl border border-card-border bg-field px-3 font-mono text-xs" />
            <Button size="sm" variant="secondary" onClick={copy}>{copied ? <Check /> : <Copy />} {copied ? "Copiado" : "Copiar"}</Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-subtle">
            <span className="inline-flex items-center gap-1"><Eye className="size-3.5" /> {portal?.views ? `Abierto ${portal.views} ${portal.views === 1 ? "vez" : "veces"}` : "Todavía no lo abrieron"}</span>
            <span className="flex gap-3">
              <a href={url} target="_blank" rel="noreferrer" className="hover:text-fg">Ver como el hospital</a>
              {canEdit && <button type="button" onClick={revoke} disabled={busy} className="inline-flex items-center gap-1 hover:text-danger"><Trash2 className="size-3.5" /> Desactivar</button>}
            </span>
          </div>
        </div>
      ) : canEdit ? (
        <Button size="sm" onClick={create} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Link2 />} Crear link</Button>
      ) : <p className="text-xs text-fg-subtle">Sin link creado.</p>}
    </section>
  );
}

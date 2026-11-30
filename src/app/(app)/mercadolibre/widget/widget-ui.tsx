"use client";
import * as React from "react";
import { Check, Copy, KeyRound, Smartphone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createWidgetScript, revokeWidgetDevice } from "./actions";

export type WidgetDevice = { id: string; name: string; created_at: string; last_used_at: string | null };

const when = (iso: string) => new Date(iso).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function WidgetSetup({ devices, isAdmin }: { devices: WidgetDevice[]; isAdmin: boolean }) {
  const [script, setScript] = React.useState<string | null>(null);
  const [name, setName] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [confirm, setConfirm] = React.useState<string | null>(null);
  const ref = React.useRef<HTMLTextAreaElement>(null);

  const gen = async () => {
    setBusy(true); setErr(null);
    const r = await createWidgetScript(name);
    setBusy(false);
    if (r.error) setErr(r.error); else { setScript(r.script ?? null); setName(""); }
  };
  const copy = async () => {
    if (!script) return;
    try { await navigator.clipboard.writeText(script); }
    catch { ref.current?.select(); document.execCommand?.("copy"); }
    setCopied(true); window.setTimeout(() => setCopied(false), 2500);
  };
  const revoke = async (id: string) => {
    setConfirm(null);
    const r = await revokeWidgetDevice(id);
    if (!r.ok) setErr(r.error ?? "No se pudo quitar.");
  };

  return (
    <div className="space-y-4">
      {devices.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-fg-subtle">Dispositivos con el widget</p>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-3 py-2">
                <Smartphone className="size-4 shrink-0 text-fg-muted" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{d.name}</p>
                  <p className="text-xs text-fg-subtle">{d.last_used_at ? `Última lectura ${when(d.last_used_at)}` : "Todavía no se usó"}</p>
                </div>
                {isAdmin && (confirm === d.id ? (
                  <span className="flex shrink-0 items-center gap-1.5">
                    <Button size="sm" variant="danger" onClick={() => revoke(d.id)}>Quitar</Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>No</Button>
                  </span>
                ) : (
                  <button type="button" onClick={() => setConfirm(d.id)} className="rounded-md p-1.5 text-fg-subtle hover:bg-surface-2 hover:text-danger" aria-label={`Quitar ${d.name}`}><X className="size-4" /></button>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!script ? (
        isAdmin ? (
          <div>
            <div className="flex flex-wrap gap-2">
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder={devices.length ? "Nombre (ej. iPhone de Juani)" : "Nombre del dispositivo (opcional)"}
                className="h-9 min-w-0 flex-1 rounded-lg border border-card-border bg-field px-3 text-sm" />
              <Button onClick={gen} loading={busy}><KeyRound className="size-4" /> {devices.length ? "Agregar otro dispositivo" : "Generar el script del widget"}</Button>
            </div>
            <p className="mt-2 text-xs text-fg-subtle">Cada dispositivo tiene su propio script: generar uno nuevo no afecta a los que ya tenés.</p>
          </div>
        ) : <p className="text-xs text-fg-subtle">Pedile a un administrador que genere el script para tu dispositivo.</p>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={copy}>{copied ? <Check className="size-4" /> : <Copy className="size-4" />} {copied ? "Copiado" : "Copiar script"}</Button>
            <Button variant="ghost" onClick={() => setScript(null)}>Listo</Button>
            <span className="text-xs text-fg-subtle">Es para un solo dispositivo y tiene su clave adentro: no lo compartas.</span>
          </div>
          <textarea ref={ref} readOnly value={script} rows={10} className="w-full rounded-lg border border-border p-3 font-mono text-[11px] leading-relaxed" onFocus={(e) => e.currentTarget.select()} />
        </div>
      )}
      {err && <p className="text-sm text-danger">{err}</p>}
    </div>
  );
}

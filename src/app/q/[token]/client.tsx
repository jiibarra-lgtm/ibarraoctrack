"use client";
import * as React from "react";
import { Check, Download, Loader2, X } from "lucide-react";
import { decideQuote } from "./actions";

/** Achica la hoja (carta) para que entre en el celular; al imprimir sale a tamaño real. */
export function FitSheet({ children }: { children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [k, setK] = React.useState(1);
  React.useEffect(() => {
    const fit = () => setK(Math.min(1, ((ref.current?.clientWidth ?? 816) - 16) / 816));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return (
    <div ref={ref} className="mx-auto max-w-[850px] px-2 pb-10">
      <div className="fit-sheet mx-auto overflow-hidden rounded-lg bg-white shadow-xl" style={{ width: 816 * k, height: 1056 * k }}>
        <div style={{ transform: `scale(${k})`, transformOrigin: "top left", width: 816 }}>{children}</div>
      </div>
    </div>
  );
}

export function PublicDecision({ token, state, decidedAt }: { token: string; state: string; decidedAt: string | null }) {
  const [mode, setMode] = React.useState<null | "aceptado" | "rechazado">(null);
  const [name, setName] = React.useState("");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const final = done ?? (state === "aceptado" || state === "rechazado" || state === "vencido" ? state : null);
  const send = async () => {
    if (!mode) return;
    if (name.trim().length < 2) return setErr("Poné tu nombre");
    setBusy(true); setErr(null);
    const r = await decideQuote(token, mode, name.trim(), note.trim()).catch(() => ({ ok: false, error: "No se pudo enviar. Probá de nuevo." }) as { ok: boolean; status?: string; error?: string });
    setBusy(false);
    if (r.error) return setErr(r.error);
    setDone(r.status ?? mode);
  };
  return (
    <div className="mt-4 space-y-3">
      <button onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-full border border-black/15 bg-white px-4 py-2 text-sm font-medium"><Download className="size-4" /> Descargar PDF</button>
      {final ? (
        <p className={`rounded-xl px-4 py-3 text-sm font-medium ${final === "aceptado" ? "bg-emerald-100 text-emerald-900" : final === "vencido" ? "bg-amber-100 text-amber-900" : "bg-neutral-200 text-neutral-800"}`}>
          {final === "aceptado" ? `Presupuesto aceptado${decidedAt && !done ? ` el ${new Date(decidedAt).toLocaleDateString("es-AR")}` : ""}. ¡Gracias! Nos ponemos en contacto para coordinar la entrega.`
            : final === "vencido" ? "Este presupuesto venció. Pedinos uno actualizado." : "Recibimos tu respuesta. Gracias por avisarnos."}
        </p>
      ) : mode ? (
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-sm font-semibold">{mode === "aceptado" ? "Confirmar que aceptás el presupuesto" : "Avisar que no lo aceptás"}</p>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tu nombre y empresa" className="mt-3 h-11 w-full rounded-xl border border-black/15 px-3 text-[15px]" />
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder={mode === "aceptado" ? "Comentario (opcional): orden de compra, fecha de entrega…" : "¿Por qué? (opcional)"} className="mt-2 w-full rounded-xl border border-black/15 px-3 py-2 text-sm" />
          {err && <p className="mt-1 text-xs text-red-700">{err}</p>}
          <div className="mt-3 flex gap-2">
            <button onClick={send} disabled={busy} className={`inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold text-white ${mode === "aceptado" ? "bg-emerald-700" : "bg-neutral-800"}`}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Enviar</button>
            <button onClick={() => setMode(null)} className="h-11 rounded-full px-4 text-sm text-neutral-600">Cancelar</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setMode("aceptado")} className="inline-flex h-12 items-center gap-2 rounded-full bg-emerald-700 px-6 text-[15px] font-semibold text-white"><Check className="size-5" /> Aceptar presupuesto</button>
          <button onClick={() => setMode("rechazado")} className="inline-flex h-12 items-center gap-2 rounded-full border border-black/15 bg-white px-5 text-[15px] font-medium"><X className="size-5" /> No, gracias</button>
        </div>
      )}
    </div>
  );
}

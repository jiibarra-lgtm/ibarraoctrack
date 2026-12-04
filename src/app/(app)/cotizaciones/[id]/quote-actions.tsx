"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, Check, Copy, Copy as CopyIcon, ExternalLink, FileText, Pencil, Printer, RotateCcw, Send, Truck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { Input, Textarea } from "@/components/ui/primitives";
import { safeAction } from "@/lib/safe-action";
import type { QuoteShown } from "@/lib/quotes";
import { addQuoteNote, duplicateQuote, quoteToRemito, setQuoteStatus } from "../actions";

/** Botones del presupuesto: imprimir, mandar el link, marcar la respuesta, pasarlo a remito. */
export function QuoteActions({ id, status, link, canEdit, remitoDone }: { id: string; status: QuoteShown; link: string; canEdit: boolean; remitoDone: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [ask, setAsk] = React.useState<null | "aceptado" | "rechazado" | "anulado">(null);
  const [note, setNote] = React.useState("");
  const status_ = async (k: "borrador" | "enviado" | "aceptado" | "rechazado" | "anulado", msg: string, n?: string) => {
    setBusy(k);
    const r = await safeAction(() => setQuoteStatus(id, k, n));
    setBusy(null);
    if (!r.ok) { if (r.error) toast.error(r.error); return; }
    toast.success(msg); setAsk(null); setNote("");
    router.refresh();
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); toast.success("Link copiado: pegalo en el mail o WhatsApp del cliente"); } catch { toast.error("No se pudo copiar"); }
    if (status === "borrador" && canEdit) void status_("enviado", "Marcado como enviado");
  };
  const dup = async () => {
    setBusy("dup");
    const r = await safeAction(() => duplicateQuote(id));
    setBusy(null);
    if (!r.ok) { if (r.error) toast.error(r.error); return; }
    toast.success("Copia creada");
    router.push(`/cotizaciones/${(r as { id: string }).id}/editar`);
  };
  const remito = async () => {
    setBusy("rem");
    const r = await safeAction(() => quoteToRemito(id));
    setBusy(null);
    if (!r.ok) { if (r.error) toast.error(r.error); return; }
    router.push(`/remitos?borrador=${(r as { draftId: string }).draftId}`);
  };
  const open = status === "borrador" || status === "enviado" || status === "vencido";
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button asChild><a href={`/imprimir/cotizacion/${id}`} target="_blank" rel="noreferrer"><Printer /> Imprimir / PDF</a></Button>
        <Button variant="secondary" onClick={copy} loading={busy === "enviado"}><Copy /> Copiar link para el cliente</Button>
        <Button asChild variant="ghost"><a href={link} target="_blank" rel="noreferrer"><ExternalLink /> Verlo como el cliente</a></Button>
      </div>
      {canEdit && (
        <div className="mt-2 flex flex-wrap gap-2">
          {status === "borrador" && <Button variant="secondary" size="sm" loading={busy === "enviado"} onClick={() => status_("enviado", "Marcado como enviado")}><Send /> Lo mandé</Button>}
          {open && <Button variant="accent" size="sm" onClick={() => setAsk("aceptado")}><Check /> Lo aceptaron</Button>}
          {open && <Button variant="secondary" size="sm" onClick={() => setAsk("rechazado")}><X /> No lo aceptaron</Button>}
          {status === "aceptado" && <Button size="sm" loading={busy === "rem"} onClick={remito}><Truck /> {remitoDone ? "Hacer otro remito" : "Hacer el remito"}</Button>}
          {status !== "anulado" && <Button asChild variant="ghost" size="sm"><Link href={`/cotizaciones/${id}/editar`}><Pencil /> Cambiar</Link></Button>}
          <Button variant="ghost" size="sm" loading={busy === "dup"} onClick={dup}><CopyIcon /> Duplicar</Button>
          {(status === "aceptado" || status === "rechazado") && <Button variant="ghost" size="sm" loading={busy === "borrador"} onClick={() => status_("borrador", "Volvió a borrador")}><RotateCcw /> Reabrir</Button>}
          {status !== "anulado" && status !== "aceptado" && <Button variant="ghost" size="sm" className="text-fg-subtle" onClick={() => setAsk("anulado")}><Ban /> Anular</Button>}
        </div>
      )}

      <Dialog open={ask !== null} onOpenChange={(v) => { if (!v) setAsk(null); }}>
        <DialogContent title={ask === "aceptado" ? "¿Lo aceptaron?" : ask === "rechazado" ? "No lo aceptaron" : "Anular presupuesto"}
          description={ask === "aceptado" ? "Queda como aceptado. Después podés armar el remito desde acá." : ask === "rechazado" ? "Anotá el motivo: te sirve para ver por qué perdés (precio, plazo, marca…)." : "Deja de valer y el link del cliente se desactiva."}>
          {ask === "rechazado" ? (
            <div className="grid gap-2">
              <div className="flex flex-wrap gap-1.5">{["Precio alto", "Plazo de entrega", "Compraron a otro", "No hay presupuesto", "Sin respuesta"].map((x) => <button key={x} type="button" onClick={() => setNote(x)} className="rounded-full border border-card-border px-2.5 py-1 text-xs hover:bg-field">{x}</button>)}</div>
              <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Motivo (opcional)" />
            </div>
          ) : <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={ask === "aceptado" ? "Nota (opcional): ej. confirmó por teléfono" : "Motivo (opcional)"} />}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAsk(null)}>Cancelar</Button>
            <Button variant={ask === "aceptado" ? "accent" : ask === "anulado" ? "danger" : "default"} loading={busy === ask} onClick={() => ask && status_(ask, ask === "aceptado" ? "¡Aceptado!" : ask === "rechazado" ? "Anotado como no aceptado" : "Presupuesto anulado", note)}>
              {ask === "aceptado" ? <Check /> : ask === "rechazado" ? <X /> : <Ban />} Confirmar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function QuoteNote({ id }: { id: string }) {
  const router = useRouter();
  const [v, setV] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <form className="mt-4 flex gap-2" onSubmit={async (e) => {
      e.preventDefault();
      if (!v.trim()) return;
      setBusy(true);
      const r = await safeAction(() => addQuoteNote(id, v));
      setBusy(false);
      if (!r.ok) { if (r.error) toast.error(r.error); return; }
      setV(""); router.refresh();
    }}>
      <Input value={v} onChange={(e) => setV(e.target.value)} placeholder="Anotar algo (ej. llamé, pidió descuento)" className="h-9 flex-1 text-sm" />
      <Button size="sm" variant="secondary" loading={busy} type="submit"><FileText /> Anotar</Button>
    </form>
  );
}

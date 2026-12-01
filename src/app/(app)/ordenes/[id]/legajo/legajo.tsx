"use client";
import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertCircle, ArrowLeft, CheckCircle2, Download, FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RemitoSheet } from "@/components/remito/remito-sheet";
import type { RemitoSheetData } from "@/lib/remitos";
import { cn } from "@/lib/utils";

export type LegajoDoc = { id: string; title: string; type: string; section: string; order: number; mime: string; url: string | null };
export type LegajoRemito = { id: string; label: string; issued_at: string; sheet: RemitoSheetData; qrSvg: string | null; barcodeSvg: string | null; qrCaption: string | null };

type Part = { key: string; label: string; detail: string; kind: "remito" | "doc"; doc?: LegajoDoc; remito?: LegajoRemito };

const W = 612, H = 792; // carta en puntos
const latin1 = (s: string) => s.normalize("NFC").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, "-").replace(/→/g, "->").replace(/[^\x20-\x7e\xa0-\xff\n]/g, "");
const fdate = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "");

/**
 * Todo lo de una OC en un solo PDF: la orden, los remitos provisorios (como salen impresos),
 * los originales firmados, el PRD, la factura y el resto. Se arma en el navegador con lo último cargado.
 */
export function Legajo({ poId, number, place, issueDate, docs, remitos, has }: {
  poId: string; number: string; place: string; issueDate: string | null; docs: LegajoDoc[]; remitos: LegajoRemito[];
  has: { oc: boolean; prd: boolean; original: boolean; factura: boolean };
}) {
  const parts: Part[] = React.useMemo(() => {
    const p: Part[] = [];
    docs.filter((d) => d.order === 0).forEach((d) => p.push({ key: d.id, label: d.section, detail: d.title, kind: "doc", doc: d }));
    remitos.forEach((r) => p.push({ key: r.id, label: "Remito provisorio", detail: `N° ${r.label} · ${fdate(r.issued_at)}`, kind: "remito", remito: r }));
    docs.filter((d) => d.order > 0).forEach((d) => p.push({ key: d.id, label: d.section, detail: d.title, kind: "doc", doc: d }));
    return p;
  }, [docs, remitos]);
  const [off, setOff] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState<string | null>(null);
  const sheets = React.useRef<Record<string, HTMLDivElement | null>>({});

  const build = async () => {
    const chosen = parts.filter((p) => !off.has(p.key));
    if (!chosen.length) return toast.error("Elegí al menos un documento");
    setBusy("Preparando…");
    try {
      const [{ PDFDocument, StandardFonts, rgb }, { toJpeg }] = await Promise.all([import("pdf-lib"), import("html-to-image")]);
      const out = await PDFDocument.create();
      out.setTitle(`OC ${number} - ${place}`);
      const font = await out.embedFont(StandardFonts.Helvetica);
      const bold = await out.embedFont(StandardFonts.HelveticaBold);
      const skipped: string[] = [];

      // Carátula con el índice
      const cover = out.addPage([W, H]);
      cover.drawText(latin1(`Orden de compra ${number}`), { x: 56, y: H - 90, size: 20, font: bold });
      cover.drawText(latin1(place).slice(0, 80), { x: 56, y: H - 116, size: 12, font, color: rgb(0.3, 0.3, 0.3) });
      if (issueDate) cover.drawText(latin1(`Emitida el ${fdate(issueDate)}`), { x: 56, y: H - 134, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
      cover.drawText("Contenido", { x: 56, y: H - 180, size: 11, font: bold });
      const index: { label: string; page: number }[] = [];

      const addImage = async (bytes: ArrayBuffer, mime: string) => {
        let img;
        if (mime === "image/png") img = await out.embedPng(bytes);
        else if (mime === "image/jpeg" || mime === "image/jpg") img = await out.embedJpg(bytes);
        else { // webp u otros: se pasan a JPG con el navegador
          const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
          const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
          c.getContext("2d")!.drawImage(bmp, 0, 0);
          const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("imagen"))), "image/jpeg", 0.9));
          img = await out.embedJpg(await blob.arrayBuffer());
        }
        const page = out.addPage([W, H]);
        const k = Math.min((W - 36) / img.width, (H - 36) / img.height);
        page.drawImage(img, { x: (W - img.width * k) / 2, y: (H - img.height * k) / 2, width: img.width * k, height: img.height * k });
      };
      const addText = (text: string, title: string) => {
        const lines: string[] = [];
        for (const raw of latin1(text).split(/\r?\n/)) {
          let line = "";
          for (const w of raw.split(/(\s+)/)) {
            if (font.widthOfTextAtSize(line + w, 9) > W - 100 && line.trim()) { lines.push(line); line = w.trimStart(); } else line += w;
          }
          lines.push(line);
        }
        for (let i = 0; i < lines.length; i += 70) {
          const page = out.addPage([W, H]);
          if (i === 0) page.drawText(latin1(title).slice(0, 90), { x: 50, y: H - 50, size: 11, font: bold });
          lines.slice(i, i + 70).forEach((l, j) => page.drawText(l, { x: 50, y: H - 72 - j * 10, size: 9, font }));
        }
      };

      for (const [n, p] of chosen.entries()) {
        setBusy(`Agregando ${n + 1} de ${chosen.length}: ${p.label}`);
        const startPage = out.getPageCount() + 1;
        try {
          if (p.kind === "remito") {
            const el = sheets.current[p.key];
            if (!el) throw new Error("hoja");
            const data = await toJpeg(el, { pixelRatio: 2, quality: 0.92, backgroundColor: "#ffffff", cacheBust: true });
            const bytes = await (await fetch(data)).arrayBuffer();
            const img = await out.embedJpg(bytes);
            out.addPage([W, H]).drawImage(img, { x: 0, y: 0, width: W, height: H });
          } else {
            const d = p.doc!;
            const res = await fetch(d.url!);
            if (!res.ok) throw new Error("descarga");
            if (d.mime === "application/pdf") {
              const src = await PDFDocument.load(await res.arrayBuffer(), { ignoreEncryption: true });
              (await out.copyPages(src, src.getPageIndices())).forEach((pg) => out.addPage(pg));
            } else if (d.mime.startsWith("image/")) await addImage(await res.arrayBuffer(), d.mime);
            else if (d.mime.startsWith("text/")) addText(await res.text(), `${d.section} · ${d.title}`);
            else throw new Error("formato");
          }
          index.push({ label: `${p.label} — ${p.detail}`, page: startPage });
        } catch {
          skipped.push(`${p.label} (${p.detail})`);
        }
      }

      index.forEach((it, i) => {
        const y = H - 204 - i * 16;
        if (y < 60) return;
        cover.drawText(latin1(it.label).slice(0, 88), { x: 56, y, size: 10, font });
        cover.drawText(`pág. ${it.page}`, { x: W - 100, y, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
      });
      if (skipped.length) cover.drawText(latin1(`No se pudo incluir: ${skipped.join(", ")}`).slice(0, 110), { x: 56, y: 50, size: 8, font, color: rgb(0.7, 0.2, 0.2) });

      const bytes = await out.save();
      const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = latin1(`OC ${number} - ${place}`).replace(/[\\/:*?"<>|]/g, "").slice(0, 120) + ".pdf";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      toast.success(skipped.length ? `PDF listo (sin ${skipped.length} archivo${skipped.length === 1 ? "" : "s"} que no se pudieron leer)` : `PDF listo: ${out.getPageCount()} páginas`);
    } catch (e) {
      toast.error(`No se pudo armar el PDF: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const missing = [
    !has.oc && "la OC",
    !remitos.length && !docs.some((d) => d.type === "remito_provisorio" || d.type === "remito") && "remitos",
    !has.prd && "el PRD",
    !has.original && "el remito original firmado (opcional)",
  ].filter(Boolean) as string[];

  return (
    <div className="mx-auto max-w-2xl">
      <Link href={`/ordenes/${poId}`} className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" /> Volver a la OC</Link>
      <h1 className="text-xl font-semibold sm:text-2xl">PDF completo · <span className="font-mono">{number}</span></h1>
      <p className="mt-1 text-sm text-fg-muted">{place}. Todo junto en un solo archivo, en este orden. Destildá lo que no quieras incluir.</p>

      <ul className="mt-5 divide-y divide-border overflow-hidden rounded-2xl border border-card-border bg-surface">
        {!parts.length && <li className="px-5 py-8 text-center text-sm text-fg-muted">Esta OC todavía no tiene documentos ni remitos.</li>}
        {parts.map((p, i) => {
          const on = !off.has(p.key);
          return (
            <li key={p.key}>
              <label className={cn("flex cursor-pointer items-center gap-3 px-4 py-3 sm:px-5", !on && "opacity-50")}>
                <input type="checkbox" checked={on} onChange={() => setOff((s) => { const n = new Set(s); if (n.has(p.key)) n.delete(p.key); else n.add(p.key); return n; })} className="size-4" />
                <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-field text-xs font-semibold tabular-nums text-fg-muted">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{p.label}</span>
                  <span className="block truncate text-xs text-fg-subtle">{p.detail}</span>
                </span>
                <FileText className="size-4 shrink-0 text-fg-subtle" />
              </label>
            </li>
          );
        })}
      </ul>

      {missing.length > 0 && (
        <p className="mt-3 flex items-start gap-2 rounded-xl bg-warn-soft/50 px-3 py-2 text-xs text-warn">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span>Todavía no está cargado: {missing.join(", ")}. Lo subís en la OC → Documentos y vuelve a salir acá.</span>
        </p>
      )}
      {!missing.length && <p className="mt-3 flex items-center gap-2 text-xs text-accent"><CheckCircle2 className="size-3.5" /> Está todo: OC, remitos, original firmado y PRD.</p>}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button onClick={build} disabled={!!busy || !parts.length}>{busy ? <Loader2 className="animate-spin" /> : <Download />} Descargar PDF</Button>
        <Link href={`/ordenes/${poId}?tab=documentos`} className="text-sm text-fg-muted hover:text-fg">Subir PRD u original firmado →</Link>
        {busy && <span className="text-xs text-fg-subtle">{busy}</span>}
      </div>

      {/* Hojas de los remitos (fuera de pantalla) para pasarlas al PDF tal cual se imprimen */}
      <div aria-hidden style={{ position: "fixed", left: -10000, top: 0, pointerEvents: "none" }}>
        {remitos.map((r) => (
          <div key={r.id} ref={(el) => { sheets.current[r.id] = el; }} style={{ width: 816, background: "#fff" }}>
            <RemitoSheet data={r.sheet} qrSvg={r.qrSvg} qrCaption={r.qrCaption} barcodeSvg={r.barcodeSvg} />
          </div>
        ))}
      </div>
    </div>
  );
}

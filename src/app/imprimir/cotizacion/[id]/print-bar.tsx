"use client";
import * as React from "react";
import { ArrowLeft, Download, Loader2, Printer, Send } from "lucide-react";
import { logQuotePrinted } from "@/app/(app)/cotizaciones/actions";

/** Arma el PDF de la hoja tal cual se ve (carta), en el navegador. */
async function buildPdf(): Promise<Blob> {
  const el = document.querySelector<HTMLElement>(".remito-sheet");
  if (!el) throw new Error("No encontré la hoja");
  // Espera a que carguen logo y marca de agua
  await Promise.all(Array.from(el.querySelectorAll("img")).map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = () => r(null); }))));
  if (document.fonts?.ready) await document.fonts.ready;
  const [{ PDFDocument }, { toJpeg }] = await Promise.all([import("pdf-lib"), import("html-to-image")]);
  const data = await toJpeg(el, { pixelRatio: 2.5, quality: 0.93, backgroundColor: "#ffffff", cacheBust: true, width: el.offsetWidth, height: el.offsetHeight, style: { transform: "none", margin: "0", boxShadow: "none" } });
  const bytes = Uint8Array.from(atob(data.split(",")[1]), (c) => c.charCodeAt(0));
  const pdf = await PDFDocument.create();
  const img = await pdf.embedJpg(bytes);
  const W = 612, H = 792; // carta en puntos
  const page = pdf.addPage([W, H]);
  const s = Math.min(W / img.width, H / img.height);
  page.drawImage(img, { x: (W - img.width * s) / 2, y: H - img.height * s, width: img.width * s, height: img.height * s });
  pdf.setTitle(document.title);
  pdf.setAuthor("Ibarra Insumos");
  const out = await pdf.save();
  return new Blob([out as BlobPart], { type: "application/pdf" });
}

export function QuotePrintBar({ id, label, fileName }: { id: string; label: string; fileName: string }) {
  const [pdf, setPdf] = React.useState<Blob | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<string | null>(null);
  const started = React.useRef(false);
  const file = `${fileName.replace(/[\\/:*?"<>|]+/g, "-")}.pdf`;

  // En el celu la hoja (carta) se achica para que entre en la pantalla
  React.useEffect(() => {
    const fit = () => document.documentElement.style.setProperty("--fit", String(Math.min(1, (window.innerWidth - 16) / 816)));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  // El PDF se arma apenas abre la página, así al tocar "Enviar" el celu abre el menú al instante
  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    const t = setTimeout(() => {
      buildPdf().then(setPdf).catch((e) => setErr(e instanceof Error ? e.message : "No se pudo armar el PDF"));
    }, 400);
    return () => clearTimeout(t);
  }, []);

  const download = (b: Blob) => {
    const url = URL.createObjectURL(b);
    const a = document.createElement("a");
    a.href = url; a.download = file;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };

  const send = async () => {
    if (!pdf) return;
    void logQuotePrinted(id);
    const f = new File([pdf], file, { type: "application/pdf" });
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (nav.share && nav.canShare?.({ files: [f] })) {
      try {
        await nav.share({ files: [f], title: label, text: `${label} - Ibarra Insumos` });
        setMsg(null);
      } catch (e) {
        if ((e as Error)?.name !== "AbortError") { download(pdf); setMsg("No se pudo abrir el menú para compartir: lo descargué."); }
      }
      return;
    }
    // Compu sin menú de compartir: se descarga
    download(pdf);
    setMsg("PDF descargado. Adjuntalo en el mail o en WhatsApp Web.");
  };

  const print = () => { void logQuotePrinted(id); window.print(); };
  const btn = "inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium disabled:opacity-50";

  return (
    <div className="no-print fixed inset-x-0 top-0 z-10 border-b border-black/10 bg-white/95 px-3 py-2.5 backdrop-blur">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2">
        <a href={`/cotizaciones/${id}`} className="inline-flex items-center gap-1.5 text-sm text-neutral-600 hover:text-black"><ArrowLeft className="size-4" /> Volver</a>
        <span className="mr-auto font-mono text-sm font-semibold">{label}</span>
        <button onClick={send} disabled={!pdf} className={`${btn} bg-emerald-600 text-white`}>
          {pdf ? <Send className="size-4" /> : <Loader2 className="size-4 animate-spin" />} {pdf ? "Enviar PDF" : "Armando PDF…"}
        </button>
        <button onClick={() => pdf && download(pdf)} disabled={!pdf} className={`${btn} border border-black/15 bg-white`}><Download className="size-4" /> Descargar</button>
        <button onClick={print} className={`${btn} hidden border border-black/15 bg-white sm:inline-flex`}><Printer className="size-4" /> Imprimir</button>
      </div>
      {(err || msg) && <p className={`mx-auto mt-1.5 max-w-5xl text-xs ${err ? "text-red-600" : "text-neutral-600"}`}>{err ?? msg}</p>}
    </div>
  );
}

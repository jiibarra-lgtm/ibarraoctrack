"use client";
import * as React from "react";
import Script from "next/script";

type Pending = {
  shipment: number; orders: number[]; buyer: string | null; logistic: string; deadline: string | null; reprint: boolean;
  items: { title: string; qty: number; variation: string | null; sku: string | null }[];
};
type Sheet = Pending & { img: string };
type PdfJs = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (src: { data: ArrayBuffer }) => { promise: Promise<{ getPage: (n: number) => Promise<{ getViewport: (o: { scale: number }) => { width: number; height: number }; render: (o: { canvasContext: CanvasRenderingContext2D; viewport: unknown }) => { promise: Promise<void> } }> }> };
};

const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174";
const EVERY = 60_000;
const hhmm = (d: Date) => d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
const dm = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("es-AR", { weekday: "short", day: "2-digit", month: "2-digit" }) : null);

/** Recorta el blanco alrededor de la etiqueta (el PDF de ML a veces viene en una hoja más grande). */
function crop(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")!;
  const { width: w, height: h } = canvas;
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const i = (y * w + x) * 4;
    if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 <= x0 || y1 <= y0) return canvas.toDataURL("image/png");
  const pad = 8, cx = Math.max(0, x0 - pad), cy = Math.max(0, y0 - pad), cw = Math.min(w - cx, x1 - x0 + pad * 2), ch = Math.min(h - cy, y1 - y0 + pad * 2);
  const out = document.createElement("canvas");
  out.width = cw; out.height = ch;
  out.getContext("2d")!.drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);
  return out.toDataURL("image/png");
}

async function renderLabel(pdfjs: PdfJs, p: Pending, preview: boolean): Promise<string> {
  const r = await fetch(`/api/ml/etiquetas/pdf?id=${p.shipment}&order=${p.orders[0] ?? ""}${preview ? "&preview=1" : ""}`, { cache: "no-store" });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `Error ${r.status}`);
  const doc = await pdfjs.getDocument({ data: await r.arrayBuffer() }).promise;
  const page = await doc.getPage(1);
  const vp = page.getViewport({ scale: 3 });
  const c = document.createElement("canvas");
  c.width = vp.width; c.height = vp.height;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return crop(c);
}

export type Design = {
  content: boolean; card: boolean; rate: boolean; msg: string; cardMode: "misma" | "aparte"; cardTitle: string; showSku: boolean; showBuyer: boolean;
  bigText: boolean; banner: string; logo: boolean; paper: "a4" | "carta"; sortBy: "limite" | "producto"; every: number; hoursFrom: number; hoursTo: number;
};
const DEF_DESIGN: Design = { content: true, card: true, rate: true, msg: "", cardMode: "misma", cardTitle: "¡Gracias por tu compra!", showSku: true, showBuyer: true,
  bigText: false, banner: "", logo: true, paper: "a4", sortBy: "limite", every: 1, hoursFrom: 0, hoursTo: 24 };
const PAPER = { a4: { size: "A4", w: 194, h: 281 }, carta: { size: "letter", w: 200, h: 263 } } as const;
const arHour = () => new Date(Date.now() - 3 * 3600e3).getUTCHours();

export function LabelPrinter({ auto, preview = false, qr = null, design = DEF_DESIGN }: { auto: boolean; preview?: boolean; qr?: string | null; design?: Design }) {
  const [pdfjs, setPdfjs] = React.useState<PdfJs | null>(null);
  const [sheets, setSheets] = React.useState<Sheet[]>([]);
  const [status, setStatus] = React.useState("Cargando…");
  const [last, setLast] = React.useState<Date | null>(null);
  const [printedToday, setPrintedToday] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const busy = React.useRef(false);
  const pendingIds = React.useRef<number[]>([]);

  const confirm = React.useCallback(async () => {
    const ids = pendingIds.current;
    if (!ids.length) return;
    pendingIds.current = [];
    await fetch("/api/ml/etiquetas/impresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) }).catch(() => null);
    setPrintedToday((n) => n + ids.length);
    if (auto) setSheets([]);
  }, [auto]);

  const check = React.useCallback(async () => {
    if (!pdfjs || busy.current || pendingIds.current.length) return;
    if (auto && !(arHour() >= design.hoursFrom && arHour() < design.hoursTo)) { setStatus(`Fuera de horario: imprime sola de ${design.hoursFrom} a ${design.hoursTo} hs`); return; }
    busy.current = true;
    setError(null);
    try {
      setStatus("Buscando ventas para despachar…");
      const r = await fetch("/api/ml/etiquetas/pendientes", { cache: "no-store" });
      const j = (await r.json()) as { labels?: Pending[]; error?: string };
      if (!r.ok) throw new Error(j.error ?? `Error ${r.status}`);
      setLast(new Date());
      const list = (j.labels ?? []).slice();
      if (design.sortBy === "producto") list.sort((a, b) => (a.items[0]?.title ?? "").localeCompare(b.items[0]?.title ?? ""));
      if (!list.length) { setStatus(auto ? "Esperando ventas nuevas…" : "No hay etiquetas para imprimir."); return; }
      setStatus(`Armando ${list.length} hoja${list.length === 1 ? "" : "s"}…`);
      const out: Sheet[] = [];
      for (const p of list.slice(0, 30)) {
        try { out.push({ ...p, img: await renderLabel(pdfjs, p, preview) }); } catch (e) { setError(`Envío ${p.shipment}: ${(e as Error).message}`); }
      }
      if (!out.length) { setStatus("No se pudo bajar ninguna etiqueta."); return; }
      setSheets(out);
      pendingIds.current = out.map((s) => s.shipment);
      setStatus(`${out.length} hoja${out.length === 1 ? "" : "s"} lista${out.length === 1 ? "" : "s"} para imprimir`);
      // esperar a que las imágenes estén en pantalla y mandar a imprimir
      if (preview) { pendingIds.current = []; setStatus(`Vista previa: ${out.length} hoja${out.length === 1 ? "" : "s"} (no se imprimen ni se marcan)`); return; }
      await new Promise((res) => setTimeout(res, 600));
      window.print();
    } catch (e) {
      setError((e as Error).message);
      setStatus("Error al revisar");
    } finally { busy.current = false; }
  }, [pdfjs, auto, preview, design.hoursFrom, design.hoursTo, design.sortBy]);

  React.useEffect(() => {
    const after = () => { void confirm(); };
    window.addEventListener("afterprint", after);
    return () => window.removeEventListener("afterprint", after);
  }, [confirm]);

  React.useEffect(() => {
    if (!pdfjs) return;
    const first = setTimeout(() => { void check(); }, 0);
    const t = auto ? setInterval(() => { void check(); }, design.every * EVERY) : undefined;
    return () => { clearTimeout(first); if (t) clearInterval(t); };
  }, [pdfjs, auto, check, design.every]);

  // la pantalla no se apaga mientras espera ventas
  React.useEffect(() => {
    if (!auto || !("wakeLock" in navigator)) return;
    let lock: { release: () => Promise<void> } | null = null;
    (navigator as unknown as { wakeLock: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock.request("screen").then((l) => { lock = l; }, () => null);
    return () => { void lock?.release(); };
  }, [auto]);

  return (
    <>
      <Script src={`${PDFJS}/pdf.min.js`} strategy="afterInteractive" onLoad={() => {
        const lib = (window as unknown as { pdfjsLib: PdfJs }).pdfjsLib;
        lib.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.js`;
        setPdfjs(lib);
      }} />
      <style>{`
        @page { size: ${PAPER[design.paper].size}; margin: 8mm; }
        .lbl-screen { font: 15px system-ui, sans-serif; color: #111; background: #f4f4f5; min-height: 100vh; padding: 20px; }
        .lbl-sheet { width: ${PAPER[design.paper].w}mm; height: ${PAPER[design.paper].h - 2}mm; margin: 0 auto 16px; background: #fff; box-shadow: 0 1px 4px #0002; display: flex; flex-direction: column; overflow: hidden; color: #000; font-family: system-ui, Arial, sans-serif; }
        @media print {
          body * { visibility: hidden; }
          .lbl-print, .lbl-print * { visibility: visible; }
          .lbl-print { position: absolute; inset: 0; }
          .lbl-sheet { box-shadow: none; margin: 0; page-break-after: always; break-after: page; }
          .lbl-sheet:last-child { page-break-after: auto; break-after: auto; }
          .lbl-noprint { display: none !important; }
          html, body { background: #fff !important; }
        }
      `}</style>
      <div className="lbl-screen">
        <div className="lbl-noprint" style={{ maxWidth: `${PAPER[design.paper].w}mm`, margin: "0 auto 16px", background: "#fff", borderRadius: 12, padding: 16, boxShadow: "0 1px 4px #0002" }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, justifyContent: "space-between" }}>
            <div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{auto ? "🖨️ Impresión automática de etiquetas" : "Etiquetas de Mercado Libre"}</div>
              <div style={{ color: "#555", marginTop: 2 }}>{status}{last ? ` · revisado ${hhmm(last)}` : ""}{auto ? ` · revisa cada ${design.every} min${design.hoursFrom > 0 || design.hoursTo < 24 ? ` de ${design.hoursFrom} a ${design.hoursTo} hs` : ""}` : ""}{printedToday ? ` · ${printedToday} impresas` : ""}</div>
              {error && <div style={{ color: "#b91c1c", marginTop: 4 }}>{error}</div>}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {sheets.length > 0 && <button onClick={() => window.print()} style={btn}>Imprimir de nuevo</button>}
              <button onClick={() => { void check(); }} style={btn}>Revisar ahora</button>
              {!auto && <a href="/imprimir/etiquetas?auto=1" style={{ ...btn, textDecoration: "none" }}>Dejar en automático</a>}
            </div>
          </div>
          {auto && <p style={{ color: "#666", fontSize: 13, margin: "10px 0 0" }}>Dejá esta pestaña abierta. Para que imprima sin preguntar, abrila con el acceso directo “Etiquetas ML” (Chrome con impresión silenciosa).</p>}
        </div>
        <div className="lbl-print">
          {sheets.map((s) => <LabelSheet key={s.shipment} s={s} qr={qr} d={design} />)}
          {design.card && design.cardMode === "aparte" && chunk(sheets, 6).map((group, k) => (
            <div key={`cards${k}`} className="lbl-sheet" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gridTemplateRows: "repeat(3, 1fr)", gap: "4mm", padding: "2mm" }}>
              {group.map((s) => <ThanksCard key={s.shipment} qr={qr} d={design} compact />)}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

const btn: React.CSSProperties = { background: "#111", color: "#fff", border: 0, borderRadius: 8, padding: "8px 14px", fontWeight: 600, cursor: "pointer", fontSize: 14 };

const chunk = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

function LabelSheet({ s, qr, d }: { s: Sheet; qr: string | null; d: Design }) {
  const units = s.items.reduce((a, i) => a + i.qty, 0);
  const big = d.bigText;
  const cardHere = d.card && d.cardMode === "misma";
  return (
    <div className="lbl-sheet">
      {d.banner.trim() && <div style={{ background: "#000", color: "#fff", textAlign: "center", fontSize: 26, fontWeight: 900, letterSpacing: 3, padding: "2.5mm 0", textTransform: "uppercase" }}>{d.banner}</div>}
      {/* Qué va en el paquete: arriba de todo */}
      {d.content && (
        <div style={{ borderBottom: "3px solid #000", padding: "5mm 7mm 4mm" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", fontSize: 12, textTransform: "uppercase", letterSpacing: 1, fontWeight: 700 }}>
            <span>Contenido del paquete · {units} unidad{units === 1 ? "" : "es"}</span>
            <span>{s.logistic}{s.deadline ? ` · despachar ${dm(s.deadline)}` : ""}</span>
          </div>
          <div style={{ marginTop: "3mm", display: "flex", flexDirection: "column", gap: "2mm" }}>
            {s.items.map((it, k) => (
              <div key={k} style={{ display: "flex", gap: "4mm", alignItems: "baseline" }}>
                <span style={{ fontSize: big ? 40 : 30, fontWeight: 800, minWidth: "16mm", textAlign: "right", lineHeight: 1 }}>{it.qty}×</span>
                <span style={{ fontSize: big ? 26 : 19, fontWeight: 700, lineHeight: 1.2 }}>
                  {it.title}
                  {d.showSku && (it.variation || it.sku) && <span style={{ display: "block", fontSize: big ? 16 : 13, fontWeight: 500, color: "#333" }}>{[it.variation, it.sku && `SKU ${it.sku}`].filter(Boolean).join(" · ")}</span>}
                </span>
              </div>
            ))}
          </div>
          {d.showBuyer && (
            <div style={{ marginTop: "3mm", fontSize: 12, color: "#333", display: "flex", gap: 12, flexWrap: "wrap" }}>
              <span>Venta {s.orders.join(", ")}</span>{s.buyer && <span>Comprador: {s.buyer}</span>}<span>Envío {s.shipment}</span>
            </div>
          )}
        </div>
      )}

      {/* Etiqueta de Mercado Libre, tal cual la da ML, a tamaño real */}
      <div style={{ flex: 1, minHeight: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: "4mm" }}>
        <div style={{ border: "1.5px dashed #888", padding: "2mm", maxHeight: "100%", display: "flex" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={s.img} alt={`Etiqueta envío ${s.shipment}`} style={{ maxWidth: "104mm", maxHeight: "150mm", objectFit: "contain", display: "block" }} />
        </div>
      </div>
      <div style={{ textAlign: "center", fontSize: 9, color: "#888", marginTop: "-3mm", marginBottom: "3mm" }}>✂ Recortá la etiqueta y pegala en el paquete</div>

      {cardHere && <div style={{ margin: "0 auto 5mm", width: "150mm" }}><ThanksCard qr={qr} d={d} /></div>}
    </div>
  );
}

/** Tarjeta de agradecimiento para meter en la caja (en la misma hoja o 6 por hoja aparte). */
function ThanksCard({ qr, d, compact = false }: { qr: string | null; d: Design; compact?: boolean }) {
  return (
    <div style={{ border: "1.5px dashed #888", borderRadius: "3mm", padding: compact ? "5mm" : "4mm 5mm", display: "flex", flexDirection: compact ? "column" : "row", gap: compact ? "3mm" : "5mm", alignItems: compact ? "stretch" : "center", height: compact ? "100%" : undefined, boxSizing: "border-box", color: "#000" }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {d.logo && <img src="/brand/remito-logo.jpg" alt="Ibarra Insumos" style={{ height: "11mm", width: "auto", display: "block" }} />}
        <div style={{ fontSize: compact ? 18 : 17, fontWeight: 800, marginTop: d.logo ? "2.5mm" : 0 }}>{d.cardTitle}</div>
        <div style={{ fontSize: 11.5, lineHeight: 1.45, marginTop: "1mm", whiteSpace: "pre-line" }}>
          {d.msg.trim() || "Somos Ibarra Insumos, fabricante y distribuidor con más de 40 años. Preparamos tu pedido con cuidado."}
        </div>
        {d.rate && <div style={{ fontSize: 11.5, lineHeight: 1.45, marginTop: "1.5mm", fontWeight: 600 }}>¿Te llegó todo bien? Nos ayudás mucho calificando la compra en Mercado Libre: Mis compras → tu compra → Opinar.</div>}
        <div style={{ fontSize: 10.5, color: "#444", marginTop: "1.5mm" }}>Si algo no está bien, escribinos por la mensajería de la compra antes de reclamar: lo resolvemos rápido.</div>
      </div>
      {qr && (
        <div style={{ textAlign: "center", flexShrink: 0, alignSelf: "center" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="QR Mis compras" style={{ width: compact ? "24mm" : "26mm", height: compact ? "24mm" : "26mm", display: "block", margin: "0 auto" }} />
          <div style={{ fontSize: 9, marginTop: "1mm" }}>Escaneá para opinar</div>
        </div>
      )}
    </div>
  );
}

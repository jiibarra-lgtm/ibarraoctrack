import type { PDFFont, PDFPage } from "pdf-lib";

/** Datos de una OC para armar su PDF cuando no tenemos el original de BAC (las que entraron como texto). */
export type OcPdfData = {
  number: string; issueDate: string | null; perfectedDate: string | null; dueDate: string | null; bacStatus: string | null;
  place: string; jurisdiction: string | null; process: string | null; expediente: string | null; modality: string | null;
  buyerAddress: string | null; buyerPhone: string | null; deliveryTerm: string | null; notes: string | null; total: number; currency: string;
  authorizers: { nombre?: string; cargo?: string; fecha?: string }[];
  items: { line: number; description: string; qty: number; unit: string | null; price: number; total: number; address: string | null; phone: string | null; notes: string | null }[];
};

// Helvetica de pdf-lib solo trae caracteres latinos: el resto se reemplaza
const ok = (s: string) => s.normalize("NFC").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
const money = (n: number, c: string) => `${c === "USD" ? "US$" : "$"} ${n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "-");

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of ok(text).split(/\n/)) {
    let line = "";
    for (const w of para.split(/\s+/)) {
      const t = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(t, size) <= width) line = t;
      else { if (line) out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
}

export async function buildOcPdf(d: OcPdfData): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Orden de compra ${d.number}`);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595, H = 842, M = 40; // A4
  const gray = rgb(0.4, 0.4, 0.45), line = rgb(0.85, 0.85, 0.88);
  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;
  const need = (h: number) => { if (y - h < M) { page = pdf.addPage([W, H]); y = H - M; } };
  const text = (s: string, x: number, size = 9, f = font, color = rgb(0, 0, 0)) => page.drawText(ok(s), { x, y, size, font: f, color });

  text("ORDEN DE COMPRA", M, 9, bold, gray); y -= 18;
  text(d.number, M, 18, bold); y -= 16;
  text(`${d.place}${d.jurisdiction && d.jurisdiction !== d.place ? ` - ${d.jurisdiction}` : ""}`, M, 10); y -= 20;

  const facts: [string, string][] = [
    ["Fecha", date(d.issueDate)], ["Perfeccionada", date(d.perfectedDate)], ["Vence la entrega", date(d.dueDate)], ["Estado en BAC", d.bacStatus ?? "-"],
    ["Proceso", d.process ?? "-"], ["Expediente", d.expediente ?? "-"], ["Modalidad", d.modality ?? "-"], ["Plazo", d.deliveryTerm ?? "-"],
    ["Dirección", d.buyerAddress ?? "-"], ["Teléfono", d.buyerPhone ?? "-"],
  ];
  const colW = (W - 2 * M) / 2;
  for (let i = 0; i < facts.length; i += 2) {
    need(24);
    for (let j = 0; j < 2 && i + j < facts.length; j++) {
      const [k, v] = facts[i + j];
      page.drawText(ok(k.toUpperCase()), { x: M + j * colW, y, size: 7, font: bold, color: gray });
      page.drawText(ok(v).slice(0, 70), { x: M + j * colW, y: y - 10, size: 9, font });
    }
    y -= 24;
  }
  if (d.notes) { for (const l of wrap(`Observaciones: ${d.notes}`, font, 9, W - 2 * M)) { need(12); text(l, M); y -= 12; } }
  y -= 8;

  // Renglones
  const cols = [M, M + 28, M + 300, M + 360, M + 440];
  const head = () => {
    need(20);
    page.drawRectangle({ x: M, y: y - 4, width: W - 2 * M, height: 16, color: rgb(0.95, 0.95, 0.96) });
    ["Rgl.", "Descripción", "Cantidad", "Unitario", "Total"].forEach((h, i) => page.drawText(h, { x: cols[i] + 2, y: y + 1, size: 8, font: bold, color: gray }));
    y -= 18;
  };
  head();
  for (const it of d.items) {
    const desc = wrap(it.description, font, 8.5, 265);
    const extra = [it.address && `Entrega: ${it.address}`, it.phone && `Tel: ${it.phone}`, it.notes].filter(Boolean).join(" · ");
    const extraLines = extra ? wrap(extra, font, 7.5, 265) : [];
    const h = desc.length * 11 + extraLines.length * 10;
    if (y - h < M) { page = pdf.addPage([W, H]); y = H - M; head(); }
    page.drawText(String(it.line), { x: cols[0] + 2, y, size: 8.5, font: bold });
    desc.forEach((l, i) => page.drawText(l, { x: cols[1] + 2, y: y - i * 11, size: 8.5, font }));
    extraLines.forEach((l, i) => page.drawText(l, { x: cols[1] + 2, y: y - desc.length * 11 - i * 10, size: 7.5, font, color: gray }));
    page.drawText(ok(`${it.qty.toLocaleString("es-AR")}${it.unit ? ` ${it.unit}` : ""}`).slice(0, 16), { x: cols[2] + 2, y, size: 8.5, font });
    page.drawText(money(it.price, d.currency), { x: cols[3] + 2, y, size: 8.5, font });
    page.drawText(money(it.total, d.currency), { x: cols[4] + 2, y, size: 8.5, font: bold });
    y -= h;
    page.drawLine({ start: { x: M, y: y + 4 }, end: { x: W - M, y: y + 4 }, thickness: 0.5, color: line });
    y -= 8;
  }
  need(30);
  y -= 6;
  page.drawText("TOTAL", { x: cols[3] + 2, y, size: 10, font: bold });
  page.drawText(money(d.total, d.currency), { x: cols[4] + 2, y, size: 10, font: bold });
  y -= 24;
  if (d.authorizers.length) {
    need(14); text("Autorizaron", M, 8, bold, gray); y -= 12;
    for (const a of d.authorizers) { need(12); text(`${a.nombre ?? ""}${a.cargo ? ` - ${a.cargo}` : ""}${a.fecha ? ` (${date(a.fecha)})` : ""}`, M); y -= 12; }
  }
  // Pie en todas las hojas
  const pages = pdf.getPages();
  pages.forEach((p, i) => p.drawText(ok(`Armado por OC Track con los datos de BAC (no es el PDF original) · ${d.number} · hoja ${i + 1} de ${pages.length}`), { x: M, y: 20, size: 7, font, color: gray }));
  return pdf.save();
}

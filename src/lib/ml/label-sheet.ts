import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type PDFEmbeddedPage } from "pdf-lib";
import { getDocumentProxy } from "unpdf";
import type { PendingLabel } from "@/lib/ml/labels";
import type { LabelPrefs } from "@/lib/ml/prefs";

/**
 * Arma en el servidor la misma hoja que /imprimir/etiquetas (contenido arriba, etiqueta de ML, tarjeta),
 * como un PDF listo para mandar a la impresora. Lo usa el agente de impresión de la PC.
 */
const MM = 72 / 25.4;
const PAPER = { a4: [595.28, 841.89], carta: [612, 792] } as const;
const BLACK = rgb(0, 0, 0), GREY = rgb(0.53, 0.53, 0.53), DARK = rgb(0.2, 0.2, 0.2);

/** Las fuentes estándar sólo tienen Latin-1: se sacan emojis y símbolos raros. */
const clean = (s: string) => s.normalize("NFC").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, "-").replace(/…/g, "...").replace(/[^\x20-\x7E\xA0-\xFF\n]/g, "").trim();

function wrap(text: string, font: PDFFont, size: number, maxW: number): string[] {
  const out: string[] = [];
  for (const para of clean(text).split("\n")) {
    let line = "";
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const t = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(t, size) <= maxW || !line) line = t;
      else { out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
}
/** Escribe un párrafo hacia abajo desde y; devuelve la y siguiente. */
function para(page: PDFPage, text: string, x: number, y: number, maxW: number, font: PDFFont, size: number, color = BLACK, lh = 1.3) {
  for (const l of wrap(text, font, size, maxW)) { page.drawText(l, { x, y: y - size, size, font, color }); y -= size * lh; }
  return y;
}
function dashedRect(page: PDFPage, x: number, y: number, w: number, h: number) {
  page.drawRectangle({ x, y, width: w, height: h, borderColor: GREY, borderWidth: 1.1, borderDashArray: [4, 3] });
}

/** Recorte de la etiqueta: el PDF de ML a veces viene en una hoja más grande; se toma la zona con texto. */
async function labelBox(bytes: Uint8Array, pw: number, ph: number) {
  if (pw <= 320 && ph <= 460) return null; // ya viene en 10x15
  try {
    const doc = await getDocumentProxy(bytes.slice()); // copia: pdf.js se queda con el buffer
    const page = await doc.getPage(1);
    const tc = await page.getTextContent();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const it of tc.items as { str?: string; transform?: number[]; width?: number; height?: number }[]) {
      if (!it.str?.trim() || !it.transform) continue;
      const x = it.transform[4], y = it.transform[5], h = Math.abs(it.height || it.transform[3] || 8);
      x0 = Math.min(x0, x); y0 = Math.min(y0, y - h * 0.3); x1 = Math.max(x1, x + (it.width ?? 0)); y1 = Math.max(y1, y + h);
    }
    if (!Number.isFinite(x0)) return null;
    // margen para códigos de barra y bordes que no son texto
    const pad = 6 * MM;
    let left = x0 - pad, right = x1 + pad, bottom = y0 - pad, top = y1 + pad;
    // nunca más chico que la etiqueta (10 x 15 cm): el código de barras no es texto
    const grow = (a: number, b: number, min: number, max: number) => {
      const extra = Math.max(0, min - (b - a)) / 2;
      a -= extra; b += extra;
      if (a < 0) { b -= a; a = 0; }
      if (b > max) { a -= b - max; b = max; }
      return [Math.max(0, a), Math.min(max, b)];
    };
    [left, right] = grow(left, right, 100 * MM, pw);
    [bottom, top] = grow(bottom, top, 150 * MM, ph);
    return { left, bottom, right, top };
  } catch { return null; }
}

type Assets = { logo: Uint8Array | null; qr: Uint8Array | null };
type Ctx = { doc: PDFDocument; reg: PDFFont; bold: PDFFont; p: LabelPrefs; W: number; H: number; m: number; logo: Awaited<ReturnType<PDFDocument["embedJpg"]>> | null; qr: Awaited<ReturnType<PDFDocument["embedPng"]>> | null };

/** Tarjeta de agradecimiento (misma lógica y textos que la de la pantalla). */
function card(c: Ctx, page: PDFPage, x: number, top: number, w: number, h: number | null, compact: boolean) {
  const pad = 4.5 * MM, qrS = c.qr ? (compact ? 24 : 26) * MM : 0;
  const textW = w - pad * 2 - (c.qr && !compact ? qrS + 5 * MM : 0);
  let y = top - pad;
  const start = y;
  const draw = (dry: boolean) => {
    let yy = start;
    const t = (s: string, f: PDFFont, size: number, color = BLACK, gap = 0) => {
      yy -= gap;
      for (const l of wrap(s, f, size, textW)) { if (!dry) page.drawText(l, { x: x + pad, y: yy - size, size, font: f, color }); yy -= size * 1.35; }
    };
    if (c.logo) { const lh = 11 * MM, lw = (c.logo.width / c.logo.height) * lh; if (!dry) page.drawImage(c.logo, { x: x + pad, y: yy - lh, width: lw, height: lh }); yy -= lh + 2.5 * MM; }
    t(c.p.cardTitle, c.bold, compact ? 13.5 : 12.5);
    t(c.p.cardMsg.trim() || "Somos Ibarra Insumos, fabricante y distribuidor con más de 40 años. Preparamos tu pedido con cuidado.", c.reg, 8.6, BLACK, 1 * MM);
    if (c.p.cardRate) t("¿Te llegó todo bien? Nos ayudás mucho calificando la compra en Mercado Libre: Mis compras → tu compra → Opinar.".replace("→", ">").replace("→", ">"), c.bold, 8.6, BLACK, 1.2 * MM);
    t("Si algo no está bien, escribinos por la mensajería de la compra antes de reclamar: lo resolvemos rápido.", c.reg, 7.9, DARK, 1.2 * MM);
    return yy;
  };
  const end = draw(true);
  let boxH = h ?? Math.max(start - end, c.qr ? qrS + 6 * MM : 0) + pad * 2;
  if (compact && c.qr) boxH = h ?? boxH + qrS;
  dashedRect(page, x, top - boxH, w, boxH);
  draw(false);
  if (c.qr) {
    const qx = compact ? x + (w - qrS) / 2 : x + w - pad - qrS;
    const qy = compact ? top - boxH + pad + 4 * MM : top - boxH / 2 - qrS / 2 + 2 * MM;
    page.drawImage(c.qr, { x: qx, y: qy, width: qrS, height: qrS });
    const lbl = "Escaneá para opinar", ls = 7;
    page.drawText(clean(lbl), { x: qx + qrS / 2 - c.reg.widthOfTextAtSize(clean(lbl), ls) / 2, y: qy - ls - 1.5, size: ls, font: c.reg });
  }
  y = top - boxH;
  return y;
}

export async function buildLabelPdf(labels: { p: PendingLabel; pdf: Uint8Array }[], prefs: LabelPrefs, assets: Assets) {
  const doc = await PDFDocument.create();
  const [W, H] = PAPER[prefs.paper];
  const c: Ctx = {
    doc, p: prefs, W, H, m: 8 * MM,
    reg: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold),
    logo: prefs.logo && assets.logo ? await doc.embedJpg(assets.logo).catch(() => null) : null,
    qr: prefs.card && prefs.cardQr && assets.qr ? await doc.embedPng(assets.qr).catch(() => null) : null,
  };
  const big = prefs.bigText;
  const ok: number[] = [];

  for (const { p, pdf } of labels) {
    let emb: PDFEmbeddedPage;
    try {
      const src = await PDFDocument.load(pdf, { ignoreEncryption: true });
      const sp = src.getPage(0);
      const { width: pw, height: ph } = sp.getSize();
      const box = sp.getRotation().angle ? null : await labelBox(pdf, pw, ph);
      emb = await doc.embedPage(sp, box ?? undefined);
    } catch { continue; }
    ok.push(p.shipment);
    const page = doc.addPage([W, H]);
    const x0 = c.m, w = W - c.m * 2;
    let y = H - c.m;

    if (prefs.banner.trim()) {
      const bh = 12 * MM;
      page.drawRectangle({ x: x0, y: y - bh, width: w, height: bh, color: BLACK });
      const t = clean(prefs.banner.toUpperCase()), s = 19;
      page.drawText(t, { x: x0 + w / 2 - c.bold.widthOfTextAtSize(t, s) / 2, y: y - bh / 2 - s * 0.35, size: s, font: c.bold, color: rgb(1, 1, 1) });
      y -= bh;
    }

    // Contenido del paquete: arriba de todo
    if (prefs.content) {
      const units = p.items.reduce((a, i) => a + i.qty, 0);
      const ix = x0 + 7 * MM, iw = w - 14 * MM;
      y -= 5 * MM;
      const head = `CONTENIDO DEL PAQUETE · ${units} UNIDAD${units === 1 ? "" : "ES"}`;
      const right = clean(`${p.logistic}${p.deadline ? ` · despachar ${new Date(p.deadline).toLocaleDateString("es-AR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "America/Argentina/Buenos_Aires" })}` : ""}`.toUpperCase());
      page.drawText(clean(head), { x: ix, y: y - 9, size: 9, font: c.bold });
      page.drawText(right, { x: ix + iw - c.bold.widthOfTextAtSize(right, 9), y: y - 9, size: 9, font: c.bold });
      y -= 9 + 3 * MM;
      const qs = big ? 30 : 22.5, ts = big ? 19.5 : 14.2, qw = 18 * MM;
      for (const it of p.items) {
        const q = `${it.qty}×`.replace("×", "x");
        page.drawText(q, { x: ix + qw - c.bold.widthOfTextAtSize(q, qs) - 2 * MM, y: y - qs * 0.85, size: qs, font: c.bold });
        let ty = para(page, it.title, ix + qw + 2 * MM, y - (qs * 0.85 - ts * 0.85), iw - qw - 2 * MM, c.bold, ts, BLACK, 1.2);
        if (prefs.showSku && (it.variation || it.sku)) ty = para(page, [it.variation, it.sku && `SKU ${it.sku}`].filter(Boolean).join(" · "), ix + qw + 2 * MM, ty, iw - qw - 2 * MM, c.reg, big ? 12 : 9.8, DARK);
        y = Math.min(ty, y - qs) - 2 * MM;
      }
      if (prefs.showBuyer) {
        y -= 1 * MM;
        page.drawText(clean([`Venta ${p.orders.join(", ")}`, p.buyer && `Comprador: ${p.buyer}`, `Envío ${p.shipment}`].filter(Boolean).join("    ")), { x: ix, y: y - 9, size: 9, font: c.reg, color: DARK });
        y -= 9 + 1 * MM;
      }
      y -= 3 * MM;
      page.drawLine({ start: { x: x0, y }, end: { x: x0 + w, y }, thickness: 2.2, color: BLACK });
    }

    // Tarjeta abajo (misma hoja): se calcula primero el alto para darle el resto a la etiqueta
    const cardHere = prefs.card && prefs.cardMode === "misma";
    const cardW = Math.min(150 * MM, w);
    let cardTop = c.m + 5 * MM;
    if (cardHere) {
      // medir en una página descartable
      const tmp = await PDFDocument.create();
      const tp = tmp.addPage([W, H]);
      const tc: Ctx = { ...c, doc: tmp, reg: await tmp.embedFont(StandardFonts.Helvetica), bold: await tmp.embedFont(StandardFonts.HelveticaBold), logo: c.logo ? await tmp.embedJpg(assets.logo!) : null, qr: c.qr ? await tmp.embedPng(assets.qr!) : null };
      const bottom = card(tc, tp, 0, H, cardW, null, false);
      cardTop = c.m + 5 * MM + (H - bottom);
    }

    // Etiqueta de ML a tamaño real (máx. 10,4 x 15 cm), centrada en el lugar que queda
    const areaTop = y - 4 * MM, areaBottom = cardTop + 6 * MM;
    const maxW = Math.min(104 * MM, w - 8 * MM), maxH = Math.min(150 * MM, areaTop - areaBottom - 4 * MM);
    const k = Math.min(maxW / emb.width, maxH / emb.height, 1.6);
    const lw = emb.width * k, lh = emb.height * k;
    const lx = x0 + (w - lw) / 2, ly = areaBottom + (areaTop - areaBottom - lh) / 2;
    page.drawPage(emb, { x: lx, y: ly, width: lw, height: lh });
    dashedRect(page, lx - 2 * MM, ly - 2 * MM, lw + 4 * MM, lh + 4 * MM);
    const cut = "Recortá la etiqueta y pegala en el paquete";
    page.drawText(clean(cut), { x: x0 + w / 2 - c.reg.widthOfTextAtSize(clean(cut), 7) / 2, y: ly - 2 * MM - 9, size: 7, font: c.reg, color: GREY });

    if (cardHere) card(c, page, x0 + (w - cardW) / 2, cardTop, cardW, null, false);
  }

  // Tarjetas aparte: 6 por hoja
  if (prefs.card && prefs.cardMode === "aparte") {
    for (let i = 0; i < ok.length; i += 6) {
      const page = doc.addPage([W, H]);
      const gap = 4 * MM, cw = (W - c.m * 2 - gap) / 2, ch = (H - c.m * 2 - gap * 2) / 3;
      ok.slice(i, i + 6).forEach((_, j) => {
        const col = j % 2, row = Math.floor(j / 2);
        card(c, page, c.m + col * (cw + gap), H - c.m - row * (ch + gap), cw, ch, true);
      });
    }
  }
  return { pdf: ok.length ? await doc.save() : null, shipments: ok };
}

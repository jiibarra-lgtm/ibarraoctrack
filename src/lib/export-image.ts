/**
 * Exportar a foto (PNG) el mapa y las listas de entregas: se dibuja todo en un canvas
 * (mapa de OpenStreetMap oscurecido, puntos numerados, recorrido y una lista legible al costado).
 */

export type ExportLine = { qty: string; text: string };
export type ExportStop = {
  n: string | number; color: string; name: string; address: string;
  status: string; statusColor: string; lines: ExportLine[]; ocs: string[];
  lat?: number; lng?: number; zone?: string;
};
export type ExportLegend = { color: string; label: string }[];

const BG = "#111114", PANEL = "#18181c", FG = "#f2f2f4", MUTED = "#9a9aa3", LINE = "#2a2a31";
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const font = (size: number, weight = 400) => `${weight} ${size}px ${FONT}`;

/** Zonas de CABA (aprox., por coordenadas) para exportar por zona. */
export const ZONES = ["Norte", "Centro", "Oeste", "Sur", "Suroeste"] as const;
export type Zone = (typeof ZONES)[number];
export function zoneOf(lat: number, lng: number): Zone {
  if (lat > -34.585) return "Norte";
  if (lng > -58.425) return lat > -34.625 ? "Centro" : "Sur";
  return lat > -34.64 ? "Oeste" : "Suroeste";
}
export const ZONE_HINT: Record<Zone, string> = {
  Norte: "Belgrano, Núñez, Saavedra, Palermo, Colegiales, Villa Urquiza",
  Centro: "Recoleta, Retiro, San Nicolás, Monserrat, Balvanera, Almagro",
  Oeste: "Caballito, Flores, Floresta, Villa del Parque, Devoto, Liniers",
  Sur: "Barracas, La Boca, Parque Patricios, Pompeya, Constitución, Boedo",
  Suroeste: "Parque Avellaneda, Mataderos, Villa Lugano, Soldati, Parque Chacabuco",
};

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const out: string[] = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width <= maxW || !cur) cur = t;
    else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  return out.length ? out : [""];
}

/** Dibuja (o mide, si draw=false) la lista de paradas; devuelve la altura usada. */
function drawStops(ctx: CanvasRenderingContext2D, stops: ExportStop[], x: number, y0: number, w: number, draw: boolean): number {
  let y = y0;
  for (const s of stops) {
    const top = y;
    // número + nombre
    ctx.font = font(19, 700);
    const nameLines = wrap(ctx, s.name, w - 56);
    if (draw) {
      ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(x + 15, y + 13, 15, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.font = font(14, 800); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(String(s.n), x + 15, y + 14); ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
      ctx.font = font(19, 700); ctx.fillStyle = FG;
    }
    for (const l of nameLines) { if (draw) ctx.fillText(l, x + 42, y + 20); y += 24; }
    ctx.font = font(14);
    for (const l of wrap(ctx, s.address || "Sin dirección", w - 42)) { if (draw) { ctx.fillStyle = MUTED; ctx.fillText(l, x + 42, y + 14); } y += 19; }
    ctx.font = font(15, 700);
    if (draw) { ctx.fillStyle = s.statusColor; ctx.fillText(s.status, x + 42, y + 16); }
    y += 24;
    // productos
    for (const ln of s.lines.slice(0, 14)) {
      ctx.font = font(15);
      const tl = wrap(ctx, ln.text, w - 42 - 118);
      if (draw) {
        ctx.font = font(15, 700); ctx.fillStyle = FG; ctx.textAlign = "right";
        ctx.fillText(ln.qty || "—", x + 42 + 104, y + 15); ctx.textAlign = "left";
        ctx.font = font(15); ctx.fillStyle = "#d6d6db";
      }
      for (const t of tl) { if (draw) ctx.fillText(t, x + 42 + 118, y + 15); y += 20; }
      y += 2;
    }
    if (s.lines.length > 14) { if (draw) { ctx.font = font(13); ctx.fillStyle = MUTED; ctx.fillText(`… y ${s.lines.length - 14} productos más`, x + 160, y + 14); } y += 20; }
    if (s.ocs.length) {
      ctx.font = font(13);
      for (const l of wrap(ctx, `OC ${s.ocs.join(" · ")}`, w - 42)) { if (draw) { ctx.fillStyle = MUTED; ctx.fillText(l, x + 42, y + 14); } y += 18; }
    }
    y += 14;
    if (draw) { ctx.strokeStyle = LINE; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y - 7); ctx.lineTo(x + w, y - 7); ctx.stroke(); }
    if (y - top < 60) y = top + 60;
  }
  return y - y0;
}

function header(ctx: CanvasRenderingContext2D, title: string, subtitle: string, x: number, y: number, w: number, draw: boolean): number {
  ctx.font = font(30, 800);
  const tl = wrap(ctx, title, w);
  let h = 0;
  for (const l of tl) { if (draw) { ctx.fillStyle = FG; ctx.fillText(l, x, y + 32 + h); } h += 38; }
  ctx.font = font(16);
  for (const l of wrap(ctx, subtitle, w)) { if (draw) { ctx.fillStyle = MUTED; ctx.fillText(l, x, y + 22 + h); } h += 22; }
  return h + 24;
}

function legend(ctx: CanvasRenderingContext2D, items: ExportLegend, x: number, y: number, w: number) {
  ctx.font = font(14);
  let cx = x;
  for (const it of items) {
    const tw = ctx.measureText(it.label).width + 34;
    if (cx + tw > x + w) { cx = x; y += 22; }
    ctx.fillStyle = it.color; ctx.beginPath(); ctx.arc(cx + 7, y - 5, 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#cfcfd6"; ctx.fillText(it.label, cx + 19, y);
    cx += tw;
  }
}

// --- mapa ---------------------------------------------------------------
const TILE = 256;
const proj = (lat: number, lng: number, z: number) => {
  const s = TILE * 2 ** z, r = (lat * Math.PI) / 180;
  return { x: ((lng + 180) / 360) * s, y: ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * s };
};
const loadImg = (src: string) => new Promise<HTMLImageElement | null>((res) => {
  const im = new Image(); im.crossOrigin = "anonymous";
  const t = setTimeout(() => res(null), 8000);
  im.onload = () => { clearTimeout(t); res(im); }; im.onerror = () => { clearTimeout(t); res(null); };
  im.src = src;
});

async function drawMap(ctx: CanvasRenderingContext2D, stops: ExportStop[], ox: number, oy: number, W: number, H: number, opts: { depot?: { lat: number; lng: number }; route?: { lat: number; lng: number }[]; labels?: boolean }) {
  const pts = stops.filter((s) => s.lat !== undefined && s.lng !== undefined) as (ExportStop & { lat: number; lng: number })[];
  const all = [...pts.map((p) => ({ lat: p.lat, lng: p.lng })), ...(opts.route ?? []), ...(opts.depot && opts.route?.length ? [opts.depot] : [])];
  if (!all.length) all.push({ lat: -34.615, lng: -58.44 });
  let z = 16;
  for (; z > 10; z--) {
    const ps = all.map((p) => proj(p.lat, p.lng, z));
    const w = Math.max(...ps.map((p) => p.x)) - Math.min(...ps.map((p) => p.x));
    const h = Math.max(...ps.map((p) => p.y)) - Math.min(...ps.map((p) => p.y));
    if (w <= W - 220 && h <= H - 160) break;
  }
  const ps = all.map((p) => proj(p.lat, p.lng, z));
  const cx = (Math.max(...ps.map((p) => p.x)) + Math.min(...ps.map((p) => p.x))) / 2;
  const cy = (Math.max(...ps.map((p) => p.y)) + Math.min(...ps.map((p) => p.y))) / 2;
  const left = cx - W / 2, top = cy - H / 2;
  const at = (lat: number, lng: number) => { const p = proj(lat, lng, z); return { x: ox + p.x - left, y: oy + p.y - top }; };

  ctx.save();
  ctx.beginPath(); ctx.rect(ox, oy, W, H); ctx.clip();
  ctx.fillStyle = "#1b1b1f"; ctx.fillRect(ox, oy, W, H);
  const jobs: Promise<void>[] = [];
  const n = 2 ** z;
  for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + W) / TILE); tx++) {
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + H) / TILE); ty++) {
      if (ty < 0 || ty >= n) continue;
      const sub = "abc"[(tx + ty) % 3];
      jobs.push(loadImg(`https://${sub}.tile.openstreetmap.org/${z}/${((tx % n) + n) % n}/${ty}.png`).then((im) => {
        if (!im) return;
        ctx.filter = "invert(1) hue-rotate(180deg) brightness(.85) contrast(.9) saturate(.6)";
        ctx.drawImage(im, ox + tx * TILE - left, oy + ty * TILE - top, TILE, TILE);
        ctx.filter = "none";
      }));
    }
  }
  await Promise.all(jobs);

  if (opts.route && opts.route.length) {
    ctx.strokeStyle = "#3e63dd"; ctx.lineWidth = 5; ctx.setLineDash([12, 10]);
    ctx.beginPath();
    const path = [...(opts.depot ? [opts.depot] : []), ...opts.route];
    path.forEach((p, i) => { const q = at(p.lat, p.lng); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
    ctx.stroke(); ctx.setLineDash([]);
  }
  if (opts.depot) {
    const d = at(opts.depot.lat, opts.depot.lng);
    ctx.fillStyle = "#2b2b33"; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(d.x, d.y, 14, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#fff"; ctx.font = font(13, 800); ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("D", d.x, d.y + 1);
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  }
  for (const p of pts) {
    const q = at(p.lat, p.lng);
    if (opts.labels !== false) {
      ctx.font = font(13, 600);
      const label = p.name.length > 30 ? `${p.name.slice(0, 29)}…` : p.name;
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = "rgba(10,10,12,.78)"; ctx.fillRect(q.x + 20, q.y - 11, tw + 12, 22);
      ctx.fillStyle = "#f2f2f4"; ctx.fillText(label, q.x + 26, q.y + 5);
    }
  }
  for (const p of pts) {
    const q = at(p.lat, p.lng);
    ctx.fillStyle = p.color; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(q.x, q.y, 16, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#fff"; ctx.font = font(14, 800); ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(String(p.n), q.x, q.y + 1); ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  }
  ctx.fillStyle = "rgba(0,0,0,.55)"; ctx.fillRect(ox + W - 150, oy + H - 22, 150, 22);
  ctx.fillStyle = "#bbb"; ctx.font = font(12); ctx.fillText("© OpenStreetMap", ox + W - 140, oy + H - 7);
  ctx.restore();
}

/** Foto con el mapa a la izquierda y la lista a la derecha. */
export async function mapReportPng(o: {
  title: string; subtitle: string; stops: ExportStop[]; legend: ExportLegend; footer?: string;
  depot?: { lat: number; lng: number }; route?: { lat: number; lng: number }[];
}): Promise<Blob> {
  const MAPW = 1300, MAPH = 1000, PW = 760, PAD = 32;
  const m = document.createElement("canvas").getContext("2d")!;
  const hh = header(m, o.title, o.subtitle, 0, 0, PW - PAD * 2, false);
  const lh = drawStops(m, o.stops, 0, 0, PW - PAD * 2, false);
  const H = Math.max(MAPH + 70, hh + lh + PAD * 2 + 40);
  const c = document.createElement("canvas");
  c.width = MAPW + PW; c.height = H;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = BG; ctx.fillRect(0, 0, c.width, c.height);
  await drawMap(ctx, o.stops, 0, 0, MAPW, MAPH, { depot: o.depot, route: o.route });
  ctx.fillStyle = PANEL; ctx.fillRect(0, MAPH, MAPW, H - MAPH);
  legend(ctx, o.legend, 24, MAPH + 34, MAPW - 48);
  if (o.footer) { ctx.font = font(13); ctx.fillStyle = MUTED; ctx.fillText(o.footer, 24, H - 18); }
  ctx.fillStyle = PANEL; ctx.fillRect(MAPW, 0, PW, H);
  ctx.strokeStyle = LINE; ctx.beginPath(); ctx.moveTo(MAPW, 0); ctx.lineTo(MAPW, H); ctx.stroke();
  const h1 = header(ctx, o.title, o.subtitle, MAPW + PAD, PAD - 6, PW - PAD * 2, true);
  drawStops(ctx, o.stops, MAPW + PAD, PAD + h1, PW - PAD * 2, true);
  return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("No se pudo armar la foto"))), "image/png"));
}

/** Foto de una lista (sin mapa), en dos columnas si es larga. */
export async function listReportPng(o: { title: string; subtitle: string; stops: ExportStop[]; legend?: ExportLegend; footer?: string }): Promise<Blob> {
  const COLW = 760, PAD = 36;
  const m = document.createElement("canvas").getContext("2d")!;
  const heights = o.stops.map((s) => drawStops(m, [s], 0, 0, COLW, false));
  const total = heights.reduce((a, b) => a + b, 0);
  const cols = total > 2400 ? 2 : 1;
  // repartir en columnas parejas, sin cortar paradas
  const colStops: ExportStop[][] = Array.from({ length: cols }, () => []);
  const colH = Array(cols).fill(0);
  let ci = 0;
  o.stops.forEach((s, i) => { if (cols > 1 && ci === 0 && colH[0] > total / 2) ci = 1; colStops[ci].push(s); colH[ci] += heights[i]; });
  const W = cols * COLW + (cols + 1) * PAD;
  const hh = header(m, o.title, o.subtitle, 0, 0, W - PAD * 2, false);
  const H = PAD + hh + Math.max(...colH, 40) + (o.legend ? 50 : 0) + (o.footer ? 34 : 0) + PAD;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
  header(ctx, o.title, o.subtitle, PAD, PAD - 6, W - PAD * 2, true);
  let y0 = PAD + hh;
  if (o.legend) { legend(ctx, o.legend, PAD, y0 + 6, W - PAD * 2); y0 += 44; }
  colStops.forEach((cs, i) => drawStops(ctx, cs, PAD + i * (COLW + PAD), y0, COLW, true));
  if (!o.stops.length) { ctx.font = font(18); ctx.fillStyle = MUTED; ctx.fillText("No hay nada pendiente.", PAD, y0 + 30); }
  if (o.footer) { ctx.font = font(13); ctx.fillStyle = MUTED; ctx.fillText(o.footer, PAD, H - 20); }
  return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("No se pudo armar la foto"))), "image/png"));
}

export function downloadBlob(b: Blob, name: string) {
  const url = URL.createObjectURL(b);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export const stamp = () => {
  const d = new Date();
  return {
    text: d.toLocaleString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }),
    file: d.toISOString().slice(0, 16).replace(/[-:T]/g, "").replace(/^(\d{8})(\d{4})$/, "$1-$2"),
  };
};

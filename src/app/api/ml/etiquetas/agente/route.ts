import { NextResponse, type NextRequest } from "next/server";
import { createClient as createAnon } from "@supabase/supabase-js";
import QRCode from "qrcode";
import { tokenRpc } from "@/lib/ml-rpc";
import { mlClient } from "@/lib/ml/client";
import { pendingLabels } from "@/lib/ml/labels";
import { labelPrefs } from "@/lib/ml/prefs";
import { buildLabelPdf } from "@/lib/ml/label-sheet";

export const maxDuration = 120;

/**
 * Agente de impresión (programita en la PC del depósito, sin Chrome):
 *   GET  → 200 con el PDF de las hojas para imprimir (header X-Shipments) · 204 si no hay nada (X-Next: segundos hasta volver a mirar)
 *   POST {ids} → las hojas salieron de la impresora: no se vuelven a imprimir
 * Se identifica con el token de impresora (Mercado Libre → Ajustes → Etiquetas).
 */
const anon = () => createAnon(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
const tokenOf = (req: NextRequest) => (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
const printer = async (token: string, action: string, data: Record<string, unknown> = {}) => {
  const r = await anon().rpc("ml_printer", { p_token: token, p_action: action, p_data: data });
  if (r.error) throw new Error(r.error.message);
  return r.data as Record<string, unknown>;
};
const arHour = () => new Date(Date.now() - 3 * 3600e3).getUTCHours();
const noStore = { "cache-control": "no-store" };

async function assets(p: ReturnType<typeof labelPrefs>, req: NextRequest) {
  const [logo, qr] = await Promise.all([
    p.card && p.logo ? fetch(new URL("/brand/remito-logo.jpg", req.nextUrl.origin)).then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null)).catch(() => null) : null,
    p.card && p.cardQr ? QRCode.toBuffer("https://myaccount.mercadolibre.com.ar/my_purchases/list", { margin: 0, width: 300 }).then((b) => new Uint8Array(b)).catch(() => null) : null,
  ]);
  return { logo, qr };
}

const TEST_LABEL = {
  shipment: 0, orders: [0], buyer: "PRUEBA", logistic: "Hoja de prueba", deadline: null, reprint: false,
  items: [
    { title: "Producto de prueba — así se ve el contenido del paquete", qty: 2, variation: "Color: Blanco", sku: "PRUEBA-1" },
    { title: "Segundo producto de prueba", qty: 1, variation: null, sku: null },
  ],
};
/** Etiqueta de 10 x 15 cm inventada, para probar la impresora sin gastar una de ML. */
async function testLabelPdf() {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const d = await PDFDocument.create();
  const pg = d.addPage([283.5, 425.2]);
  const b = await d.embedFont(StandardFonts.HelveticaBold), r = await d.embedFont(StandardFonts.Helvetica);
  pg.drawRectangle({ x: 6, y: 6, width: 271.5, height: 413.2, borderWidth: 1.5, borderColor: rgb(0, 0, 0) });
  pg.drawText("ETIQUETA DE PRUEBA", { x: 20, y: 390, size: 18, font: b });
  pg.drawText("No pegar en ningun paquete", { x: 20, y: 370, size: 10, font: r });
  for (let i = 0; i < 46; i++) if ((i * 7) % 3) pg.drawRectangle({ x: 30 + i * 4.8, y: 250, width: (i % 4) + 1.2, height: 90, color: rgb(0, 0, 0) });
  pg.drawText("Si este codigo se ve entero, la etiqueta real tambien.", { x: 20, y: 228, size: 9, font: r });
  pg.drawText("Destinatario: Cliente de prueba", { x: 20, y: 180, size: 12, font: b });
  pg.drawText("Calle Falsa 123 - CABA", { x: 20, y: 162, size: 11, font: r });
  pg.drawText("CP 1406", { x: 20, y: 30, size: 11, font: b });
  return d.save();
}

export async function GET(req: NextRequest) {
  const token = tokenOf(req);
  if (token.length < 32) return NextResponse.json({ error: "Falta el token de la impresora" }, { status: 401 });
  let st: Record<string, unknown>;
  try { st = await printer(token, "state", { pc: req.nextUrl.searchParams.get("pc") ?? null }); } catch { return NextResponse.json({ error: "Token inválido: generá el instalador de nuevo" }, { status: 401 }); }
  const p = labelPrefs(st.prefs);
  // el programa pregunta cada minuto (así la hoja de prueba y las ventas salen enseguida); "cada X min" es para la pestaña de Chrome
  const next = "60";
  // hoja de prueba pedida desde Ajustes (envío 0): sale aunque esté fuera de horario
  if ((Array.isArray(st.downloaded) ? st.downloaded : []).map(Number).includes(0)) {
    const out = await buildLabelPdf([{ p: TEST_LABEL, pdf: await testLabelPdf() }], p, await assets(p, req));
    if (out.pdf) return new NextResponse(Buffer.from(out.pdf), { headers: { ...noStore, "content-type": "application/pdf", "x-shipments": "0", "x-next": "20" } });
  }
  if (!(arHour() >= p.hoursFrom && arHour() < p.hoursTo)) return new NextResponse(null, { status: 204, headers: { ...noStore, "x-next": next, "x-status": "fuera de horario" } });
  const ml = await mlClient(tokenRpc(token));
  if (!ml) return NextResponse.json({ error: "Mercado Libre no está conectado" }, { status: 409, headers: { "x-next": "300" } });

  const ids = (x: unknown) => new Set((Array.isArray(x) ? x : []).map(Number));
  const list = (await pendingLabels(ml, p, ids(st.printed), ids(st.downloaded))).slice(0, 20);
  if (!list.length) return new NextResponse(null, { status: 204, headers: { ...noStore, "x-next": next } });

  // bajar las etiquetas de ML (al bajarlas, ML las marca impresas: se anotan como bajadas para no perderlas)
  const got: { p: (typeof list)[number]; pdf: Uint8Array }[] = [];
  for (const it of list) {
    const r = await ml.raw(`/shipment_labels?shipment_ids=${it.shipment}&response_type=pdf`).catch(() => null);
    if (r?.ok) got.push({ p: it, pdf: new Uint8Array(await r.arrayBuffer()) });
  }
  if (!got.length) return new NextResponse(null, { status: 204, headers: { ...noStore, "x-next": next, "x-status": "no se pudo bajar ninguna etiqueta" } });
  await printer(token, "downloaded", { ids: got.map((g) => g.p.shipment) }).catch(() => null);

  const out = await buildLabelPdf(got, p, await assets(p, req));
  if (!out.pdf) return new NextResponse(null, { status: 204, headers: { ...noStore, "x-next": next, "x-status": "no se pudo armar la hoja" } });
  return new NextResponse(Buffer.from(out.pdf), {
    headers: { ...noStore, "content-type": "application/pdf", "x-shipments": out.shipments.join(","), "x-next": "20", "content-disposition": `inline; filename="etiquetas.pdf"` },
  });
}

export async function POST(req: NextRequest) {
  const token = tokenOf(req);
  if (token.length < 32) return NextResponse.json({ error: "Falta el token de la impresora" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { ids?: unknown };
  const ids = (Array.isArray(body.ids) ? body.ids : String(body.ids ?? "").split(",")).map(Number).filter((n) => Number.isInteger(n) && n >= 0).slice(0, 100); // 0 = hoja de prueba
  try { return NextResponse.json(await printer(token, "printed", { ids })); } catch { return NextResponse.json({ error: "Token inválido" }, { status: 401 }); }
}

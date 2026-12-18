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

export async function GET(req: NextRequest) {
  const token = tokenOf(req);
  if (token.length < 32) return NextResponse.json({ error: "Falta el token de la impresora" }, { status: 401 });
  let st: Record<string, unknown>;
  try { st = await printer(token, "state", { pc: req.nextUrl.searchParams.get("pc") ?? null }); } catch { return NextResponse.json({ error: "Token inválido: generá el instalador de nuevo" }, { status: 401 }); }
  const p = labelPrefs(st.prefs);
  const next = String(p.every * 60);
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

  const [logo, qr] = await Promise.all([
    p.card && p.logo ? fetch(new URL("/brand/remito-logo.jpg", req.nextUrl.origin)).then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null)).catch(() => null) : null,
    p.card && p.cardQr ? QRCode.toBuffer("https://myaccount.mercadolibre.com.ar/my_purchases/list", { margin: 0, width: 300 }).then((b) => new Uint8Array(b)).catch(() => null) : null,
  ]);
  const out = await buildLabelPdf(got, p, { logo, qr });
  if (!out.pdf) return new NextResponse(null, { status: 204, headers: { ...noStore, "x-next": next, "x-status": "no se pudo armar la hoja" } });
  return new NextResponse(Buffer.from(out.pdf), {
    headers: { ...noStore, "content-type": "application/pdf", "x-shipments": out.shipments.join(","), "x-next": "20", "content-disposition": `inline; filename="etiquetas.pdf"` },
  });
}

export async function POST(req: NextRequest) {
  const token = tokenOf(req);
  if (token.length < 32) return NextResponse.json({ error: "Falta el token de la impresora" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { ids?: unknown };
  const ids = (Array.isArray(body.ids) ? body.ids : String(body.ids ?? "").split(",")).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 100);
  try { return NextResponse.json(await printer(token, "printed", { ids })); } catch { return NextResponse.json({ error: "Token inválido" }, { status: 401 }); }
}

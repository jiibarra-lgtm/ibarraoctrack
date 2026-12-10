import { NextResponse, type NextRequest } from "next/server";
import { requireOrg } from "@/lib/session";
import { sessionRpc } from "@/lib/ml-rpc";
import { mlClient } from "@/lib/ml/client";

/** PDF de la etiqueta de un envío (para armar la hoja); queda anotado como bajado hasta que se confirme la impresión. */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^\d{6,20}$/.test(id)) return NextResponse.json({ error: "Envío inválido" }, { status: 400 });
  const s = await requireOrg();
  const ml = await mlClient(sessionRpc(s.supabase, s.org.org_id));
  if (!ml) return NextResponse.json({ error: "Mercado Libre no está conectado" }, { status: 409 });
  const r = await ml.raw(`/shipment_labels?shipment_ids=${id}&response_type=pdf`);
  if (!r.ok) return NextResponse.json({ error: `Mercado Libre respondió ${r.status}` }, { status: 502 });
  const order = req.nextUrl.searchParams.get("order");
  // se anota siempre (también en vista previa): al bajarla, ML la marca como impresa y si no, la automática no la vería más
  await s.supabase.from("ml_label_prints").upsert({ org_id: s.org.org_id, shipment_id: Number(id), order_id: order && /^\d+$/.test(order) ? Number(order) : null }, { onConflict: "org_id,shipment_id", ignoreDuplicates: true });
  return new NextResponse(await r.arrayBuffer(), { headers: { "content-type": "application/pdf", "cache-control": "no-store" } });
}

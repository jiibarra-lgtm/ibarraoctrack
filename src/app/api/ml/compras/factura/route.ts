import { NextResponse, type NextRequest } from "next/server";
import { requireOrg } from "@/lib/session";
import { sessionRpc } from "@/lib/ml-rpc";
import { mlClient } from "@/lib/ml/client";

/** PDF de la factura de una compra de ML (la que el vendedor subió a la compra o mandó por mensaje). */
export async function GET(req: NextRequest) {
  let pack = req.nextUrl.searchParams.get("pack") ?? "";
  const order = req.nextUrl.searchParams.get("order") ?? "";
  const s = await requireOrg();
type Doc = { source?: string; file_id?: string; filename?: string; pack?: string };
  let inv = null as Doc | null;
  if (/^[0-9a-f-]{36}$/i.test(order)) {
    // desde el checker: la factura anotada en la compra
    const { data } = await s.supabase.from("ml_orders").select("invoice_doc, api_ids").eq("org_id", s.org.org_id).eq("id", order).maybeSingle();
    inv = (data?.invoice_doc ?? null) as Doc | null;
    pack = inv?.pack ?? "";
    if (inv?.file_id && !pack && inv.source !== "mensaje") {
      // detectada por el bot de mensajes: el pack es el de la conversación
      const ids = (data?.api_ids ?? []) as string[];
      const { data: l } = await s.supabase.from("ml_msg_log").select("ref").eq("org_id", s.org.org_id).eq("kind", "compra_factura").in("ref", ids.length ? ids : ["-"]).limit(1).maybeSingle();
      pack = l?.ref ?? ids[0] ?? "";
    }
  } else {
    if (!/^\d{6,22}$/.test(pack)) return NextResponse.json({ error: "Compra inválida" }, { status: 400 });
    const { data } = await s.supabase.from("ml_msg_log").select("invoice").eq("org_id", s.org.org_id).eq("kind", "compra_factura").eq("ref", pack).maybeSingle();
    inv = (data?.invoice ?? null) as Doc | null;
  }
  if (!inv?.file_id) return NextResponse.json({ error: "Todavía no llegó la factura" }, { status: 404 });
  const ml = await mlClient(sessionRpc(s.supabase, s.org.org_id));
  if (!ml) return NextResponse.json({ error: "Mercado Libre no está conectado" }, { status: 409 });
  const path = inv.source === "mensaje"
    ? `/messages/attachments/${encodeURIComponent(inv.file_id)}?tag=post_sale&site_id=MLA`
    : `/packs/${pack}/fiscal_documents/${encodeURIComponent(inv.file_id)}`;
  const r = await ml.raw(path);
  if (!r.ok) return NextResponse.json({ error: `Mercado Libre respondió ${r.status}` }, { status: 502 });
  const name = (inv.filename ?? `factura-${pack}.pdf`).replace(/[^\w.\-]/g, "_");
  return new NextResponse(await r.arrayBuffer(), { headers: { "content-type": r.headers.get("content-type") ?? "application/pdf", "content-disposition": `inline; filename="${name}"`, "cache-control": "no-store" } });
}

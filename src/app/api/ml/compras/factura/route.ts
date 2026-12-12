import { NextResponse, type NextRequest } from "next/server";
import { requireOrg } from "@/lib/session";
import { sessionRpc } from "@/lib/ml-rpc";
import { mlClient } from "@/lib/ml/client";

/** PDF de la factura de una compra de ML (la que el vendedor subió a la compra o mandó por mensaje). */
export async function GET(req: NextRequest) {
  const pack = req.nextUrl.searchParams.get("pack") ?? "";
  if (!/^\d{6,22}$/.test(pack)) return NextResponse.json({ error: "Compra inválida" }, { status: 400 });
  const s = await requireOrg();
  const { data } = await s.supabase.from("ml_msg_log").select("invoice").eq("org_id", s.org.org_id).eq("kind", "compra_factura").eq("ref", pack).maybeSingle();
  const inv = data?.invoice as { source?: string; file_id?: string; filename?: string } | null;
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

import { NextResponse, type NextRequest } from "next/server";
import { requireOrg } from "@/lib/session";

/** Confirma que las hojas salieron de la impresora: no se vuelven a imprimir solas. */
export async function POST(req: NextRequest) {
  const s = await requireOrg();
  const body = (await req.json().catch(() => ({}))) as { ids?: unknown };
  const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 100);
  if (!ids.length) return NextResponse.json({ ok: true, n: 0 });
  const { error } = await s.supabase.from("ml_label_prints")
    .upsert(ids.map((id) => ({ org_id: s.org.org_id, shipment_id: id, printed_at: new Date().toISOString() })), { onConflict: "org_id,shipment_id" });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await s.supabase.rpc("ml_label_prints_prune").then(() => null, () => null);
  return NextResponse.json({ ok: true, n: ids.length });
}

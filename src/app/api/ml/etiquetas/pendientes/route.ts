import { NextResponse } from "next/server";
import { requireOrg } from "@/lib/session";
import { sessionRpc } from "@/lib/ml-rpc";
import { mlClient } from "@/lib/ml/client";
import { pendingLabels } from "@/lib/ml/labels";
import { labelPrefs } from "@/lib/ml/prefs";

export const maxDuration = 60;

export type { PendingLabel } from "@/lib/ml/labels";

/**
 * Ventas listas para despachar cuya etiqueta todavía no se imprimió desde la app (para la impresión automática).
 * Respeta la configuración de etiquetas (Flex / Colecta). Las que se bajaron pero no se confirmó la impresión vuelven a salir.
 */
export async function GET() {
  const s = await requireOrg();
  const ml = await mlClient(sessionRpc(s.supabase, s.org.org_id));
  if (!ml) return NextResponse.json({ error: "Mercado Libre no está conectado" }, { status: 409 });
  const [{ data: st }, { data: done }] = await Promise.all([
    s.supabase.from("ml_settings").select("label_prefs").eq("org_id", s.org.org_id).maybeSingle(),
    s.supabase.from("ml_label_prints").select("shipment_id, printed_at").eq("org_id", s.org.org_id).gte("downloaded_at", new Date(Date.now() - 20 * 864e5).toISOString()),
  ]);
  const p = labelPrefs(st?.label_prefs);
  const printed = new Set((done ?? []).filter((d) => d.printed_at).map((d) => Number(d.shipment_id)));
  const downloaded = new Set((done ?? []).filter((d) => !d.printed_at).map((d) => Number(d.shipment_id)));

  const out = await pendingLabels(ml, p, printed, downloaded);
  return NextResponse.json({ labels: out, checked_at: new Date().toISOString() }, { headers: { "cache-control": "no-store" } });
}

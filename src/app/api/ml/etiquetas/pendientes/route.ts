import { NextResponse } from "next/server";
import { requireOrg } from "@/lib/session";
import { sessionRpc } from "@/lib/ml-rpc";
import { mlClient, pool, type ApiShipment } from "@/lib/ml/client";
import { recentSales } from "@/lib/ml/sync";
import { labelPrefs } from "@/lib/ml/prefs";

export const maxDuration = 60;

type Item = { item: { id: string; title: string; variation_attributes?: { name: string; value_name: string | null }[]; seller_sku?: string | null }; quantity: number };
export type PendingLabel = {
  shipment: number; orders: number[]; buyer: string | null; logistic: string; deadline: string | null; reprint: boolean;
  items: { title: string; qty: number; variation: string | null; sku: string | null }[];
};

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

  const orders = (await recentSales(ml, 7)).filter((o) => o.status === "paid" && o.shipping?.id);
  const byShip = new Map<number, typeof orders>();
  for (const o of orders) { const id = o.shipping!.id!; if (!printed.has(id)) byShip.set(id, [...(byShip.get(id) ?? []), o]); }
  const out: PendingLabel[] = [];
  await pool([...byShip.keys()].slice(0, 80), 6, async (id) => {
    const r = await ml.get<ApiShipment>(`/shipments/${id}`);
    if (!r.ok) return;
    const sh = r.data;
    if (sh.status !== "ready_to_ship" || sh.logistic_type === "fulfillment") return;
    if (sh.logistic_type === "self_service" ? !p.flex : !p.colecta) return;
    // nuevas (sin imprimir en ML) o bajadas por la app sin confirmar que salieron de la impresora
    const fresh = sh.substatus === "ready_to_print";
    if (!fresh && !downloaded.has(id)) return;
    const os = byShip.get(id)!;
    out.push({
      shipment: id, orders: os.map((o) => o.id), buyer: os[0].buyer?.nickname ?? null, reprint: !fresh,
      logistic: ({ self_service: "Flex", cross_docking: "Colecta", xd_drop_off: "Despacho en agencia", drop_off: "Despacho en correo" } as Record<string, string>)[sh.logistic_type ?? ""] ?? sh.logistic_type ?? "",
      deadline: sh.lead_time?.estimated_handling_limit?.date ?? null,
      items: os.flatMap((o) => (o.order_items as unknown as Item[]).map((it) => ({
        title: it.item.title, qty: it.quantity, sku: it.item.seller_sku ?? null,
        variation: (it.item.variation_attributes ?? []).map((v) => `${v.name}: ${v.value_name ?? ""}`).join(" · ") || null,
      }))),
    });
  });
  out.sort((a, b) => (a.deadline ?? "").localeCompare(b.deadline ?? "") || a.shipment - b.shipment);
  return NextResponse.json({ labels: out, checked_at: new Date().toISOString() }, { headers: { "cache-control": "no-store" } });
}

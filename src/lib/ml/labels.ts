import type { Ml } from "@/lib/ml/client";
import { pool, type ApiShipment } from "@/lib/ml/client";
import { recentSales } from "@/lib/ml/sync";
import type { LabelPrefs } from "@/lib/ml/prefs";

type Item = { item: { id: string; title: string; variation_attributes?: { name: string; value_name: string | null }[]; seller_sku?: string | null }; quantity: number };
export type PendingLabel = {
  shipment: number; orders: number[]; buyer: string | null; logistic: string; deadline: string | null; reprint: boolean;
  items: { title: string; qty: number; variation: string | null; sku: string | null }[];
};

/**
 * Ventas listas para despachar cuya etiqueta todavía no se imprimió desde la app.
 * Respeta la configuración (Flex / Colecta). Las bajadas sin confirmar que salieron de la impresora vuelven a salir.
 */
export async function pendingLabels(ml: Ml, p: LabelPrefs, printed: Set<number>, downloaded: Set<number>): Promise<PendingLabel[]> {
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
  if (p.sortBy === "producto") out.sort((a, b) => (a.items[0]?.title ?? "").localeCompare(b.items[0]?.title ?? ""));
  return out;
}

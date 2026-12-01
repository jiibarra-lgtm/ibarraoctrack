import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

const short = (d: string) => d.replace(/\s+/g, " ").trim().split(" ").slice(0, 5).join(" ").toLowerCase().replace(/[,.;:]+$/, "");

/** "Faltan 1.350 toallas intercaladas · 20 detergentes": lo que queda por entregar de cada OC, en una línea. */
export async function loadMissingLines(sb: SupabaseClient, poIds: string[]): Promise<Map<string, { text: string; lines: number }>> {
  const out = new Map<string, { text: string; lines: number }>();
  if (!poIds.length) return out;
  const ids = [...new Set(poIds)].slice(0, 400);
  const chunks = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, i * 100 + 100));
  const res = await Promise.all(chunks.map((c) => Promise.all([
    sb.from("purchase_order_items").select("id, purchase_order_id, line_number, option_number, description_original, quantity").in("purchase_order_id", c).order("line_number"),
    sb.from("po_item_delivery").select("purchase_order_item_id, delivered_qty").in("purchase_order_id", c),
  ])));
  const done = new Map<string, number>();
  const items: { id: string; purchase_order_id: string; description_original: string; quantity: string }[] = [];
  for (const [it, pr] of res) {
    (pr.data ?? []).forEach((x) => done.set(x.purchase_order_item_id as string, Number(x.delivered_qty)));
    items.push(...((it.data ?? []) as typeof items));
  }
  const by = new Map<string, string[]>();
  for (const i of items) {
    const left = Number(i.quantity) - (done.get(i.id) ?? 0);
    if (left <= 0) continue;
    const l = by.get(i.purchase_order_id) ?? [];
    l.push(`${left.toLocaleString("es-AR")} ${short(i.description_original)}`);
    by.set(i.purchase_order_id, l);
  }
  by.forEach((l, id) => out.set(id, { text: l.slice(0, 4).join(" · ") + (l.length > 4 ? ` y ${l.length - 4} más` : ""), lines: l.length }));
  return out;
}

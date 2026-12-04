import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type Recipient = { key: string; name: string; address: string | null; cuit: string | null; iva: string | null; customer_id?: string };

/** Destinatarios guardados (los del remito) + organismos, sin repetir. */
export async function loadRecipients(sb: SupabaseClient, org: string): Promise<Recipient[]> {
  const [{ data: placesRows }, { data: customers }] = await Promise.all([
    sb.from("remito_places").select("id, name, address, cuit, iva_condition, customer_id").eq("org_id", org).order("name"),
    sb.from("customers").select("id, name, address, cuit").eq("org_id", org).order("name").limit(1000),
  ]);
  const norm = (x: string) => x.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const seen = new Set<string>();
  const out: Recipient[] = [];
  (placesRows ?? []).forEach((p) => { seen.add(norm(p.name)); out.push({ key: `p:${p.id}`, name: p.name, address: p.address, cuit: p.cuit, iva: p.iva_condition, customer_id: p.customer_id ?? undefined }); });
  (customers ?? []).forEach((c) => { if (!seen.has(norm(c.name))) out.push({ key: `c:${c.id}`, name: c.name, address: c.address, cuit: c.cuit, iva: null, customer_id: c.id }); });
  return out.sort((a, b) => a.name.localeCompare(b.name, "es"));
}

import type { Metadata } from "next";
import { requireOrg } from "@/lib/session";
import { PageHeader } from "@/components/ui/primitives";
import { buildContacts, type ItemForContacts, type PoForContacts } from "@/lib/contacts";
import { ContactsView } from "./contacts-ui";

export const metadata: Metadata = { title: "Contactos" };

export default async function ContactosPage() {
  const s = await requireOrg();
  const org = s.org.org_id;
  const [{ data: posData }, { data: custs }] = await Promise.all([
    s.supabase.from("purchase_orders")
      .select("id, bac_number, issue_date, customer_id, dependencia, jurisdiction, buyer_phone, buyer_address, buyer_notes, delivery_place, authorizers")
      .eq("org_id", org).neq("status", "anulada").order("issue_date", { ascending: false }).limit(1500),
    s.supabase.from("customers").select("id, name, cuit").eq("org_id", org).limit(2000),
  ]);
  const pos = (posData ?? []) as PoForContacts[];
  const items: ItemForContacts[] = [];
  const ids = pos.map((p) => p.id);
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await s.supabase.from("purchase_order_items").select("purchase_order_id, delivery_phone, delivery_address, delivery_notes")
      .in("purchase_order_id", ids.slice(i, i + 200)).limit(5000);
    items.push(...((data ?? []) as ItemForContacts[]));
  }
  const customers = new Map((custs ?? []).map((c) => [c.id as string, { name: c.name as string, cuit: (c.cuit as string | null) ?? null }]));
  const list = buildContacts(pos, items, customers);
  return (
    <>
      <PageHeader title="Contactos" description={`Teléfonos, personas, horarios y direcciones de cada organismo, sacados de las ${pos.length} órdenes de compra cargadas. Se actualiza solo con cada OC nueva.`} />
      <ContactsView list={list} />
    </>
  );
}

import type { Metadata } from "next";
import { requireOrg, canWrite } from "@/lib/session";
import { PageHeader } from "@/components/ui/primitives";
import { PriceList, type PriceItem } from "./price-list";

export const metadata: Metadata = { title: "Lista de precios" };

export default async function PricesPage() {
  const s = await requireOrg();
  const { data } = await s.supabase.from("price_list").select("id, name, brand, presentation, unit, rubro, price, cost, active, updated_at").eq("org_id", s.org.org_id).order("name").limit(5000);
  return (
    <>
      <PageHeader title="Lista de precios" description="Los precios que usa el cotizador (sin IVA). Vinieron del cotizador anterior; cambialos acá o tildá «Guardar estos precios en la lista» al cotizar." />
      <PriceList items={(data ?? []) as PriceItem[]} canEdit={canWrite(s.org.role)} />
    </>
  );
}

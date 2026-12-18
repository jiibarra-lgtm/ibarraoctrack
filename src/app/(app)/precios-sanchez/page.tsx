import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/primitives";
import { requireOrg } from "@/lib/session";
import { SanchezList } from "./sanchez-list";

export const metadata: Metadata = { title: "Precios Sánchez" };

/** Lista de precios de Sánchez (limpieza y bazar), con tu costo: lista menos descuento, más IVA. */
export default async function PreciosSanchezPage() {
  await requireOrg();
  return (
    <>
      <PageHeader title="Precios Sánchez" description="Lista de precios de limpieza y bazar. Tu costo = precio de lista menos tu descuento, más IVA. Tocá un artículo para ver la cuenta." />
      <SanchezList />
    </>
  );
}

import type { Metadata } from "next";
import { requireOrg, canWrite } from "@/lib/session";
import { PageHeader } from "@/components/ui/primitives";
import { loadQuoteSettings } from "@/lib/quote-load";
import { QuoteSettingsForm } from "./form";

export const metadata: Metadata = { title: "Ajustes del cotizador" };

export default async function QuoteSettingsPage() {
  const s = await requireOrg();
  const set = await loadQuoteSettings(s.supabase, s.org.org_id);
  return (
    <>
      <PageHeader title="Ajustes del cotizador" description={`Lo que sale por defecto en cada presupuesto nuevo. El próximo número es P-${String(set.next_number).padStart(4, "0")}. El membrete (nombre, CUIT, dirección) es el mismo del remito.`} />
      <QuoteSettingsForm initial={set} canEdit={canWrite(s.org.role)} />
    </>
  );
}

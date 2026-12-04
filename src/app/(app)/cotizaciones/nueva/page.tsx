import type { Metadata } from "next";
import { requireOrg, canWrite } from "@/lib/session";
import { Card, PageHeader } from "@/components/ui/primitives";
import { loadIssuer, loadQuoteSettings } from "@/lib/quote-load";
import { loadRecipients } from "@/lib/recipients";
import { todayBA } from "@/lib/quotes";
import { QuoteForm } from "../quote-form";

export const metadata: Metadata = { title: "Nuevo presupuesto" };

export default async function NewQuotePage() {
  const s = await requireOrg();
  if (!(canWrite(s.org.role) || s.org.role === "logistica")) return <Card className="p-6 text-sm text-fg-muted">Tu rol no permite cotizar.</Card>;
  const [recipients, issuer, set] = await Promise.all([loadRecipients(s.supabase, s.org.org_id), loadIssuer(s.supabase, s.org.org_id), loadQuoteSettings(s.supabase, s.org.org_id)]);
  return (
    <>
      <PageHeader title="Nuevo presupuesto" description="Elegí el cliente, buscá los productos (salen con su último precio) y guardalo. A la derecha ves cómo queda impreso." />
      <QuoteForm recipients={recipients} issuer={issuer} defaults={set} today={todayBA()} nextNumber={set.next_number} />
    </>
  );
}

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireOrg } from "@/lib/session";
import { isUuid } from "@/lib/utils";
import { PageHeader } from "@/components/ui/primitives";
import { loadIssuer, loadQuoteSettings } from "@/lib/quote-load";
import { loadRecipients } from "@/lib/recipients";
import { quoteLabel, todayBA } from "@/lib/quotes";
import { QuoteForm, type QuoteInitial } from "../../quote-form";

export const metadata: Metadata = { title: "Cambiar presupuesto" };

export default async function EditQuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const s = await requireOrg();
  const [{ data: q }, { data: items }, recipients, issuer, set] = await Promise.all([
    s.supabase.from("quotes").select("*").eq("id", id).eq("org_id", s.org.org_id).maybeSingle(),
    s.supabase.from("quote_items").select("description, detail, quantity, unit, unit_price, cost, price_list_id").eq("quote_id", id).order("line_no"),
    loadRecipients(s.supabase, s.org.org_id), loadIssuer(s.supabase, s.org.org_id), loadQuoteSettings(s.supabase, s.org.org_id),
  ]);
  if (!q) notFound();
  if (q.status === "anulado") redirect(`/cotizaciones/${id}`);
  const initial = { ...q, items: items ?? [] } as QuoteInitial;
  return (
    <>
      <PageHeader title={`Cambiar ${quoteLabel(q.number)}`} description="Los cambios quedan anotados en el seguimiento. El link que mandaste al cliente muestra la versión nueva." />
      <QuoteForm recipients={recipients} issuer={issuer} defaults={set} today={todayBA()} nextNumber={q.number} initial={initial} />
    </>
  );
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireOrg } from "@/lib/session";
import { isUuid } from "@/lib/utils";
import { loadQuote } from "@/lib/quote-load";
import { quoteLabel } from "@/lib/quotes";
import { QuoteSheet } from "@/components/quote/quote-sheet";
import { QuotePrintBar } from "./print-bar";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return { title: "Presupuesto" };
  const s = await requireOrg();
  const { data } = await s.supabase.from("quotes").select("number, recipient_name").eq("id", id).maybeSingle();
  // El título es el nombre sugerido del PDF al guardar
  return { title: { absolute: data ? `Presupuesto ${quoteLabel(data.number)} - ${data.recipient_name}` : "Presupuesto" } };
}

export default async function PrintQuote({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const s = await requireOrg();
  const d = await loadQuote(s.supabase, s.org.org_id, id);
  if (!d) notFound();
  return (
    <div className="remito-print-root">
      <style>{`
        @page { size: letter; margin: 0; }
        html, body { background: #e9ece9 !important; }
        .remito-print-root { min-height: 100vh; padding: 84px 0 40px; display: flex; justify-content: center; overflow-x: hidden; }
        .sheet-fit { width: 8.5in; }
        @media screen and (max-width: 860px) {
          .sheet-fit { transform: scale(var(--fit, 1)); transform-origin: top center; height: calc(11in * var(--fit, 1)); }
          .remito-print-root { padding-top: 110px; }
        }
        .remito-print-root .remito-sheet { box-shadow: 0 10px 40px rgba(0,0,0,.15); }
        @media print {
          .sheet-fit { transform: none !important; height: auto !important; }
          html, body { background: #fff !important; }
          .remito-print-root { padding: 0; display: block; min-height: 0; }
          .remito-print-root .remito-sheet { box-shadow: none; }
          .no-print { display: none !important; }
        }
      `}</style>
      <QuotePrintBar id={id} label={`Presupuesto ${quoteLabel(d.row.number)}`} fileName={`Presupuesto ${quoteLabel(d.row.number)} - ${d.sheet.recipient.name || "Ibarra Insumos"}`} />
      <div className="sheet-fit"><QuoteSheet data={d.sheet} qrSvg={d.qrSvg} /></div>
    </div>
  );
}

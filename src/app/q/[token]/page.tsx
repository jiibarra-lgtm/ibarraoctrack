import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { anonDb } from "@/lib/qr-public";
import { QuoteSheet } from "@/components/quote/quote-sheet";
import { quoteLabel, shownStatus, type QuoteSheetData } from "@/lib/quotes";
import type { RemitoIssuer } from "@/lib/remitos";
import { formatDate, formatMoney } from "@/lib/format";
import { FitSheet, PublicDecision } from "./client";

export const metadata: Metadata = { title: "Presupuesto", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Pub = {
  quote: { number: number; issued_on: string; valid_until: string | null; status: string; recipient_name: string; recipient_address: string | null; recipient_cuit: string | null; recipient_iva: string | null; attention: string | null; reference: string | null; notes: string | null; payment_terms: string | null; delivery_terms: string | null; iva_pct: number; show_iva: boolean; total: number; decided_at: string | null };
  items: { description: string; detail: string | null; quantity: number; unit: string | null; unit_price: number }[];
  issuer: RemitoIssuer; footer: string | null; expired: boolean;
};

/** Lo que ve el cliente con el link: el presupuesto (para bajar en PDF) y los botones para aceptarlo o no. */
export default async function PublicQuote({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{24,64}$/.test(token)) notFound();
  const { data } = await anonDb().rpc("quote_public_view", { p_token: token });
  const p = data as Pub | null;
  if (!p) notFound();
  const q = p.quote;
  const sheet: QuoteSheetData = {
    number: q.number, issuedOn: q.issued_on, validUntil: q.valid_until,
    recipient: { name: q.recipient_name, address: q.recipient_address ?? "", iva: q.recipient_iva ?? "", cuit: q.recipient_cuit ?? "", attention: q.attention ?? "" },
    reference: q.reference ?? "", items: p.items.map((i) => ({ description: i.description, detail: i.detail ?? "", quantity: Number(i.quantity), unit: i.unit ?? "", unit_price: Number(i.unit_price) })),
    ivaPct: Number(q.iva_pct), showIva: q.show_iva, notes: q.notes ?? "", paymentTerms: q.payment_terms ?? "", deliveryTerms: q.delivery_terms ?? "",
    footer: p.footer ?? "", issuer: p.issuer, status: shownStatus(q),
  };
  const state = p.expired && (q.status === "borrador" || q.status === "enviado") ? "vencido" : q.status;
  return (
    <div className="min-h-screen bg-[#eef0ee] text-[#1b1d1a]">
      <style>{`@page { size: letter; margin: 0; } @media print { html, body { background: #fff !important; } .no-print { display: none !important; } .print-only { display: block !important; } .fit-sheet { transform: none !important; height: auto !important; width: auto !important; box-shadow: none !important; } }`}</style>
      <div className="no-print mx-auto max-w-3xl px-4 pb-4 pt-6">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#6b6f68]">{p.issuer.name || "Ibarra Insumos"}</p>
        <h1 className="mt-1 text-2xl font-bold">Presupuesto {quoteLabel(q.number)}</h1>
        <p className="mt-1 text-sm text-[#5b5f58]">Para {q.recipient_name} · {formatDate(q.issued_on)}{q.valid_until ? ` · válido hasta el ${formatDate(q.valid_until)}` : ""}</p>
        <p className="mt-2 text-3xl font-bold tabular-nums">{formatMoney(q.total)}<span className="ml-2 text-sm font-normal text-[#6b6f68]">{q.show_iva ? `IVA ${String(q.iva_pct).replace(".", ",")}% incluido` : "+ IVA"}</span></p>
        <PublicDecision token={token} state={state} decidedAt={q.decided_at} />
      </div>
      <FitSheet><QuoteSheet data={sheet} qrCaption="" /></FitSheet>
    </div>
  );
}

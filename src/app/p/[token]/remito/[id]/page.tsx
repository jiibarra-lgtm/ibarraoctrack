import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { anonDb } from "@/lib/qr-public";
import { isUuid } from "@/lib/utils";
import { RemitoSheet } from "@/components/remito/remito-sheet";
import type { RemitoIssuer } from "@/lib/remitos";
import { PortalPrintBar } from "./print-bar";

export const metadata: Metadata = { title: "Remito", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Res = {
  row: { label: string; provisional: boolean; issued_at: string; recipient_name: string; recipient_address: string | null; recipient_iva: string | null; recipient_cuit: string | null; notes: string | null; issuer: RemitoIssuer; po_number: string | null; oc_number: string | null; status: string };
  items: { description: string; quantity: number; detail: string | null; unit_price: number | null }[];
};

export default async function PortalRemito({ params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  if (!/^[a-f0-9]{24,64}$/.test(token) || !isUuid(id)) notFound();
  const { data } = await anonDb().rpc("portal_remito", { p_token: token, p_remito: id });
  const d = data as Res | null;
  if (!d) notFound();
  const r = d.row;
  return (
    <div className="remito-print-root">
      <style>{`
        @page { size: letter; margin: 0; }
        html, body { background: #e9ece9 !important; }
        .remito-print-root { min-height: 100vh; padding: 72px 8px 40px; display: flex; justify-content: center; overflow-x: auto; }
        .remito-print-root .remito-sheet { box-shadow: 0 10px 40px rgba(0,0,0,.15); flex-shrink: 0; }
        @media print {
          html, body { background: #fff !important; }
          .remito-print-root { padding: 0; display: block; min-height: 0; }
          .remito-print-root .remito-sheet { box-shadow: none; }
          .no-print { display: none !important; }
        }
      `}</style>
      <PortalPrintBar back={`/p/${token}`} label={`Remito ${r.label}`} />
      <RemitoSheet data={{
        label: r.label, provisional: r.provisional, issuedAt: r.issued_at,
        recipient: { name: r.recipient_name, address: r.recipient_address ?? "", iva: r.recipient_iva ?? "", cuit: r.recipient_cuit ?? "" },
        items: d.items.map((i) => ({ description: i.description, quantity: String(i.quantity), detail: i.detail ?? "", unit_price: i.unit_price === null ? null : String(i.unit_price) })),
        notes: r.notes ?? "", issuer: r.issuer, poNumber: r.po_number ?? r.oc_number, voided: r.status === "anulado",
      }} qrCaption="" />
    </div>
  );
}

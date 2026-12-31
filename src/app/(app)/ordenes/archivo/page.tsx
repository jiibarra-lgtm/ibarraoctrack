import type { Metadata } from "next";
import Link from "next/link";
import { requireOrg } from "@/lib/session";
import { PageHeader } from "@/components/ui/primitives";
import { cleanOrgName } from "@/lib/contacts";
import { cn } from "@/lib/utils";
import type { OcPdfData } from "@/lib/oc-pdf";
import { OcMonthArchive, type ArchiveOc } from "./archive-ui";

export const metadata: Metadata = { title: "Archivo mensual de OC" };

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

export default async function OcArchivoPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const sp = await searchParams;
  const s = await requireOrg();
  const org = s.org.org_id;
  const { data: all } = await s.supabase.from("purchase_orders").select("issue_date").eq("org_id", org).not("status", "in", "(anulada,borrador)").not("issue_date", "is", null).limit(5000);
  const counts = new Map<string, number>();
  for (const r of all ?? []) { const m = String(r.issue_date).slice(0, 7); counts.set(m, (counts.get(m) ?? 0) + 1); }
  const months = [...counts.keys()].sort().reverse();
  const mes = sp.mes && /^\d{4}-\d{2}$/.test(sp.mes) ? sp.mes : months[0] ?? new Date().toISOString().slice(0, 7);
  const [y, m] = mes.split("-").map(Number);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);

  const { data: pos } = await s.supabase.from("purchase_orders_overview")
    .select("id, bac_number, display_number, issue_date, perfected_date, due_date, bac_status, status, customer_name, dependencia, jurisdiction, process_number, expediente_number, modality, buyer_address, buyer_phone, buyer_notes, delivery_term_text, total_amount, currency, authorizers")
    .eq("org_id", org).gte("issue_date", `${mes}-01`).lt("issue_date", next).not("status", "in", "(anulada,borrador)").order("issue_date").limit(500);
  const ids = (pos ?? []).map((p) => p.id as string);
  const [{ data: docs }, { data: items }] = ids.length ? await Promise.all([
    s.supabase.from("documents").select("purchase_order_id, storage_path, mime_type, created_at").eq("org_id", org).eq("doc_type", "orden_compra").eq("mime_type", "application/pdf").in("purchase_order_id", ids).order("created_at", { ascending: false }),
    s.supabase.from("purchase_order_items").select("purchase_order_id, line_number, description_original, description_normalized, quantity, unit, unit_price, total_amount, delivery_address, delivery_phone, delivery_notes").in("purchase_order_id", ids).order("line_number").limit(5000),
  ]) : [{ data: [] }, { data: [] }];
  const pdfPath = new Map<string, string>();
  for (const d of docs ?? []) if (!pdfPath.has(d.purchase_order_id as string)) pdfPath.set(d.purchase_order_id as string, d.storage_path as string);
  const paths = [...pdfPath.values()];
  const { data: urls } = paths.length ? await s.supabase.storage.from("documents").createSignedUrls(paths, 1800) : { data: [] };
  const urlBy = new Map((urls ?? []).map((u) => [u.path, u.signedUrl]));
  const itemsBy = new Map<string, OcPdfData["items"]>();
  for (const i of items ?? []) {
    const k = i.purchase_order_id as string;
    itemsBy.set(k, [...(itemsBy.get(k) ?? []), {
      line: Number(i.line_number), description: String(i.description_original || i.description_normalized || ""), qty: Number(i.quantity ?? 0), unit: (i.unit as string | null) ?? null,
      price: Number(i.unit_price ?? 0), total: Number(i.total_amount ?? 0), address: (i.delivery_address as string | null) ?? null, phone: (i.delivery_phone as string | null) ?? null, notes: (i.delivery_notes as string | null) ?? null,
    }]);
  }
  const list: ArchiveOc[] = (pos ?? []).map((p) => {
    const path = pdfPath.get(p.id as string);
    const place = cleanOrgName(String(p.customer_name || p.dependencia || "Sin organismo"));
    return {
      id: p.id as string, number: String(p.bac_number || p.display_number), issueDate: p.issue_date as string, status: p.status as string, folder: place, total: Number(p.total_amount ?? 0),
      pdfUrl: path ? urlBy.get(path) ?? null : null,
      data: {
        number: String(p.bac_number || p.display_number), issueDate: p.issue_date as string | null, perfectedDate: p.perfected_date as string | null, dueDate: p.due_date as string | null, bacStatus: p.bac_status as string | null,
        place, jurisdiction: p.jurisdiction ? cleanOrgName(String(p.jurisdiction)) : null, process: p.process_number as string | null, expediente: p.expediente_number as string | null, modality: p.modality as string | null,
        buyerAddress: p.buyer_address as string | null, buyerPhone: p.buyer_phone as string | null, deliveryTerm: p.delivery_term_text as string | null, notes: p.buyer_notes as string | null,
        total: Number(p.total_amount ?? 0), currency: String(p.currency ?? "ARS"), authorizers: (p.authorizers as OcPdfData["authorizers"] | null) ?? [], items: itemsBy.get(p.id as string) ?? [],
      },
    };
  });

  return (
    <>
      <PageHeader breadcrumb={<Link href="/ordenes" className="hover:text-fg">Órdenes de compra</Link>} title="Archivo mensual de OC"
        description="Todas las OC del mes en un ZIP, con una carpeta por hospital. Va el PDF original de BAC; si la OC entró como texto, se arma un PDF con sus datos." />
      <div className="mb-5 flex flex-wrap gap-2">
        {months.slice(0, 18).map((k) => (
          <Link key={k} href={`/ordenes/archivo?mes=${k}`} className={cn("rounded-full border px-3 py-1.5 text-sm", k === mes ? "border-brand bg-brand text-white" : "border-card-border bg-field text-fg-muted hover:text-fg")}>
            {monthLabel(k)} <span className="opacity-70">· {counts.get(k)}</span>
          </Link>
        ))}
      </div>
      <OcMonthArchive key={mes} monthName={monthLabel(mes)} orders={list} />
    </>
  );
}

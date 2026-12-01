import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireOrg } from "@/lib/session";
import { isUuid } from "@/lib/utils";
import { loadRemito } from "@/lib/remito-load";
import { Legajo, type LegajoDoc, type LegajoRemito } from "./legajo";

export const metadata: Metadata = { title: "PDF completo de la OC" };

/** Orden en el PDF: OC → remitos provisorios → remitos originales firmados → PRD → factura → el resto. */
const ORDER: Record<string, number> = { orden_compra: 0, remito_provisorio: 2, remito: 2, remito_oficial: 3, prd: 4, constancia_recepcion: 5, conformidad: 5, factura_emitida: 6, nota_credito: 7, comprobante_pago: 8 };
const SECTION: Record<string, string> = {
  orden_compra: "Orden de compra", remito_provisorio: "Remito provisorio (archivo)", remito: "Remito (archivo)", remito_oficial: "Remito original firmado",
  prd: "PRD · Parte de recepción definitiva", constancia_recepcion: "Constancia de recepción", conformidad: "Conformidad", factura_emitida: "Factura",
  nota_credito: "Nota de crédito", comprobante_pago: "Comprobante de pago",
};

export default async function LegajoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const s = await requireOrg();
  const sb = s.supabase;
  const { data: po } = await sb.from("purchase_orders_overview").select("id, bac_number, display_number, customer_name, dependencia, issue_date, total_amount, currency").eq("id", id).eq("org_id", s.org.org_id).maybeSingle();
  if (!po) notFound();
  const num = String(po.bac_number ?? po.display_number);

  // remitos de esta OC (vinculados o con el número escrito)
  const { data: rems } = await sb.from("remitos").select("id, number, status, signed_document_id")
    .eq("org_id", s.org.org_id).neq("status", "anulado")
    .or(po.bac_number ? `purchase_order_id.eq.${id},oc_number.ilike.${String(po.bac_number).replace(/[%*,()]/g, "")}` : `purchase_order_id.eq.${id}`)
    .order("number");
  const loaded = (await Promise.all((rems ?? []).map((r) => loadRemito(sb, s.org.org_id, r.id)))).filter((x) => x !== null);
  const remitos: LegajoRemito[] = loaded.map((d) => ({ id: d.row.id, label: d.row.label, issued_at: d.row.issued_at, sheet: d.sheet, qrSvg: d.qrSvg, barcodeSvg: d.barcodeSvg, qrCaption: d.qrCaption }));

  // documentos: los de la OC + los firmados de cada remito
  const signedIds = (rems ?? []).map((r) => r.signed_document_id).filter(Boolean) as string[];
  const { data: docsRaw } = await sb.from("documents").select("id, title, doc_type, mime_type, storage_path, created_at, purchase_order_id")
    .eq("org_id", s.org.org_id)
    .or(signedIds.length ? `purchase_order_id.eq.${id},id.in.(${signedIds.join(",")})` : `purchase_order_id.eq.${id}`)
    .order("created_at");
  const docsAll = (docsRaw ?? []).filter((d) => !["cotizacion", "contrato", "factura_proveedor"].includes(d.doc_type));
  const { data: urls } = docsAll.length ? await sb.storage.from("documents").createSignedUrls(docsAll.map((d) => d.storage_path), 900) : { data: [] };
  const urlBy = new Map((urls ?? []).map((u) => [u.path, u.signedUrl]));
  const signedSet = new Set(signedIds);
  const docs: LegajoDoc[] = docsAll
    .map((d) => {
      const type = signedSet.has(d.id) ? "remito_oficial" : d.doc_type;
      return { id: d.id, title: d.title, type, section: SECTION[type] ?? "Otro documento", order: ORDER[type] ?? 9, mime: d.mime_type, url: urlBy.get(d.storage_path) ?? null };
    })
    .filter((d) => d.url)
    .sort((a, b) => a.order - b.order);

  return (
    <Legajo poId={id} number={num} place={String(po.dependencia || po.customer_name || "")} issueDate={po.issue_date} docs={docs} remitos={remitos}
      has={{ oc: docs.some((d) => d.type === "orden_compra"), prd: docs.some((d) => d.type === "prd"), original: docs.some((d) => d.type === "remito_oficial"), factura: docs.some((d) => d.type === "factura_emitida") }} />
  );
}

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toCsv, type Col } from "@/lib/csv";
import { orderRefs } from "@/lib/billing-load";
import { PO_STATUS_LABEL, type PoStatus } from "@/lib/po/schema";

type R = Record<string, unknown>;
type Range = { from?: string; to?: string };
type Def = { label: string; description: string; build: (sb: SupabaseClient, org: string, r: Range) => Promise<string> };

const range = <Q extends { gte: (c: string, v: string) => Q; lte: (c: string, v: string) => Q }>(q: Q, col: string, r: Range) => {
  let x = q;
  if (r.from) x = x.gte(col, r.from);
  if (r.to) x = x.lte(col, r.to);
  return x;
};
const rel = (r: R, k: string, f: string) => ((r[k] as R | null) ?? {})[f];

async function rows(q: PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as R[];
}

export const REPORTS: Record<string, Def> = {
  ordenes: {
    label: "Órdenes de compra", description: "Una fila por orden: número, organismo, fechas, estado e importes.",
    build: async (sb, org, r) => {
      const d = await rows(range(sb.from("purchase_orders_overview").select("*").eq("org_id", org), "issue_date", r).order("issue_date", { ascending: false }).limit(10000));
      return toCsv(d, [
        { header: "OC", value: (x) => x.bac_number ?? x.display_number }, { header: "Interno", value: (x) => x.display_number },
        { header: "Organismo", value: (x) => x.customer_name }, { header: "Autorización", value: (x) => x.issue_date, type: "date" },
        { header: "Fecha límite entrega", value: (x) => x.due_date, type: "date" }, { header: "Estado", value: (x) => PO_STATUS_LABEL[x.status as PoStatus] ?? x.status },
        { header: "Expediente", value: (x) => x.expediente_number }, { header: "Procedimiento", value: (x) => x.process_number },
        { header: "Renglones", value: (x) => x.items_count, type: "number" }, { header: "Moneda", value: (x) => x.currency },
        { header: "Total", value: (x) => x.total_amount ?? x.items_total, type: "money" },
      ]);
    },
  },
  renglones: {
    label: "Renglones", description: "Cada producto adjudicado con cantidad, precio y total.",
    build: async (sb, org, r) => {
      const d = await rows(range(sb.from("purchase_order_items").select("*, purchase_orders!inner(bac_number, issue_date, currency, customers(name))").eq("org_id", org), "purchase_orders.issue_date", r).limit(20000));
      return toCsv(d, [
        { header: "OC", value: (x) => rel(x, "purchase_orders", "bac_number") }, { header: "Autorización", value: (x) => rel(x, "purchase_orders", "issue_date"), type: "date" },
        { header: "Organismo", value: (x) => ((rel(x, "purchase_orders", "customers") as R | null) ?? {}).name },
        { header: "Renglón", value: (x) => x.line_number, type: "number" }, { header: "Opción", value: (x) => x.option_number, type: "number" },
        { header: "Código", value: (x) => x.bac_code }, { header: "Descripción", value: (x) => x.description_original },
        { header: "Cantidad", value: (x) => x.quantity, type: "number" }, { header: "Unidad", value: (x) => x.unit },
        { header: "Precio unitario", value: (x) => x.unit_price, type: "money" }, { header: "Total", value: (x) => x.total_amount, type: "money" },
      ]);
    },
  },
  rentabilidad: {
    label: "Rentabilidad por orden", description: "Venta neta, costos, gastos, ganancia y margen estimado y realizado.",
    build: async (sb, org, r) => {
      const d = await rows(range(sb.from("po_profitability").select("*").eq("org_id", org), "issue_date", r).limit(10000));
      const refs = await orderRefs(sb, d.map((x) => x.purchase_order_id as string));
      return toCsv(d, [
        { header: "OC", value: (x) => refs.get(x.purchase_order_id as string)?.label }, { header: "Organismo", value: (x) => refs.get(x.purchase_order_id as string)?.customer },
        { header: "Autorización", value: (x) => x.issue_date, type: "date" }, { header: "Venta neta", value: (x) => x.sales_net, type: "money" },
        { header: "Costo comprado", value: (x) => x.direct_cost_real, type: "money" }, { header: "Costo estimado total", value: (x) => x.direct_cost_estimated, type: "money" },
        { header: "Gastos", value: (x) => x.other_costs, type: "money" }, { header: "Ganancia estimada", value: (x) => x.operating_profit_estimated, type: "money" },
        { header: "Margen estimado %", value: (x) => x.operating_margin_estimated, type: "number" }, { header: "Markup %", value: (x) => x.markup_estimated, type: "number" },
        { header: "Entregado %", value: (x) => x.delivered_pct, type: "number" }, { header: "Ganancia realizada", value: (x) => x.operating_profit_realized, type: "money" },
      ]);
    },
  },
  compras: {
    label: "Compras a proveedores", description: "Facturas de proveedores, importes y estado de pago.",
    build: async (sb, org, r) => {
      const d = await rows(range(sb.from("purchases").select("*, suppliers(name, cuit)").eq("org_id", org), "invoice_date", r).order("invoice_date", { ascending: false }).limit(10000));
      return toCsv(d, [
        { header: "Fecha", value: (x) => x.invoice_date, type: "date" }, { header: "Proveedor", value: (x) => rel(x, "suppliers", "name") },
        { header: "CUIT", value: (x) => rel(x, "suppliers", "cuit") }, { header: "Comprobante", value: (x) => `${x.point_of_sale ?? ""}-${x.number ?? ""}` },
        { header: "Neto", value: (x) => x.net_amount, type: "money" }, { header: "IVA", value: (x) => x.vat_amount, type: "money" },
        { header: "Otros impuestos", value: (x) => x.other_taxes, type: "money" }, { header: "Total", value: (x) => x.total_amount, type: "money" },
        { header: "Vence", value: (x) => x.due_date, type: "date" }, { header: "Pagada", value: (x) => (x.paid ? "Sí" : "No") },
        { header: "Fecha pago", value: (x) => x.paid_date, type: "date" }, { header: "Estado", value: (x) => x.status },
      ]);
    },
  },
  gastos: {
    label: "Gastos", description: "Flete, embalaje, comisiones y otros, con su categoría.",
    build: async (sb, org, r) => {
      const d = await rows(range(sb.from("costs").select("*, cost_categories(name, kind)").eq("org_id", org), "cost_date", r).order("cost_date", { ascending: false }).limit(10000));
      return toCsv(d, [
        { header: "Fecha", value: (x) => x.cost_date, type: "date" }, { header: "Categoría", value: (x) => rel(x, "cost_categories", "name") },
        { header: "Descripción", value: (x) => x.description }, { header: "Neto", value: (x) => x.net_amount, type: "money" },
        { header: "Total", value: (x) => x.total_amount, type: "money" }, { header: "Reparto", value: (x) => x.allocation_method }, { header: "Estado", value: (x) => x.status },
      ]);
    },
  },
  entregas: {
    label: "Entregas", description: "Entregas por orden con fecha, estado y remito.",
    build: async (sb, org, r) => {
      const d = await rows(range(sb.from("deliveries").select("*").eq("org_id", org), "planned_date", r).order("planned_date", { ascending: false }).limit(10000));
      const refs = await orderRefs(sb, d.map((x) => x.purchase_order_id as string));
      return toCsv(d, [
        { header: "OC", value: (x) => refs.get(x.purchase_order_id as string)?.label }, { header: "Organismo", value: (x) => refs.get(x.purchase_order_id as string)?.customer },
        { header: "Programada", value: (x) => x.planned_date, type: "date" }, { header: "Entregada", value: (x) => x.actual_date, type: "date" },
        { header: "Estado", value: (x) => x.status }, { header: "Remito", value: (x) => x.remito_number }, { header: "Lugar", value: (x) => x.delivery_place }, { header: "Responsable", value: (x) => x.responsible },
      ]);
    },
  },
  facturas: {
    label: "Facturas emitidas (ARCA)", description: "Cada factura emitida según ARCA (Mis Comprobantes / web service), con su orden de compra, el depósito del banco, el aviso SIGAF y el estado de cobro.",
    build: async (sb, org, r) => {
      const [d, ov] = await Promise.all([
        rows(range(sb.from("invoice_collections").select("*").eq("org_id", org), "issue_date", r).order("issue_date", { ascending: false }).limit(10000)),
        rows(sb.from("arca_vouchers_overview").select("id, letter, po_number").eq("org_id", org).eq("direction", "emitido").gte("issue_date", r.from ?? "2000-01-01").lte("issue_date", r.to ?? "2100-12-31").limit(10000)),
      ]);
      const meta = new Map(ov.map((x) => [x.id as string, x]));
      // Una factura puede tener más de un depósito: una fila por factura, sumando
      const by = new Map<string, R & { dep: number; ri: number; rg: number; paid: string | null }>();
      for (const x of d) {
        const k = x.id as string;
        const cur = by.get(k) ?? { ...x, dep: 0, ri: 0, rg: 0, paid: null };
        cur.dep += Number(x.deposit_amount ?? 0); cur.ri += Number(x.ret_iibb ?? 0); cur.rg += Number(x.ret_ganancias ?? 0);
        if (x.paid_on && (!cur.paid || String(x.paid_on) > cur.paid)) cur.paid = String(x.paid_on);
        by.set(k, cur);
      }
      const nro = (x: R) => `${meta.get(x.id as string)?.letter ?? ""} ${String(x.point_of_sale).padStart(5, "0")}-${String(x.number).padStart(8, "0")}`.trim();
      return toCsv([...by.values()], [
        { header: "Fecha", value: (x) => x.issue_date, type: "date" }, { header: "Comprobante", value: (x) => nro(x) },
        { header: "Cliente", value: (x) => x.name }, { header: "CUIT", value: (x) => x.doc_number },
        { header: "OC", value: (x) => meta.get(x.id as string)?.po_number }, { header: "Total (ARCA)", value: (x) => x.total, type: "money" },
        { header: "Depositado (banco)", value: (x) => (x.dep ? x.dep : ""), type: "money" },
        { header: "Ret. IIBB (estimada)", value: (x) => (x.ri ? x.ri : ""), type: "money" }, { header: "Ret. Ganancias (estimada)", value: (x) => (x.rg ? x.rg : ""), type: "money" },
        { header: "Fecha de cobro", value: (x) => x.paid, type: "date" }, { header: "Aviso SIGAF", value: (x) => x.sigaf_notified, type: "date" },
        { header: "Estado", value: (x) => (x.dep ? "Cobrada" : x.sigaf_notified ? "Aviso SIGAF, depósito no visto" : "Sin señal de cobro") },
      ]);
    },
  },
  cobros: {
    label: "Cobros del GCBA (banco)", description: "Cada depósito del banco imputado a una factura de ARCA, con las retenciones estimadas (IIBB 1,5%, Ganancias 2%). Fuente del banco: avisos de Banco Ciudad.",
    build: async (sb, org, r) => {
      const d = await rows(sb.from("invoice_collections").select("*").eq("org_id", org).gte("paid_on", r.from ?? "2000-01-01").lte("paid_on", r.to ?? "2100-12-31")
        .order("paid_on", { ascending: false }).limit(10000));
      return toCsv(d, [
        { header: "Fecha depósito", value: (x) => x.paid_on, type: "date" }, { header: "Cliente", value: (x) => x.name },
        { header: "Factura", value: (x) => `${String(x.point_of_sale).padStart(5, "0")}-${String(x.number).padStart(8, "0")}` }, { header: "Fecha factura", value: (x) => x.issue_date, type: "date" },
        { header: "Total factura", value: (x) => x.total, type: "money" }, { header: "Depositado", value: (x) => x.deposit_amount, type: "money" },
        { header: "Ret. IIBB (estimada)", value: (x) => x.ret_iibb, type: "money" }, { header: "Ret. Ganancias (estimada)", value: (x) => x.ret_ganancias, type: "money" },
        { header: "Días de cobro", value: (x) => x.days_to_pay, type: "number" }, { header: "Cómo se imputó", value: (x) => (x.method === "sigaf" ? "Aviso SIGAF" : x.method === "monto" ? "Por importe" : x.method) },
      ]);
    },
  },
};

export type ReportKey = keyof typeof REPORTS;
export type { Col };

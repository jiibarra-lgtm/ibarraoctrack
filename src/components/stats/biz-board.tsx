"use client";
import { StatsBoard, type Metric, type Row } from "./board";

/** Un día del negocio de licitaciones (sale de la función biz_daily). Todo en pesos. */
export type BizDay = Row & {
  awarded: number; orders: number; sales_net: number; sales_costed: number; est_cost: number; est_profit: number;
  delivered: number; deliveries: number; invoiced: number; collected: number; purchases: number;
};

const div = (a: number, b: number) => (b ? a / b : null);

const METRICS: Metric<BizDay>[] = [
  { key: "awarded", label: "Adjudicado", kind: "money", href: "/ordenes", info: "Total de las órdenes de compra autorizadas en el período (con IVA, como figura en BAC).", f: (r) => r.awarded },
  { key: "profit", label: "Ganancia estimada", kind: "money", tone: "#16a34a", href: "/analitica/mes", info: "Lo adjudicado sin IVA menos tu costo, en las órdenes que tienen costo cargado. Es ganancia esperada: se cobra después.", f: (r) => r.est_profit },
  { key: "margin", label: "Margen", kind: "pct", tone: "#16a34a", info: "Ganancia estimada ÷ ventas sin IVA (sólo órdenes con costo cargado). Cuánto te queda de cada $100 vendidos.", f: (r) => { const v = div(r.est_profit, r.sales_costed); return v === null ? null : v * 100; } },
  { key: "orders", label: "Órdenes nuevas", kind: "int", href: "/ordenes", info: "Cantidad de órdenes de compra autorizadas en el período.", f: (r) => r.orders },
  { key: "delivered", label: "Entregado", kind: "money", tone: "#7c6cf0", href: "/entregas", info: "Valor de la mercadería entregada en el período (cantidad entregada × precio del renglón).", f: (r) => r.delivered },
  { key: "invoiced", label: "Facturado", kind: "money", tone: "#e2a93b", href: "/facturacion", info: "Facturas emitidas en el período.", f: (r) => r.invoiced },
  { key: "collected", label: "Cobrado", kind: "money", tone: "#16a34a", href: "/cobranzas", info: "Cobros registrados en el período (lo que entró más las retenciones).", f: (r) => r.collected },
  { key: "ticket", label: "Promedio por orden", kind: "money", info: "Adjudicado ÷ cantidad de órdenes.", f: (r) => div(r.awarded, r.orders) },
  { key: "sales_net", label: "Adjudicado sin IVA", kind: "money", info: "Lo adjudicado sacándole el IVA: es la base para calcular la ganancia.", f: (r) => r.sales_net },
  { key: "cost", label: "Costo de lo adjudicado", kind: "money", lowerIsBetter: true, tone: "#ef4444", info: "Lo que te cuesta la mercadería de las órdenes con costo cargado.", f: (r) => r.est_cost },
  { key: "coverage", label: "Ventas con costo cargado", kind: "pct", href: "/analitica/mes?ver=sin-costo", info: "Qué parte de lo vendido tiene el costo cargado. Si es bajo, la ganancia y el margen no son confiables.", f: (r) => { const v = div(r.sales_costed, r.sales_net); return v === null ? null : v * 100; } },
  { key: "purchases", label: "Compras a proveedores", kind: "money", lowerIsBetter: true, tone: "#ef4444", href: "/compras", info: "Facturas de proveedores cargadas en el período.", f: (r) => r.purchases },
  { key: "deliveries", label: "Entregas hechas", kind: "int", tone: "#7c6cf0", href: "/entregas", info: "Cantidad de entregas realizadas en el período.", f: (r) => r.deliveries },
];
const DEFAULT = ["awarded", "profit", "margin", "orders", "delivered", "invoiced", "collected", "ticket"];
const PROFIT_DEFAULT = ["profit", "margin", "sales_net", "cost", "coverage", "awarded", "orders", "ticket"];

export function BizBoard({ variant = "general", title, ...p }: {
  variant?: "general" | "ganancia"; title: string; start: string; end: string; today: string; prevLabel: string; rows: BizDay[]; prevRows: BizDay[]; note?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <StatsBoard
      {...p}
      title={title}
      metrics={METRICS}
      defaults={variant === "ganancia" ? PROFIT_DEFAULT : DEFAULT}
      storeKey={variant === "ganancia" ? "biz-cards-profit" : "biz-cards"}
    />
  );
}

import { NextResponse, type NextRequest } from "next/server";
import { requireOrg } from "@/lib/session";
import { writeStyledXlsx, type Cell } from "@/lib/xlsx-styled";
import { monthLabel } from "@/lib/months";
import { todayISO } from "@/lib/format";

/** 32) Planilla mensual para el contador: facturas emitidas con su estado de cobro y los certificados de retención. */
export async function GET(req: NextRequest) {
  const s = await requireOrg();
  const q = req.nextUrl.searchParams.get("mes") ?? "";
  const ym = /^\d{4}-\d{2}$/.test(q) ? q : todayISO().slice(0, 7);
  const [y, m] = ym.split("-").map(Number);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const org = s.org.org_id;
  const [{ data: inv }, { data: ov }, { data: certs }] = await Promise.all([
    s.supabase.from("invoice_collections").select("*").eq("org_id", org).gte("issue_date", `${ym}-01`).lt("issue_date", next).order("issue_date").limit(3000),
    s.supabase.from("arca_vouchers_overview").select("id, letter, po_number, credit_note, total, voucher_type, point_of_sale, number, name, issue_date")
      .eq("org_id", org).eq("direction", "emitido").gte("issue_date", `${ym}-01`).lt("issue_date", next).limit(3000),
    s.supabase.from("retention_certificates").select("from_name, from_email, subject, received_at, file").eq("org_id", org)
      .gte("received_at", `${ym}-01T03:00:00Z`).lt("received_at", `${next}T03:00:00Z`).order("received_at").limit(500),
  ]);
  type V = { id: string; letter: string | null; po_number: string | null; credit_note: boolean; total: string; voucher_type: number; point_of_sale: number; number: number; name: string | null; issue_date: string };
  const meta = new Map(((ov ?? []) as V[]).map((v) => [v.id, v]));
  // Solo facturas válidas (las que ARCA tiene y no son duplicados); una fila por factura sumando depósitos
  type Row = { id: string; issue_date: string; name: string | null; point_of_sale: number; number: number; total: string; dep: number; ri: number; rg: number; paid: string | null; sigaf: string | null };
  const by = new Map<string, Row>();
  for (const x of (inv ?? []) as Record<string, unknown>[]) {
    const id = String(x.id);
    if (!meta.has(id)) continue;
    const r = by.get(id) ?? { id, issue_date: String(x.issue_date), name: (x.name as string) ?? null, point_of_sale: Number(x.point_of_sale), number: Number(x.number), total: String(x.total), dep: 0, ri: 0, rg: 0, paid: null, sigaf: (x.sigaf_notified as string) ?? null };
    r.dep += Number(x.deposit_amount ?? 0); r.ri += Number(x.ret_iibb ?? 0); r.rg += Number(x.ret_ganancias ?? 0);
    if (x.paid_on && (!r.paid || String(x.paid_on) > r.paid)) r.paid = String(x.paid_on);
    by.set(id, r);
  }
  const rows = [...by.values()];
  const ncs = ((ov ?? []) as V[]).filter((v) => v.credit_note);
  const n = (x: string | number | null) => Number(x ?? 0);
  const nro = (v: { id: string; point_of_sale: number; number: number }) => `${meta.get(v.id)?.letter ?? ""} ${String(v.point_of_sale).padStart(5, "0")}-${String(v.number).padStart(8, "0")}`.trim();
  const dmy = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "");
  const totalNc = ncs.reduce((a, v) => a + n(v.total), 0);
  const body: Cell[][] = [
    [{ v: `Facturas emitidas · ${monthLabel(ym)}`, s: "title" }],
    [{ v: `${rows.length} facturas y ${ncs.length} notas de crédito según ARCA · depósitos según los avisos del Banco Ciudad · retenciones estimadas (IIBB 1,5%, Ganancias 2%) · generado el ${todayISO().split("-").reverse().join("/")}`, s: "subtitle" }],
    [],
    ["Fecha", "Comprobante", "Cliente", "OC", "Total (ARCA)", "Depositado", "Ret. IIBB (est.)", "Ret. Ganancias (est.)", "Estado", "Fecha de cobro", "Aviso SIGAF"].map((h) => ({ v: h, s: "headDark" as const })),
    ...rows.map((r): Cell[] => [
      { v: dmy(r.issue_date), s: "text" }, { v: nro(r), s: "text" }, { v: r.name ?? "", s: "wrap" }, { v: meta.get(r.id)?.po_number ?? "", s: "text" },
      { v: n(r.total), s: "money" }, { v: r.dep, s: "money" }, { v: r.ri, s: "money" }, { v: r.rg, s: "money" },
      { v: r.dep ? "Cobrada" : r.sigaf ? "Aviso SIGAF, depósito no visto" : "Sin señal de cobro", s: r.dep ? "text" : "missing" },
      { v: dmy(r.paid), s: "text" }, { v: dmy(r.sigaf), s: "text" },
    ]),
    [{ v: "Total facturas", s: "totalLabel" }, "", "", "", { v: rows.reduce((a, r) => a + n(r.total), 0), s: "moneyBold" },
      { v: rows.reduce((a, r) => a + r.dep, 0), s: "moneyBold" }, { v: rows.reduce((a, r) => a + r.ri, 0), s: "moneyBold" }, { v: rows.reduce((a, r) => a + r.rg, 0), s: "moneyBold" }],
    [{ v: "Notas de crédito", s: "totalLabel" }, "", "", "", { v: -totalNc, s: "moneyBold" }],
    [{ v: "Neto facturado (ARCA)", s: "totalLabel" }, "", "", "", { v: rows.reduce((a, r) => a + n(r.total), 0) - totalNc, s: "moneyBold" }],
    [],
    ...ncs.map((v): Cell[] => [{ v: dmy(v.issue_date), s: "text" }, { v: `NC ${nro(v)}`, s: "text" }, { v: v.name ?? "", s: "wrap" }, { v: v.po_number ?? "", s: "text" }, { v: -n(v.total), s: "money" }]),
  ];
  type C = { from_name: string | null; from_email: string; subject: string | null; received_at: string; file: string | null };
  const certRows: Cell[][] = [
    [{ v: `Certificados de retención recibidos · ${monthLabel(ym)}`, s: "title" }], [],
    ["Fecha", "De", "Archivo", "Asunto"].map((h) => ({ v: h, s: "headDark" as const })),
    ...((certs ?? []) as C[]).map((c): Cell[] => [{ v: c.received_at.slice(0, 10).split("-").reverse().join("/"), s: "text" }, { v: c.from_name || c.from_email, s: "text" }, { v: c.file ?? "", s: "text" }, { v: c.subject ?? "", s: "wrap" }]),
  ];
  const xlsx = writeStyledXlsx([
    { name: "Facturas", rows: body, widths: [11, 22, 36, 16, 8, 14, 14, 13, 14, 13, 12], headerRow: 3, merges: ["A1:K1", "A2:K2"] },
    { name: "Certificados", rows: certRows, widths: [11, 30, 36, 50], headerRow: 2 },
  ]);
  return new NextResponse(Buffer.from(xlsx), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="facturas-${ym}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}

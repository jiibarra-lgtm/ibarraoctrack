import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/primitives";
import { requireOrg } from "@/lib/session";
import { advise, type AdviceInput } from "@/lib/price-advice";
import { priceWorkbook } from "@/lib/price-export";
import { todayISO } from "@/lib/format";
import { SheetView, type ViewSheet } from "./sheet-view";

export const metadata: Metadata = { title: "Planilla de precios" };

/** Lo mismo que el Excel de precios y stock, pero para ver acá sin descargar nada. */
export default async function PlanillaPage({ searchParams }: { searchParams: Promise<{ h?: string }> }) {
  const s = await requireOrg();
  const { h } = await searchParams;
  const { data } = await s.supabase.from("convenio_lines")
    .select("contract_number, line_number, option_number, product_name, my_current_price, best_other_price, cost, my_stock, my_stock_balance")
    .eq("org_id", s.org.org_id).eq("is_mine", true).order("contract_number").order("line_number").order("option_number").limit(5000);
  const sheets = priceWorkbook(((data ?? []) as AdviceInput[]).map(advise), todayISO());
  // sólo lo que se muestra (sin anchos ni combinaciones de Excel)
  const view: ViewSheet[] = sheets.map((sh) => ({
    name: sh.name, headerRow: sh.headerRow ?? null,
    rows: sh.rows.map((r) => r.map((c) => (c && typeof c === "object" ? { v: c.v ?? null, s: c.s } : { v: c ?? null, s: "text" as const }))),
  }));
  return (
    <>
      <PageHeader title="Planilla de precios" description="Tus renglones de convenio: dónde te ganan, cuánto bajar, cuánto subir y qué stock pedir. Todo con IVA, como en el BAC."
        actions={<>
          <Button asChild variant="secondary"><Link href="/precios-stock"><ArrowLeft /> Precios y stock</Link></Button>
          <Button asChild variant="secondary"><a href="/api/precios/export" download><Download /> Bajar Excel</a></Button>
        </>} />
      <SheetView sheets={view} initial={h ?? null} />
    </>
  );
}

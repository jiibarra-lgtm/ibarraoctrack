import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, Receipt, Scale } from "lucide-react";
import { requireOrg } from "@/lib/session";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui/primitives";
import { Stat } from "@/components/ui/stat";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Cuenta corriente proveedores" };

type L = { cuit: string; fecha: string; tipo: "factura" | "pago"; detalle: string; debe: string; haber: string; nombre: string | null };
const N = (x: unknown) => Number(x ?? 0) || 0;

/**
 * Cuenta corriente con cada proveedor: facturas recibidas según ARCA contra los pagos vistos en el banco
 * (transferencias al CUIT del proveedor). Lo pagado en efectivo, cheque o Mercado Pago no se ve acá.
 */
export default async function ProveedoresPage({ searchParams }: { searchParams: Promise<{ desde?: string; cuit?: string; ver?: string }> }) {
  const sp = await searchParams;
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(sp.desde ?? "") ? sp.desde! : "2026-01-01";
  const s = await requireOrg();
  const org = s.org.org_id;
  const all: L[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data } = await s.supabase.from("supplier_ledger").select("cuit, fecha, tipo, detalle, debe, haber, nombre").eq("org_id", org).gte("fecha", desde)
      .order("fecha").range(from, from + 999);
    all.push(...((data ?? []) as L[]));
    if (!data || data.length < 1000) break;
  }
  const by = new Map<string, { cuit: string; nombre: string; fact: number; nc: number; pag: number; nf: number; np: number; uf: string | null; up: string | null }>();
  for (const r of all) {
    const x = by.get(r.cuit) ?? { cuit: r.cuit, nombre: "", fact: 0, nc: 0, pag: 0, nf: 0, np: 0, uf: null, up: null };
    if (r.tipo === "factura") { x.fact += N(r.debe); x.nc += N(r.haber); x.nf++; x.uf = r.fecha; if (r.nombre) x.nombre = r.nombre; }
    else { x.pag += N(r.haber); x.np++; x.up = r.fecha; if (!x.nombre && r.nombre) x.nombre = r.nombre; }
    by.set(r.cuit, x);
  }
  const rows = [...by.values()].map((x) => ({ ...x, saldo: x.fact - x.nc - x.pag }));
  const withInv = rows.filter((x) => x.nf > 0);
  const debe = withInv.filter((x) => x.saldo > 1).sort((a, b) => b.saldo - a.saldo);
  const aFavor = withInv.filter((x) => x.saldo < -1).sort((a, b) => a.saldo - b.saldo);
  const sinFactura = rows.filter((x) => x.nf === 0 && x.pag > 0).sort((a, b) => b.pag - a.pag);
  const tot = (xs: typeof rows, k: "saldo" | "pag") => xs.reduce((a, x) => a + x[k], 0);
  const sel = sp.cuit ? rows.find((x) => x.cuit === sp.cuit) : null;
  const detail = sel ? all.filter((r) => r.cuit === sel.cuit) : [];
  let run = 0;
  const q = (extra: Record<string, string>) => `/tesoreria/proveedores?${new URLSearchParams({ desde, ...extra })}`;

  const table = (items: typeof rows, kind: "debe" | "favor" | "sin") => (
    <div className="divide-y divide-card-border">
      {items.slice(0, sp.ver === kind ? 500 : 15).map((x) => (
        <Link key={x.cuit} href={q({ cuit: x.cuit })} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm hover:bg-field">
          <div className="min-w-0">
            <div className="truncate font-medium">{x.nombre || x.cuit}</div>
            <div className="text-xs text-fg-muted">CUIT {x.cuit} · {x.nf} facturas{x.uf ? ` (última ${formatDate(x.uf)})` : ""} · {x.np} pagos{x.up ? ` (último ${formatDate(x.up)})` : ""}</div>
          </div>
          <div className="text-right">
            <div className={cn("font-mono font-semibold", kind === "debe" && "text-danger")}>{formatMoney(kind === "sin" ? x.pag : Math.abs(x.saldo))}</div>
            {kind !== "sin" && <div className="text-xs text-fg-muted">facturado {formatMoney(x.fact - x.nc)} · pagado {formatMoney(x.pag)}</div>}
          </div>
        </Link>
      ))}
      {items.length > 15 && sp.ver !== kind && <Link href={q({ ver: kind })} className="block px-4 py-2 text-sm text-primary">Ver los {items.length}</Link>}
    </div>
  );

  return (
    <>
      <PageHeader title="Cuenta corriente con proveedores"
        description="Facturas que te hicieron según ARCA contra los pagos que se ven en el banco (transferencias al CUIT del proveedor). Lo pagado en efectivo, cheque o Mercado Pago, y los meses sin datos del banco (mayo y junio), no se ven: un saldo puede estar pagado por otro medio." />
      <div className="mb-4 flex flex-wrap gap-1.5 text-xs">
        {["2026-01-01", "2026-07-01", "2026-10-01"].map((d) => <Link key={d} href={`/tesoreria/proveedores?desde=${d}`} className={cn("rounded-full px-3 py-1 font-medium", d === desde ? "bg-primary text-primary-fg" : "bg-field text-fg-muted")}>Desde {formatDate(d)}</Link>)}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={Scale} label="Facturado sin pago visto" value={formatMoney(tot(debe, "saldo"))} tone="warn" sub={`${debe.length} proveedores`} />
        <Stat icon={ArrowUpRight} label="Pagado de más (o adelantos)" value={formatMoney(-tot(aFavor, "saldo"))} sub={`${aFavor.length} proveedores`} />
        <Stat icon={AlertTriangle} label="Pagos sin factura en ARCA" value={formatMoney(tot(sinFactura, "pag"))} tone={sinFactura.length ? "danger" : undefined} sub={`${sinFactura.length} destinatarios`} />
        <Stat icon={Receipt} label="Movimientos" value={String(all.length)} sub={`desde ${formatDate(desde)}`} />
      </div>

      {sel && (
        <Card className="mt-5">
          <CardHeader title={`${sel.nombre || sel.cuit} · CUIT ${sel.cuit}`} description={`Saldo ${formatMoney(sel.saldo)} (${sel.saldo > 0 ? "facturado sin pago visto" : sel.saldo < 0 ? "pagado de más o adelanto" : "al día"})`}
            action={<Link href={q({})} className="text-sm text-primary">Cerrar</Link>} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-fg-muted"><th className="px-4 py-2">Fecha</th><th>Detalle</th><th className="text-right">Debe</th><th className="text-right">Haber</th><th className="px-4 text-right">Saldo</th></tr></thead>
              <tbody className="divide-y divide-card-border">
                {detail.map((r, i) => { run += N(r.debe) - N(r.haber); return (
                  <tr key={i}><td className="px-4 py-1.5">{formatDate(r.fecha)}</td><td>{r.detalle}</td><td className="text-right font-mono">{N(r.debe) ? formatMoney(N(r.debe)) : ""}</td>
                    <td className="text-right font-mono">{N(r.haber) ? formatMoney(N(r.haber)) : ""}</td><td className="px-4 text-right font-mono">{formatMoney(run)}</td></tr>
                ); })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card className="mt-5"><CardHeader title="Facturado sin pago visto en el banco" description="Puede ser deuda, o estar pagado en efectivo, cheque o en meses sin datos del banco." />
        {debe.length ? table(debe, "debe") : <EmptyState title="Nada pendiente" />}</Card>
      <Card className="mt-5"><CardHeader title="Pagado de más o adelantos" description="Se pagó más de lo que figura facturado en ARCA en el período." />
        {aFavor.length ? table(aFavor, "favor") : <EmptyState title="Nada" />}</Card>
      <Card className="mt-5"><CardHeader title="Transferencias a CUITs sin ninguna factura en ARCA" description="Pagos a gente o empresas que no te facturaron nada en el período (familia, gastos personales, o facturas que faltan pedir)." />
        {sinFactura.length ? table(sinFactura, "sin") : <EmptyState title="Nada" />}</Card>
    </>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Percent, Receipt, Wallet } from "lucide-react";
import { requireOrg } from "@/lib/session";
import { canBill } from "@/lib/billing";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui/primitives";
import { Stat } from "@/components/ui/stat";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SyncMpButton } from "./sync-button";

export const metadata: Metadata = { title: "Mercado Pago" };
export const maxDuration = 60;

type Row = {
  mp_id: number; direction: "in" | "out"; date_created: string; release_date: string | null; status: string; status_detail: string | null;
  operation_type: string | null; payment_type: string | null; method: string | null; description: string | null; counterpart: string | null;
  ml_order_id: number | null; gross: string; fee: string; taxes: string; net: string; refunded: string;
  raw: { charges?: { name?: string; type?: string; amount?: number; refunded?: number }[] } | null;
};
/** Nombre de cada retención como la informa Mercado Pago */
const taxLabel = (n: string) => {
  const k = n.replace(/^tax_withholding_?/, "");
  if (/debitos_creditos/.test(k)) return "Imp. débitos y créditos (Ley 25.413)";
  if (/sirtac_sobretasa-(.+)/.test(k)) return `IIBB sobretasa SIRTAC ${k.split("-").pop()!.replace(/_/g, " ")}`;
  if (/sirtac-(.+)/.test(k)) return `IIBB SIRTAC ${k.split("-").pop()!.replace(/_/g, " ").toUpperCase()}`;
  if (/^-?caba$/.test(k) || k === "caba") return "IIBB CABA (AGIP)";
  if (/iibb_transfer_(.+)/.test(k)) return `IIBB transferencias ${k.split("_").pop()}`;
  if (/iibb_(.+)/.test(k)) return `IIBB ${k.split("_").pop()}`;
  if (/sircupa/.test(k)) return "SIRCUPA (IIBB)";
  if (/iget/.test(k)) return "IGET (según MP)";
  return k.replace(/^collector-/, "").replace(/[-_]/g, " ");
};
const N = (x: unknown) => Number(x ?? 0) || 0;
const nowMs = () => Date.now();
const nowAr = () => new Date(Date.now() - 3 * 3600e3).toISOString();
const shift = (ym: string, d: number) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + d, 1)).toISOString().slice(0, 7); };
const monthLabel = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });
const STATUS: Record<string, [string, "accent" | "warn" | "danger" | "neutral"]> = {
  approved: ["Aprobado", "accent"], pending: ["Pendiente", "warn"], in_process: ["En revisión", "warn"], authorized: ["Autorizado", "warn"],
  rejected: ["Rechazado", "danger"], cancelled: ["Cancelado", "neutral"], refunded: ["Devuelto", "danger"], charged_back: ["Contracargo", "danger"], in_mediation: ["En mediación", "danger"],
};
const TYPE: Record<string, string> = { account_money: "Dinero en cuenta", credit_card: "Tarjeta de crédito", debit_card: "Débito", ticket: "Efectivo", bank_transfer: "Transferencia", atm: "Cajero", digital_currency: "Mercado Crédito", digital_wallet: "Billetera" };

export default async function MercadoPagoPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const sp = await searchParams;
  const now = nowMs();
  const cur = nowAr().slice(0, 7);
  const m = /^\d{4}-\d{2}$/.test(sp.m ?? "") ? sp.m! : cur;
  const s = await requireOrg();
  const org = s.org.org_id;
  const from = `${m}-01T03:00:00Z`, to = `${shift(m, 1)}-01T03:00:00Z`;
  const [{ data: st }, { data }, { count }] = await Promise.all([
    s.supabase.from("mp_status").select("balance, available, unavailable, synced_at, error").eq("org_id", org).maybeSingle(),
    s.supabase.from("mp_payments").select("mp_id, direction, date_created, release_date, status, status_detail, operation_type, payment_type, method, description, counterpart, ml_order_id, gross, fee, taxes, net, refunded, raw")
      .eq("org_id", org).gte("date_created", from).lt("date_created", to).order("date_created", { ascending: false }).limit(3000),
    s.supabase.from("mp_payments").select("mp_id", { count: "exact", head: true }).eq("org_id", org),
  ]);
  const rows = (data ?? []) as Row[];
  const ok = rows.filter((r) => r.status === "approved" || r.status === "refunded" || r.status === "charged_back");
  const ins = ok.filter((r) => r.direction === "in");
  const outs = ok.filter((r) => r.direction === "out");
  const gross = ins.reduce((a, r) => a + N(r.gross), 0);
  const fees = ins.reduce((a, r) => a + N(r.fee), 0);
  const taxes = ins.reduce((a, r) => a + N(r.taxes), 0);
  const refunded = ins.reduce((a, r) => a + N(r.refunded), 0);
  const net = ins.reduce((a, r) => a + N(r.net), 0) - refunded;
  const paid = outs.reduce((a, r) => a + N(r.gross), 0);
  const fromMl = ins.filter((r) => r.ml_order_id).reduce((a, r) => a + N(r.gross), 0);
  const pend = ins.filter((r) => r.release_date && Date.parse(r.release_date) > now).reduce((a, r) => a + N(r.net), 0);
  const stale = !st?.synced_at || now - Date.parse(st.synced_at) > 30 * 60_000;
  const byTax = new Map<string, number>();
  for (const r of ins) for (const c of r.raw?.charges ?? []) if (c.type === "tax" && c.name) byTax.set(taxLabel(c.name), (byTax.get(taxLabel(c.name)) ?? 0) + (Number(c.amount) || 0) - (Number(c.refunded) || 0));
  const months = Array.from({ length: 12 }, (_, i) => shift(cur, -i));

  return (
    <>
      <PageHeader title="Mercado Pago" description="Cobros, comisiones, retenciones y pagos de tu cuenta de Mercado Pago, traídos directo de MP con la conexión de Mercado Libre. Se actualiza solo cada 2 horas y al entrar."
        actions={canBill(s.org.role) ? <SyncMpButton auto={stale} /> : undefined} />
      {st?.error && <p className="mb-3 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm">{st.error}</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={Wallet} label="Saldo en Mercado Pago" value={st?.balance != null ? formatMoney(N(st.balance)) : "—"}
          sub={st?.available != null ? `${formatMoney(N(st.available))} disponible · ${formatMoney(N(st.unavailable))} a liberar` : st?.synced_at ? "MP no informó el saldo" : "todavía no se actualizó"} />
        <Stat icon={ArrowDownLeft} label={`Cobrado en ${monthLabel(m)}`} value={formatMoney(gross)} sub={`${ins.length} cobros · ${formatMoney(fromMl)} de ventas de ML`} />
        <Stat icon={Percent} label="Comisiones y retenciones" value={formatMoney(fees + taxes)} tone={fees + taxes ? "warn" : undefined} sub={`comisiones MP/ML ${formatMoney(fees)} · retenciones ${formatMoney(taxes)}`} />
        <Stat icon={Receipt} label="Te queda neto" value={formatMoney(net)} tone="accent" sub={`${refunded ? `devoluciones ${formatMoney(refunded)} · ` : ""}${pend ? `${formatMoney(pend)} todavía sin liberar` : "todo liberado"}`} />
      </div>
      {outs.length > 0 && <p className="mt-3 text-sm text-fg-muted"><ArrowUpRight className="mr-1 inline size-4" />Pagaste con Mercado Pago {formatMoney(paid)} en {outs.length} pagos este mes.</p>}

      {byTax.size > 0 && (
        <Card className="mt-4">
          <CardHeader title={`Retenciones que te hizo Mercado Pago en ${monthLabel(m)}`} description="Detalle informado por Mercado Pago en cada cobro. Sirven para el saldo a favor de IIBB y para el impuesto al cheque; los certificados se bajan de Mercado Pago (no salen de ARCA)." />
          <div className="divide-y divide-card-border">
            {[...byTax.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => (
              <div key={k} className="flex justify-between px-4 py-2 text-sm"><span>{k}</span><span className="font-mono">{formatMoney(v)}</span></div>
            ))}
          </div>
        </Card>
      )}

      <div className="mt-5 flex flex-wrap gap-1.5">
        {months.map((k) => <Link key={k} href={`/tesoreria/mercadopago?m=${k}`} className={cn("rounded-full px-3 py-1 text-xs font-medium", k === m ? "bg-primary text-primary-fg" : "bg-field text-fg-muted hover:text-fg")}>{monthLabel(k)}</Link>)}
      </div>

      <Card className="mt-4">
        <CardHeader title={`Movimientos de ${monthLabel(m)}`} description={`${count ?? 0} movimientos guardados en total${st?.synced_at ? ` · actualizado ${formatDate(st.synced_at)}` : ""}. Comisiones y retenciones como las informa Mercado Pago en cada cobro.`} />
        {rows.length === 0 ? <EmptyState title="Sin movimientos" description={st?.synced_at ? "No hubo cobros ni pagos en este mes." : "Tocá Actualizar para traer los movimientos de Mercado Pago."} /> : (
          <div className="divide-y divide-card-border">
            {rows.map((r) => {
              const [lbl, tone] = STATUS[r.status] ?? [r.status, "neutral"];
              const out = r.direction === "out";
              return (
                <div key={r.mp_id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{r.description || (r.ml_order_id ? "Venta de Mercado Libre" : out ? "Pago" : "Cobro")}</div>
                    <div className="text-xs text-fg-muted">
                      {formatDate(r.date_created)} · {r.counterpart ?? "—"} · {TYPE[r.payment_type ?? ""] ?? r.payment_type ?? ""}{r.ml_order_id ? ` · venta ML #${r.ml_order_id}` : ""} · op. {r.mp_id}
                      {!out && r.release_date && Date.parse(r.release_date) > now ? ` · se libera el ${formatDate(r.release_date)}` : ""}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className={cn("font-mono font-semibold", out && "text-danger")}>{out ? "−" : ""}{formatMoney(N(r.gross))}</div>
                    {!out && (N(r.fee) > 0 || N(r.taxes) > 0) && <div className="text-xs text-fg-muted">neto {formatMoney(N(r.net))} (−{formatMoney(N(r.fee))} com.{N(r.taxes) > 0 ? `, −${formatMoney(N(r.taxes))} ret.` : ""})</div>}
                    <Badge tone={tone}>{lbl}</Badge>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </>
  );
}

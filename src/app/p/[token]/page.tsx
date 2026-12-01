import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Clock, FileText, Truck } from "lucide-react";
import { anonDb } from "@/lib/qr-public";
import { formatDate, formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Órdenes y remitos", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Portal = {
  name: string; issuer: string | null;
  orders: { number: string | null; issue_date: string | null; status: string; total: number | null; currency: string; delivered_pct: number; due_date: string | null }[];
  remitos: { id: string; label: string; issued_at: string; status: string; po_number: string | null; items_text: string | null; signed: boolean }[];
};
const REM: Record<string, { label: string; cls: string }> = {
  emitido: { label: "En camino", cls: "bg-amber-100 text-amber-800" },
  entregado: { label: "Entregado", cls: "bg-emerald-100 text-emerald-800" },
  firmado: { label: "Recibido y firmado", cls: "bg-emerald-100 text-emerald-800" },
};

/** Lo que ve el hospital con su link: estado de sus órdenes y sus remitos para descargar. Sin usuario ni contraseña. */
export default async function PortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{24,64}$/.test(token)) notFound();
  const { data } = await anonDb().rpc("portal_view", { p_token: token });
  const p = data as Portal | null;
  if (!p) notFound();
  const open = p.orders.filter((o) => Number(o.delivered_pct) < 100);
  const done = p.orders.length - open.length;

  return (
    <div className="min-h-screen bg-[#f4f5f3] text-[#1b1d1a]">
      <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#6b6f68]">{p.issuer ?? "Ibarra Insumos"}</p>
        <h1 className="mt-1 text-2xl font-bold leading-tight text-balance sm:text-3xl">{p.name}</h1>
        <p className="mt-2 text-sm text-[#5b5f58]">Estado de sus órdenes de compra y remitos de entrega. Esta página se actualiza sola.</p>

        <div className="mt-6 grid grid-cols-3 gap-3">
          <Fact icon={FileText} n={p.orders.length} label="órdenes" />
          <Fact icon={Clock} n={open.length} label="con entregas pendientes" />
          <Fact icon={CheckCircle2} n={done} label="entregadas completas" />
        </div>

        <h2 className="mb-2 mt-8 text-sm font-bold uppercase tracking-wide text-[#6b6f68]">Órdenes de compra</h2>
        <ul className="divide-y divide-black/5 overflow-hidden rounded-2xl bg-white shadow-sm">
          {!p.orders.length && <li className="px-5 py-8 text-center text-sm text-[#6b6f68]">No hay órdenes para mostrar.</li>}
          {p.orders.map((o, i) => {
            const pct = Math.round(Number(o.delivered_pct));
            return (
              <li key={i} className="px-4 py-3 sm:px-5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-mono text-sm font-semibold">{o.number ?? "—"}</span>
                  {o.total !== null && <span className="text-sm tabular-nums text-[#5b5f58]">{formatMoney(o.total, o.currency)}</span>}
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/5"><div className={`h-full rounded-full ${pct >= 100 ? "bg-emerald-500" : "bg-amber-500"}`} style={{ width: `${Math.max(pct, 3)}%` }} /></div>
                <p className="mt-1 text-xs text-[#6b6f68]">{pct >= 100 ? "Entregada completa" : `${pct}% entregado`}{o.issue_date ? ` · emitida ${formatDate(o.issue_date)}` : ""}{o.due_date && pct < 100 ? ` · plazo ${formatDate(o.due_date)}` : ""}</p>
              </li>
            );
          })}
        </ul>

        <h2 className="mb-2 mt-8 text-sm font-bold uppercase tracking-wide text-[#6b6f68]">Remitos</h2>
        <ul className="divide-y divide-black/5 overflow-hidden rounded-2xl bg-white shadow-sm">
          {!p.remitos.length && <li className="px-5 py-8 text-center text-sm text-[#6b6f68]">Todavía no hay remitos.</li>}
          {p.remitos.map((r) => {
            const st = REM[r.status] ?? REM.emitido;
            return (
              <li key={r.id}>
                <Link href={`/p/${token}/remito/${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-black/[0.02] sm:px-5">
                  <Truck className="size-4 shrink-0 text-[#8a8e86]" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">Remito {r.label}{r.po_number ? <span className="font-normal text-[#6b6f68]"> · OC {r.po_number}</span> : null}</span>
                    <span className="block truncate text-xs text-[#6b6f68]">{formatDate(r.issued_at)}{r.items_text ? ` · ${r.items_text}` : ""}</span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>{st.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
        <p className="mt-8 text-center text-xs text-[#8a8e86]">Consultas: respondé por el mismo medio por el que recibiste este link.</p>
      </div>
    </div>
  );
}

function Fact({ icon: I, n, label }: { icon: React.ElementType; n: number; label: string }) {
  return (
    <div className="rounded-2xl bg-white p-3 shadow-sm">
      <I className="size-4 text-[#8a8e86]" />
      <p className="mt-2 text-2xl font-bold tabular-nums leading-none">{n}</p>
      <p className="mt-1 text-[11px] leading-tight text-[#6b6f68]">{label}</p>
    </div>
  );
}

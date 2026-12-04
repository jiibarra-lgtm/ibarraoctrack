import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Clock, Eye, FileText, Plus, Search, Send, TrendingUp } from "lucide-react";
import { requireOrg } from "@/lib/session";
import { Badge, PageHeader } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Stat } from "@/components/ui/stat";
import { formatDate, formatMoney } from "@/lib/format";
import { QUOTE_STATUS, quoteLabel, shownStatus, todayBA, type QuoteShown } from "@/lib/quotes";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Cotizaciones" };

type Row = { id: string; number: number; issued_on: string; valid_until: string | null; status: string; recipient_name: string; reference: string | null; total: number; cost_total: number | null; subtotal: number; views: number; last_view_at: string | null; sent_at: string | null };
const FILTERS: [string, string][] = [["todos", "Todos"], ["borrador", "Borradores"], ["enviado", "Esperando respuesta"], ["aceptado", "Aceptados"], ["rechazado", "Rechazados"], ["vencido", "Vencidos"]];
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export default async function QuotesPage({ searchParams }: { searchParams: Promise<{ e?: string; q?: string }> }) {
  const sp = await searchParams;
  const s = await requireOrg();
  const { data } = await s.supabase.from("quotes").select("id, number, issued_on, valid_until, status, recipient_name, reference, total, subtotal, cost_total, views, last_view_at, sent_at")
    .eq("org_id", s.org.org_id).neq("status", "anulado").order("number", { ascending: false }).limit(1000);
  const today = todayBA();
  const all = ((data ?? []) as Row[]).map((r) => ({ ...r, shown: shownStatus(r, today) as QuoteShown }));
  const e = FILTERS.some(([k]) => k === sp.e) ? sp.e! : "todos";
  const q = (sp.q ?? "").trim();
  const t = fold(q.replace(/^p-?0*/i, ""));
  const rows = all.filter((r) => (e === "todos" || r.shown === e) && (!t || fold(`${r.recipient_name} ${r.reference ?? ""} ${r.number}`).includes(t)));

  // Números de los últimos 90 días
  const from = new Date(Date.parse(`${today}T12:00:00Z`) - 90 * 864e5).toISOString().slice(0, 10);
  const recent = all.filter((r) => r.issued_on >= from);
  const sum = (xs: typeof all) => xs.reduce((a, r) => a + Number(r.total), 0);
  const decided = recent.filter((r) => r.shown === "aceptado" || r.shown === "rechazado" || r.shown === "vencido");
  const won = recent.filter((r) => r.shown === "aceptado");
  const waiting = all.filter((r) => r.shown === "enviado");
  const soon = waiting.filter((r) => r.valid_until && r.valid_until <= new Date(Date.parse(`${today}T12:00:00Z`) + 3 * 864e5).toISOString().slice(0, 10));
  const counts = Object.fromEntries(FILTERS.map(([k]) => [k, k === "todos" ? all.length : all.filter((r) => r.shown === k).length]));

  return (
    <>
      <PageHeader title="Cotizaciones" description="Tus presupuestos con el mismo formato del remito. Ves quién los abrió, cuáles aceptaron y cuánto te dejan."
        actions={<Button asChild><Link href="/cotizaciones/nueva"><Plus /> Nuevo presupuesto</Link></Button>} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={FileText} label="Cotizado (90 días)" value={formatMoney(sum(recent))} sub={`${recent.length} presupuestos`} />
        <Stat icon={CheckCircle2} label="Aceptado (90 días)" value={formatMoney(sum(won))} sub={decided.length ? `${Math.round((won.length / decided.length) * 100)}% de los que tuvieron respuesta` : "todavía sin respuestas"} tone="accent" />
        <Stat icon={Send} label="Esperando respuesta" value={String(waiting.length)} sub={`${formatMoney(sum(waiting))} en juego`} href="/cotizaciones?e=enviado" />
        <Stat icon={Clock} label="Vencen en 3 días" value={String(soon.length)} sub={soon.length ? "llamá o mandá un recordatorio" : "ninguno por vencer"} tone={soon.length ? "warn" : undefined} href="/cotizaciones?e=enviado" />
      </div>

      <div className="mt-5 flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="flex flex-1 gap-1 overflow-x-auto rounded-xl bg-field p-1">
          {FILTERS.map(([k, l]) => (
            <Link key={k} href={`/cotizaciones${k === "todos" ? "" : `?e=${k}`}${q ? `${k === "todos" ? "?" : "&"}q=${encodeURIComponent(q)}` : ""}`}
              className={cn("flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium", e === k ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg")}>
              {l}<span className="rounded-full bg-surface-2 px-1.5 text-xs tabular-nums text-fg-subtle">{counts[k]}</span>
            </Link>
          ))}
        </div>
        <form className="relative lg:w-72">
          {e !== "todos" && <input type="hidden" name="e" value={e} />}
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
          <input name="q" defaultValue={q} placeholder="Cliente, referencia o número" className="h-10 w-full rounded-xl border border-card-border bg-field pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        </form>
      </div>

      <div className="mt-3 overflow-hidden rounded-2xl border border-card-border bg-surface">
        {!rows.length ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm text-fg-muted">{all.length ? "Nada coincide con el filtro." : "Todavía no hiciste presupuestos."}</p>
            <Button asChild className="mt-3"><Link href="/cotizaciones/nueva"><Plus /> Hacer el primero</Link></Button>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((r) => {
              const st = QUOTE_STATUS[r.shown];
              const margin = r.cost_total !== null && Number(r.subtotal) > 0 ? (Number(r.subtotal) - Number(r.cost_total)) / Number(r.subtotal) : null;
              return (
                <li key={r.id}>
                  <Link href={`/cotizaciones/${r.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface-2/60 sm:grid-cols-[90px_minmax(0,1fr)_130px_150px] sm:items-center sm:px-5">
                    <span className="font-mono text-sm font-semibold sm:order-none">{quoteLabel(r.number)}</span>
                    <span className="text-right text-sm font-semibold tabular-nums sm:order-3">{formatMoney(r.total)}{margin !== null && <span className={cn("block text-[11px] font-normal", margin < 0.1 ? "text-danger" : "text-fg-subtle")}>ganancia {Math.round(margin * 100)}%</span>}</span>
                    <span className="col-span-2 min-w-0 sm:order-1 sm:col-span-1">
                      <span className="block truncate text-sm font-medium">{r.recipient_name}</span>
                      <span className="block truncate text-xs text-fg-subtle">{formatDate(r.issued_on)}{r.reference ? ` · ${r.reference}` : ""}{r.valid_until && (r.shown === "enviado" || r.shown === "borrador") ? ` · válido hasta ${formatDate(r.valid_until)}` : ""}</span>
                    </span>
                    <span className="col-span-2 flex items-center gap-2 sm:order-2 sm:col-span-1 sm:justify-end">
                      {r.views > 0 && <span className="inline-flex items-center gap-1 text-xs text-fg-subtle" title={r.last_view_at ? `Última vez ${new Date(r.last_view_at).toLocaleString("es-AR")}` : undefined}><Eye className="size-3.5" />{r.views}</span>}
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {won.length > 0 && <p className="mt-3 flex items-center gap-1.5 text-xs text-fg-subtle"><TrendingUp className="size-3.5" /> En los últimos 90 días te aceptaron {won.length} de {recent.length} presupuestos.</p>}
    </>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Eye } from "lucide-react";
import { requireOrg, canWrite } from "@/lib/session";
import { isUuid } from "@/lib/utils";
import { Badge } from "@/components/ui/primitives";
import { QuoteSheet } from "@/components/quote/quote-sheet";
import { formatDate, formatMoney } from "@/lib/format";
import { EVENT_TEXT, QUOTE_STATUS, quoteLabel, quoteTotals } from "@/lib/quotes";
import { loadQuote, toLines } from "@/lib/quote-load";
import { cn } from "@/lib/utils";
import { QuoteActions, QuoteNote } from "./quote-actions";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return { title: "Presupuesto" };
  const s = await requireOrg();
  const { data } = await s.supabase.from("quotes").select("number, recipient_name").eq("id", id).maybeSingle();
  return { title: data ? `${quoteLabel(data.number)} · ${data.recipient_name}` : "Presupuesto" };
}

const fmtWhen = (iso: string) => new Date(iso).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const s = await requireOrg();
  const d = await loadQuote(s.supabase, s.org.org_id, id);
  if (!d) notFound();
  const { row: q, sheet } = d;
  const st = QUOTE_STATUS[sheet.status ?? "borrador"];
  const t = quoteTotals(toLines(d.items), q.show_iva ? Number(q.iva_pct) : 0);
  const edit = canWrite(s.org.role) || s.org.role === "logistica";
  const actors = [...new Set(d.events.map((e) => e.created_by).filter(Boolean))] as string[];
  const { data: people } = actors.length ? await s.supabase.from("profiles").select("id, full_name, email").in("id", actors) : { data: [] };
  const who = new Map(((people ?? []) as { id: string; full_name: string | null; email: string | null }[]).map((u) => [u.id, u.full_name || u.email || ""]));

  return (
    <>
      <Link href="/cotizaciones" className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" /> Cotizaciones</Link>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-2xl font-semibold">{quoteLabel(q.number)}</h1>
            <Badge tone={st.tone}>{st.label}</Badge>
            {q.views > 0 && <span className="inline-flex items-center gap-1 text-xs text-fg-subtle"><Eye className="size-3.5" /> Abierto {q.views} {q.views === 1 ? "vez" : "veces"}{q.last_view_at ? ` · último ${fmtWhen(q.last_view_at)}` : ""}</span>}
          </div>
          <p className="mt-1 text-[15px] font-medium">{q.recipient_name}</p>
          <p className="text-sm text-fg-muted">{formatDate(q.issued_on)}{q.valid_until ? ` · válido hasta ${formatDate(q.valid_until)}` : ""}{q.reference ? ` · ${q.reference}` : ""}</p>
        </div>
        <div className="text-right">
          <p className="text-2xl font-semibold tabular-nums">{formatMoney(q.total)}</p>
          <p className="text-xs text-fg-subtle">{q.show_iva ? `IVA ${String(q.iva_pct).replace(".", ",")}% incluido` : "sin IVA"}</p>
          {t.margin !== null && <p className={cn("text-xs font-medium", t.margin < 0.1 ? "text-danger" : "text-accent")}>Ganancia {Math.round(t.margin * 100)}% · {formatMoney((q.subtotal ?? 0) - (t.cost ?? 0))}</p>}
        </div>
      </div>

      <QuoteActions id={q.id} status={sheet.status ?? "borrador"} link={d.link} canEdit={edit} remitoDone={d.events.some((e) => e.kind === "remito")} />

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 overflow-x-auto">
          <div className="overflow-hidden rounded-xl border border-card-border bg-white" style={{ width: 816 * 0.78, height: 1056 * 0.78 }}>
            <div style={{ transform: "scale(0.78)", transformOrigin: "top left", width: 816 }}>
              <QuoteSheet data={sheet} qrSvg={d.qrSvg} />
            </div>
          </div>
        </div>
        <aside className="space-y-4">
          <section className="rounded-2xl border border-card-border bg-surface p-4">
            <h2 className="mb-3 text-sm font-semibold">Seguimiento</h2>
            <ol className="relative space-y-3 border-l border-border pl-4">
              {d.events.map((e) => (
                <li key={e.id} className="relative">
                  <span className={cn("absolute -left-[21px] top-1 size-2.5 rounded-full ring-2 ring-surface", e.kind === "aceptado" ? "bg-accent" : e.kind === "rechazado" ? "bg-danger" : e.kind === "visto" ? "bg-brand" : "bg-fg-subtle")} />
                  <p className="text-sm font-medium">{EVENT_TEXT[e.kind] ?? e.kind}{e.actor && e.actor !== "cliente" ? ` · ${e.actor}` : ""}</p>
                  {e.note && <p className="whitespace-pre-line text-xs text-fg-muted">{e.note}</p>}
                  <p className="text-[11px] text-fg-subtle">{fmtWhen(e.created_at)}{e.created_by && who.get(e.created_by) ? ` · ${who.get(e.created_by)}` : e.actor === "cliente" || (e.actor && !e.created_by) ? " · el cliente" : ""}</p>
                </li>
              ))}
            </ol>
            {edit && <QuoteNote id={q.id} />}
          </section>
          {t.cost !== null && (
            <section className="rounded-2xl border border-card-border bg-surface p-4 text-sm">
              <h2 className="mb-2 text-sm font-semibold">Números (solo los ves vos)</h2>
              <div className="flex justify-between"><span className="text-fg-muted">Venta sin IVA</span><span className="tabular-nums">{formatMoney(t.subtotal)}</span></div>
              <div className="flex justify-between"><span className="text-fg-muted">Costo</span><span className="tabular-nums">{formatMoney(t.cost)}</span></div>
              <div className="mt-1 flex justify-between border-t border-border pt-1 font-semibold"><span>Ganancia</span><span className="tabular-nums">{formatMoney(t.subtotal - (t.cost ?? 0))}</span></div>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}

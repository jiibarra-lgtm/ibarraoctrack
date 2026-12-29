import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, MapPin, PackageSearch } from "lucide-react";
import { requireOrg, canWrite } from "@/lib/session";
import { PageHeader } from "@/components/ui/primitives";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CopyButton } from "@/components/copy-button";
import { AddOrderButton, NewItemButton, type BoardItem } from "./board-ui";
import { RouteList } from "./route-ui";
import { ExportPendingButton, type PendingGroup } from "./export-ui";
import { lineQty } from "@/lib/delivery-items";
import { loadMissingLines } from "@/lib/po-missing";

export const metadata: Metadata = { title: "Para llevar" };

const todayAr = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const monthName = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\b(h|htal|hosp|hospital|gral|general|agudos|dr|de|del|la|el)\b\.?/g, " ").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

export default async function DeliveryBoardPage({ searchParams }: { searchParams: Promise<{ ver?: string; mes?: string }> }) {
  const sp = await searchParams;
  const s = await requireOrg();
  const org = s.org.org_id;
  const edit = canWrite(s.org.role) || s.org.role === "logistica";
  const [{ data: pend }, { data: done }, { data: orders }, { data: summary }, { data: dueDrafts }] = await Promise.all([
    s.supabase.from("delivery_board_overview").select("*").eq("org_id", org).eq("status", "pendiente").order("position").order("created_at").limit(500),
    s.supabase.from("delivery_board_overview").select("*").eq("org_id", org).eq("status", "entregado").order("delivered_on", { ascending: false }).order("position").limit(1000),
    s.supabase.from("purchase_orders_overview").select("id, bac_number, display_number, customer_name, dependencia, issue_date, status")
      .eq("org_id", org).not("status", "in", "(anulada,cerrada,borrador,completada)").order("issue_date", { ascending: false }).limit(300),
    s.supabase.from("po_delivery_summary").select("purchase_order_id, delivered_pct, due_date, is_late").eq("org_id", org),
    s.supabase.from("remito_drafts").select("id, title").eq("org_id", org).lte("scheduled_for", todayAr()).order("scheduled_for").limit(10),
  ]);
  const pending = (pend ?? []) as BoardItem[];
  const delivered = (done ?? []) as BoardItem[];
  const today = todayAr();

  // OC cargadas con entregas pendientes que no están en la lista
  const onBoard = new Set(pending.flatMap((i) => i.oc_refs));
  const sum = new Map((summary ?? []).map((x) => [x.purchase_order_id as string, x]));
  const missing = ((orders ?? []) as { id: string; bac_number: string | null; display_number: string | null; customer_name: string | null; dependencia: string | null; issue_date: string | null }[])
    .filter((o) => Number(sum.get(o.id)?.delivered_pct ?? 0) < 100 && !(o.bac_number && onBoard.has(o.bac_number.toUpperCase())))
    .sort((a, b) => Number(!!sum.get(b.id)?.is_late) - Number(!!sum.get(a.id)?.is_late) || String(sum.get(a.id)?.due_date ?? "9").localeCompare(String(sum.get(b.id)?.due_date ?? "9")));

  const missLines = sp.ver === "sin-agendar" ? await loadMissingLines(s.supabase, missing.slice(0, 80).map((o) => o.id)) : new Map<string, { text: string }>();
  const ver = sp.ver === "entregado" || sp.ver === "sin-agendar" ? sp.ver : "llevar";
  const months = [...new Set(delivered.map((i) => (i.delivered_on ?? "").slice(0, 7)).filter(Boolean))];
  const mes = sp.mes === "todos" ? "todos" : sp.mes && months.includes(sp.mes) ? sp.mes : months[0] ?? "todos";
  const shownDelivered = mes === "todos" ? delivered : delivered.filter((i) => i.delivered_on?.startsWith(mes));

  // Resumen en palabras
  const places = new Set(pending.map((i) => fold(i.place))).size;
  const late = pending.filter((i) => i.orders.some((o) => Number(o.delivered_pct ?? 0) < 100 && o.due_date && o.due_date < today)).length;
  const noAddress = new Set(pending.filter((i) => !i.address).map((i) => fold(i.place))).size;
  const weekAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 7 * 864e5).toISOString().slice(0, 10);
  const thisWeek = delivered.filter((i) => i.delivered_on && i.delivered_on > weekAgo).length;

  // Para la foto: agrupado por lugar, lo más urgente primero
  const addD = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const groupsMap = new Map<string, PendingGroup>();
  for (const i of pending) {
    const k = fold(i.place);
    const g = groupsMap.get(k) ?? { name: i.place, address: i.address, urgency: "sinfecha", due: null, daysLate: 0, entregas: 0, lines: [], ocs: [] } as PendingGroup;
    g.entregas++;
    if (!g.address && i.address) g.address = i.address;
    const ls = i.items?.length ? i.items.map((l) => ({ qty: lineQty(l), text: [l.product, l.note].filter(Boolean).join(" · ") })) : i.note ? [{ qty: "", text: i.note }] : [];
    g.lines.push(...ls);
    for (const o of i.orders) if (!g.ocs.includes(o.number)) g.ocs.push(o.number);
    if (!i.orders.length && i.oc_text && !g.ocs.includes(i.oc_text)) g.ocs.push(i.oc_text);
    const due = i.orders.filter((o) => Number(o.delivered_pct ?? 0) < 100 && o.due_date).map((o) => o.due_date!).sort()[0];
    if (due && (!g.due || due < g.due)) g.due = due;
    groupsMap.set(k, g);
  }
  const rank = { atrasada: 0, hoy: 1, semana: 2, despues: 3, sinfecha: 4 };
  const exportGroups = [...groupsMap.values()].map((g) => {
    const urgency: PendingGroup["urgency"] = !g.due ? "sinfecha" : g.due < today ? "atrasada" : g.due <= addD(today, 1) ? "hoy" : g.due <= addD(today, 7) ? "semana" : "despues";
    return { ...g, urgency, daysLate: g.due && g.due < today ? Math.round((Date.parse(today) - Date.parse(g.due)) / 864e5) : 0 };
  }).sort((a, b) => rank[a.urgency] - rank[b.urgency] || (a.due ?? "9").localeCompare(b.due ?? "9"));

  const tabs = [
    { k: "llevar", label: "Para llevar", n: pending.length },
    { k: "entregado", label: "Ya entregado", n: delivered.length },
    { k: "sin-agendar", label: "OC sin agendar", n: missing.length, warn: missing.length > 0 },
  ];

  return (
    <>
      <PageHeader title="Para llevar" description="Lo que hay que llevar, agrupado por lugar. Lo más urgente está arriba. Cuando lo entregás, tocá «Ya lo entregué»." actions={<div className="flex flex-wrap gap-2"><ExportPendingButton groups={exportGroups} />{edit && <NewItemButton />}</div>} />

      {/* Resumen en una línea */}
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Fact icon={MapPin} value={places} label={places === 1 ? "lugar para visitar" : "lugares para visitar"} sub={`${pending.length} entregas`} />
        <Fact icon={AlertTriangle} value={late} label={late === 1 ? "entrega atrasada" : "entregas atrasadas"} tone={late ? "danger" : undefined} sub={late ? "están arriba de todo" : "ninguna fuera de plazo"} />
        <Fact icon={CheckCircle2} value={thisWeek} label="entregadas esta semana" tone="accent" />
        <Fact icon={PackageSearch} value={missing.length} label="OC sin agendar" tone={missing.length ? "warn" : undefined} sub={missing.length ? "órdenes con mercadería pendiente que no están en la lista" : "todo agendado"} href="/entregas/pendientes?ver=sin-agendar" />
      </div>

      {(dueDrafts ?? []).length > 0 && (
        <div className="mb-4 rounded-2xl border border-warn/30 bg-warn-soft/40 px-4 py-3 text-sm">
          <p className="font-semibold">Remitos programados para hoy</p>
          <ul className="mt-1 space-y-0.5">{(dueDrafts ?? []).map((d) => <li key={d.id}><Link href={`/remitos?borrador=${d.id}`} className="underline-offset-2 hover:underline">{d.title} → emitir e imprimir</Link></li>)}</ul>
        </div>
      )}

      {noAddress > 0 && ver === "llevar" && <p className="-mt-2 mb-4 text-xs text-warn">{noAddress} lugar{noAddress === 1 ? "" : "es"} sin dirección: abrí «⋯ → Editar» para cargarla.</p>}

      {/* Pestañas */}
      <div className="mb-4 flex gap-1 overflow-x-auto rounded-xl bg-field p-1">
        {tabs.map((t) => (
          <Link key={t.k} href={`/entregas/pendientes${t.k === "llevar" ? "" : `?ver=${t.k}`}`}
            className={cn("flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium", ver === t.k ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg")}>
            {t.label}
            <span className={cn("rounded-full px-1.5 text-xs tabular-nums", t.warn ? "bg-warn-soft text-warn" : "bg-surface-2 text-fg-subtle")}>{t.n}</span>
          </Link>
        ))}
        <Link href="/lugares?ver=mapa" className="flex items-center justify-center whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-fg-muted hover:text-fg">Mapa</Link>
      </div>

      {ver === "llevar" && <RouteList items={pending} canEdit={edit} mode="pendiente" />}

      {ver === "entregado" && (
        <>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {[...months.slice(0, 8), "todos"].map((k) => (
              <Link key={k} href={`/entregas/pendientes?ver=entregado&mes=${k}`} className={cn("rounded-full px-3 py-1 text-xs font-medium capitalize", mes === k ? "bg-primary text-primary-fg" : "bg-field text-fg-muted hover:text-fg")}>
                {k === "todos" ? "Todos" : monthName(k)}
              </Link>
            ))}
          </div>
          <RouteList items={shownDelivered} canEdit={edit} mode="entregado" />
        </>
      )}

      {ver === "sin-agendar" && (
        <div className="overflow-hidden rounded-2xl border border-card-border bg-surface">
          <p className="border-b border-border px-4 py-3 text-sm text-fg-muted sm:px-5">Órdenes cargadas que todavía tienen mercadería por entregar y no están en tu lista. Tocá <b>Agendar</b> y se suman a «Para llevar» con sus productos.</p>
          {!missing.length ? <p className="px-5 py-10 text-center text-sm text-fg-muted">Todas las órdenes pendientes están agendadas.</p> : (
            <ul className="divide-y divide-border">
              {missing.slice(0, 80).map((o) => {
                const x = sum.get(o.id);
                const pct = Math.round(Number(x?.delivered_pct ?? 0));
                return (
                  <li key={o.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                    <Link href={`/ordenes/${o.id}?tab=entregas`} className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{o.dependencia || o.customer_name}</span>
                      <span className="flex items-center gap-1 font-mono text-xs text-fg-subtle">{o.bac_number ?? o.display_number}</span>
                      {missLines.get(o.id) && <span className="mt-0.5 block text-xs text-warn">Falta: {missLines.get(o.id)!.text}</span>}
                    </Link>
                    <span className={cn("text-xs", x?.is_late ? "font-semibold text-danger" : "text-fg-subtle")}>
                      {x?.is_late ? "Atrasada · " : ""}{pct}% entregado{x?.due_date ? ` · vence ${formatDate(x.due_date as string)}` : ""}
                    </span>
                    <CopyButton text={String(o.bac_number ?? o.display_number)} />
                    {edit && <AddOrderButton poId={o.id} />}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

function Fact({ icon: I, value, label, sub, tone, href }: { icon: React.ElementType; value: number; label: string; sub?: string; tone?: "danger" | "warn" | "accent"; href?: string }) {
  const body = (
    <>
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", tone === "danger" ? "bg-danger-soft text-danger" : tone === "warn" ? "bg-warn-soft text-warn" : tone === "accent" ? "bg-accent-soft text-accent" : "bg-field text-fg-muted")}><I className="size-[18px]" /></span>
      <span className="min-w-0">
        <span className="block text-2xl font-semibold leading-none tabular-nums">{value}</span>
        <span className="mt-1 block text-xs font-medium">{label}</span>
        {sub && <span className="block text-[11px] leading-tight text-fg-subtle">{sub}</span>}
      </span>
    </>
  );
  const cls = "flex items-start gap-3 rounded-2xl border border-card-border bg-surface p-3.5";
  return href ? <Link href={href} className={cn(cls, "hover:bg-surface-2/60")}>{body}</Link> : <div className={cls}>{body}</div>;
}

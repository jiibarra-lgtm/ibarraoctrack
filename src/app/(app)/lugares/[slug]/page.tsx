import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, FileText, Folder, MapPin, Receipt, Truck, Wallet } from "lucide-react";
import { requireOrg, canWrite } from "@/lib/session";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadFolders } from "@/lib/places-folder";
import { loadMissingLines } from "@/lib/po-missing";
import { PickAll, PickBox, PrintPicker } from "@/components/remito/print-picker";
import { PlaceNotes, PortalBox } from "../ui";

export const metadata: Metadata = { title: "Lugar" };

const STATUS: Record<string, string> = { emitido: "Emitido", entregado: "Entregado", firmado: "Firmado", anulado: "Anulado", borrador: "Borrador" };

export default async function PlaceFolderPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ ver?: string }> }) {
  const { slug } = await params;
  const { ver } = await searchParams;
  const s = await requireOrg();
  const f = (await loadFolders(s.supabase, s.org.org_id)).find((x) => x.slug === decodeURIComponent(slug) || x.slug === slug);
  if (!f) notFound();
  const edit = canWrite(s.org.role) || s.org.role === "logistica";
  const [miss, { data: note }, { data: portal }] = await Promise.all([
    loadMissingLines(s.supabase, f.orders.filter((o) => o.delivered_pct < 100).map((o) => o.id)),
    s.supabase.from("place_notes").select("body").eq("org_id", s.org.org_id).eq("slug", f.slug).maybeSingle(),
    s.supabase.from("place_portals").select("token, views, last_view_at").eq("org_id", s.org.org_id).eq("slug", f.slug).maybeSingle(),
  ]);

  const pend = f.deliveries.filter((d) => d.status === "pendiente");
  const done = f.deliveries.filter((d) => d.status !== "pendiente");
  const openOrders = f.orders.filter((o) => o.delivered_pct < 100);
  const owed = f.invoices.reduce((a, i) => a + Math.max(0, i.balance), 0);
  const tabs = [
    { k: "todo", label: "Todo" },
    { k: "ordenes", label: "Órdenes", n: f.orders.length },
    { k: "entregas", label: "Entregas", n: f.deliveries.length },
    { k: "remitos", label: "Remitos", n: f.remitos.length },
    { k: "facturas", label: "Facturas", n: f.invoices.length },
  ];
  const tab = tabs.some((t) => t.k === ver) ? ver! : "todo";
  const show = (k: string) => tab === "todo" || tab === k;
  const lim = (n: number) => (tab === "todo" ? n : 1000);
  const base = `/lugares/${f.slug}`;

  return (
    <>
      <Link href="/lugares" className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" /> Lugares</Link>
      <header className="mb-5 flex items-start gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-[#e2a93b]/15 text-[#e2a93b]"><Folder className="size-7" /></span>
        <div className="min-w-0">
          <h1 className="text-xl font-semibold leading-tight text-balance sm:text-2xl">{f.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg-muted">
            {f.address && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(f.address + ", CABA")}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-fg hover:underline"><MapPin className="size-3.5" /> {f.address}</a>}
            {f.codes.length > 0 && <span>Código {f.codes.join(", ")}</span>}
            {f.cuit && <span>CUIT {f.cuit}</span>}
          </p>
        </div>
      </header>

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat icon={FileText} value={String(f.orders.length)} label="órdenes de compra" sub={openOrders.length ? `${openOrders.length} con entregas pendientes` : "todas entregadas"} />
        <Stat icon={Truck} value={String(pend.length)} label="para llevar" sub={`${done.length} ya entregadas`} tone={pend.length ? "warn" : undefined} />
        <Stat icon={Receipt} value={String(f.remitos.length)} label="remitos" sub={f.remitos[0] ? `último ${formatDate(f.remitos[0].issued_at)}` : undefined} />
        <Stat icon={Wallet} value={formatMoney(f.awarded)} label="adjudicado" sub={owed > 0 ? `${formatMoney(owed)} por cobrar` : f.invoices.length ? "todo cobrado" : undefined} />
      </div>

      <div className="mb-4 flex gap-1 overflow-x-auto rounded-xl bg-field p-1">
        {tabs.map((t) => (
          <Link key={t.k} href={t.k === "todo" ? base : `${base}?ver=${t.k}`} className={cn("flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium", tab === t.k ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg")}>
            {t.label}{t.n !== undefined && <span className="rounded-full bg-surface-2 px-1.5 text-xs tabular-nums text-fg-subtle">{t.n}</span>}
          </Link>
        ))}
      </div>

      {tab === "todo" && (
        <div className="mb-5 grid gap-3 lg:grid-cols-2">
          <PlaceNotes slug={f.slug} initial={note?.body ?? ""} canEdit={edit} />
          <PortalBox slug={f.slug} portal={portal ?? null} canEdit={edit} />
        </div>
      )}

      <PrintPicker back={tab === "todo" ? base : `${base}?ver=${tab}`}>
      <div className="space-y-5">
        {show("entregas") && pend.length > 0 && (
          <Section title="Para llevar" count={pend.length} href="/entregas/pendientes">
            {pend.slice(0, lim(50)).map((d) => (
              <Row key={d.id} left={d.note || d.place} sub={d.oc ? `OC ${d.oc}` : d.place} right={<span className="rounded-full bg-warn-soft px-2 py-0.5 text-xs font-medium text-warn">Pendiente</span>} />
            ))}
          </Section>
        )}

        {show("ordenes") && (
          <Section title="Órdenes de compra" count={f.orders.length} more={tab === "todo" && f.orders.length > 8 ? `${base}?ver=ordenes` : undefined}>
            {!f.orders.length && <Empty>No hay órdenes cargadas para este lugar.</Empty>}
            {f.orders.slice(0, lim(8)).map((o) => (
              <Row key={o.id} href={`/ordenes/${o.id}`} left={<span className="font-mono">{o.number}</span>}
                sub={`${o.issue_date ? formatDate(o.issue_date) : "Sin fecha"}${o.due_date && o.delivered_pct < 100 ? ` · vence ${formatDate(o.due_date)}` : ""}`}
                extra={miss.get(o.id) ? <>Falta: {miss.get(o.id)!.text}</> : undefined}
                right={<span className="flex flex-col items-end gap-0.5"><span className="text-sm font-semibold tabular-nums">{formatMoney(o.total, o.currency)}</span><Pct v={o.delivered_pct} /></span>} />
            ))}
          </Section>
        )}

        {show("remitos") && (
          <Section title="Remitos" count={f.remitos.length} more={tab === "todo" && f.remitos.length > 8 ? `${base}?ver=remitos` : undefined}
            action={<PickAll ids={f.remitos.slice(0, lim(8)).map((r) => r.id)} label="Tildar para imprimir" />}>
            {!f.remitos.length && <Empty>No hay remitos para este lugar.</Empty>}
            {f.remitos.slice(0, lim(8)).map((r) => (
              <Row key={r.id} href={`/remitos/${r.id}`} pick={r.id}
                left={<>N° {String(r.pos).padStart(4, "0")}-{String(r.number).padStart(8, "0")}</>}
                sub={r.items || r.name}
                right={<span className="flex flex-col items-end gap-0.5 text-xs">
                  <span className="text-fg-subtle">{formatDate(r.issued_at)}</span>
                  {r.oc ? (r.po_id ? <span className="font-mono text-accent">OC {r.oc}</span> : <span className="font-mono text-fg-subtle" title="Esa OC todavía no está cargada">OC {r.oc} (sin cargar)</span>) : <span className="text-fg-subtle">{STATUS[r.status] ?? r.status}</span>}
                </span>} />
            ))}
          </Section>
        )}

        {show("entregas") && done.length > 0 && (
          <Section title="Ya entregado" count={done.length} more={tab === "todo" && done.length > 6 ? `${base}?ver=entregas` : undefined}>
            {done.slice(0, lim(6)).map((d) => (
              <Row key={d.id} left={d.note || d.place} sub={d.oc ? `OC ${d.oc}` : undefined}
                right={<span className="inline-flex items-center gap-1 text-xs text-accent"><CheckCircle2 className="size-3.5" />{d.delivered_on ? formatDate(d.delivered_on) : "Entregado"}</span>} />
            ))}
          </Section>
        )}

        {show("facturas") && (tab === "facturas" || f.invoices.length > 0) && (
          <Section title="Facturas" count={f.invoices.length} more={tab === "todo" && f.invoices.length > 6 ? `${base}?ver=facturas` : undefined}>
            {!f.invoices.length && <Empty>No hay facturas para este lugar.</Empty>}
            {f.invoices.slice(0, lim(6)).map((i) => (
              <Row key={i.id} href={`/facturas/${i.id}`} left={<span className="font-mono">{i.label}</span>} sub={formatDate(i.issue_date)}
                right={<span className="flex flex-col items-end gap-0.5"><span className="text-sm font-semibold tabular-nums">{formatMoney(i.total)}</span>
                  <span className={cn("text-xs", i.balance > 0 ? "text-warn" : "text-accent")}>{i.balance > 0 ? `debe ${formatMoney(i.balance)}` : "cobrada"}</span></span>} />
            ))}
          </Section>
        )}
      </div>
      </PrintPicker>
    </>
  );
}

function Stat({ icon: I, value, label, sub, tone }: { icon: React.ElementType; value: string; label: string; sub?: string; tone?: "warn" }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-card-border bg-surface p-3.5">
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", tone === "warn" ? "bg-warn-soft text-warn" : "bg-field text-fg-muted")}><I className="size-[18px]" /></span>
      <span className="min-w-0">
        <span className="block truncate text-xl font-semibold leading-none tabular-nums">{value}</span>
        <span className="mt-1 block text-xs font-medium">{label}</span>
        {sub && <span className="block text-[11px] leading-tight text-fg-subtle">{sub}</span>}
      </span>
    </div>
  );
}

function Section({ title, count, href, more, action, children }: { title: string; count: number; href?: string; more?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-card-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-4 py-3 sm:px-5">
        <h2 className="text-sm font-semibold">{title} <span className="font-normal text-fg-subtle">· {count}</span></h2>
        {href && <Link href={href} className="text-xs text-fg-muted hover:text-fg">Abrir lista</Link>}
        {action}
      </div>
      <ul className="divide-y divide-border">{children}</ul>
      {more && <Link href={more} className="block border-t border-border px-5 py-2.5 text-center text-xs font-medium text-fg-muted hover:bg-surface-2/60 hover:text-fg">Ver todos ({count})</Link>}
    </section>
  );
}

function Row({ left, sub, right, href, extra, pick }: { left: React.ReactNode; sub?: string; right?: React.ReactNode; href?: string; extra?: React.ReactNode; pick?: string }) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{left}</span>
        {sub && <span className="block truncate text-xs text-fg-subtle first-letter:uppercase">{sub}</span>}
        {extra && <span className="mt-0.5 block text-xs text-warn">{extra}</span>}
      </span>
      {right}
    </>
  );
  const cls = cn("flex flex-1 items-center gap-3 py-2.5 pr-4 sm:pr-5", pick ? "pl-1" : "pl-4 sm:pl-5");
  return (
    <li className={cn(pick && "flex items-center pl-1.5 sm:pl-2.5")}>
      {pick && <PickBox id={pick} />}
      {href ? <Link href={href} className={cn(cls, "min-w-0 hover:bg-surface-2/60")}>{body}</Link> : <div className={cls}>{body}</div>}
    </li>
  );
}

function Pct({ v }: { v: number }) {
  const p = Math.round(v);
  return <span className={cn("text-xs tabular-nums", p >= 100 ? "text-accent" : p > 0 ? "text-warn" : "text-fg-subtle")}>{p >= 100 ? "Entregada" : `${p}% entregado`}</span>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <li className="px-5 py-6 text-center text-sm text-fg-muted">{children}</li>;
}

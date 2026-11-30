import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, ChevronRight, FileCheck2, Inbox, MailWarning, Search, Stamp, Upload } from "lucide-react";
import { requireOrg } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { CopyButton } from "@/components/ui/copy-button";
import { formatDate, formatMoney } from "@/lib/format";
import type { InboxRow } from "@/lib/bac-track";
import { cn } from "@/lib/utils";
import { ContractActs } from "@/components/bac/contract-acts";

export const metadata: Metadata = { title: "Avisos del BAC" };

type Stage = "falta" | "cargada" | "plazo" | "prd";
const STAGE: Record<Stage, { label: string; cls: string }> = {
  falta: { label: "Falta cargar", cls: "bg-warn-soft text-warn" },
  cargada: { label: "Cargada", cls: "bg-surface-2 text-fg-muted" },
  plazo: { label: "Plazo de entrega corriendo", cls: "bg-info-soft text-brand" },
  prd: { label: "Recibida · ya se factura", cls: "bg-accent-soft text-accent" },
};
const stageOf = (r: InboxRow): Stage => (!r.loaded ? "falta" : r.prd_number ? "prd" : r.perfected_at ? "plazo" : "cargada");

const FILTERS = [["pendientes", "Faltan cargar"], ["plazo", "Plazo corriendo"], ["prd", "Recibidas (PRD)"], ["todas", "Todas"]] as const;

export default async function BacInboxPage({ searchParams }: { searchParams: Promise<{ f?: string; q?: string }> }) {
  const sp = await searchParams;
  const q = sp.q ?? "";
  const s = await requireOrg();
  const [{ data }, { data: tok }] = await Promise.all([
    s.supabase.from("bac_inbox_overview").select("*").eq("org_id", s.org.org_id).order("first_seen_at", { ascending: false }).limit(2000),
    s.supabase.from("inbound_tokens").select("last_used_at").eq("org_id", s.org.org_id).maybeSingle(),
  ]);
  const all = ((data ?? []) as InboxRow[]).filter((r) => !r.dismissed);
  const pending = all.filter((r) => !r.loaded);
  const f = sp.f ?? (pending.length ? "pendientes" : "todas");
  const count = (st: Stage) => all.filter((r) => stageOf(r) === st).length;
  const needle = q.trim().toLowerCase();
  const rows = all
    .filter((r) => (f === "pendientes" ? !r.loaded : f === "plazo" ? stageOf(r) === "plazo" : f === "prd" ? !!r.prd_number : true))
    .filter((r) => !needle || [r.bac_number, r.unit_name, r.convenio_name, r.process_name, r.prd_number].some((x) => x?.toLowerCase().includes(needle)))
    .sort((a, b) => (b.notified_at ?? b.perfected_at ?? b.first_seen_at).localeCompare(a.notified_at ?? a.perfected_at ?? a.first_seen_at));

  const steps = [
    { icon: Inbox, title: "El BAC te avisa", text: "Llega el mail con la orden. Acá aparece sola.", n: all.length, href: "/bac?f=todas" },
    { icon: Upload, title: "La cargás", text: "Pegás o subís el documento contractual.", n: pending.length, href: "/bac?f=pendientes", warn: pending.length > 0, nLabel: pending.length ? "faltan" : "al día" },
    { icon: Stamp, title: "Se perfecciona", text: "Desde ese día corre el plazo para entregar.", n: count("plazo"), href: "/bac?f=plazo" },
    { icon: FileCheck2, title: "Te la reciben (PRD)", text: "Parte de recepción definitiva: ya podés facturar.", n: count("prd"), href: "/bac?f=prd" },
  ];

  return (
    <>
      <PageHeader title="Avisos del BAC" description="Cada orden que el BAC te avisó por mail: si ya está en el sistema y en qué etapa va."
        actions={<Button asChild><Link href="/ordenes/importar"><Upload /> Cargar orden</Link></Button>} />

      {/* Estado general */}
      <div className={cn("mb-5 flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 sm:px-5", pending.length ? "border-warn/40 bg-warn-soft/40" : "border-accent/30 bg-accent-soft/40")}>
        {pending.length ? <MailWarning className="size-5 shrink-0 text-warn" /> : <CheckCircle2 className="size-5 shrink-0 text-accent" />}
        <p className="min-w-0 flex-1 text-sm">
          {pending.length
            ? <><b>Te faltan cargar {pending.length} orden{pending.length === 1 ? "" : "es"}</b> que el BAC ya te avisó.</>
            : <><b>Están todas cargadas.</b> Las {all.length} órdenes que avisó el BAC ya están en el sistema.</>}
          <span className="ml-1 text-fg-subtle">{tok?.last_used_at ? `Mails revisados el ${formatDate(tok.last_used_at)}.` : "Conectá tu Gmail en Configuración para que se lean solos."}</span>
        </p>
        {pending.length > 0 && <Button asChild size="sm"><Link href="/ordenes/importar">Cargarlas</Link></Button>}
      </div>

      {/* Las etapas, explicadas */}
      <ol className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {steps.map((st, i) => (
          <li key={st.title}>
            <Link href={st.href} className={cn("relative block h-full rounded-2xl border border-card-border bg-surface p-4 transition-colors hover:bg-surface-2/60", f === st.href.split("f=")[1] && "ring-2 ring-brand/50")}>
              <div className="flex items-center gap-2">
                <span className="grid size-7 place-items-center rounded-full bg-field text-xs font-semibold">{i + 1}</span>
                <st.icon className="size-4 text-fg-muted" />
              </div>
              <p className="mt-2 text-sm font-semibold">{st.title}</p>
              <p className="text-xs text-fg-subtle">{st.text}</p>
              <p className={cn("mt-2 text-2xl font-semibold tabular-nums", st.warn && "text-warn")}>{st.n}<span className="ml-1 text-xs font-normal text-fg-subtle">{st.nLabel ?? "órdenes"}</span></p>
              {i < 3 && <ChevronRight className="absolute -right-3 top-1/2 hidden size-5 -translate-y-1/2 text-fg-subtle lg:block" />}
            </Link>
          </li>
        ))}
      </ol>

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map(([k, l]) => (
              <Link key={k} href={`/bac?f=${k}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
                className={cn("rounded-full px-3 py-1 text-xs font-medium", f === k ? "bg-primary text-primary-fg" : "bg-field text-fg-muted hover:text-fg")}>
                {l} · {k === "pendientes" ? pending.length : k === "plazo" ? count("plazo") : k === "prd" ? count("prd") : all.length}
              </Link>
            ))}
          </div>
          <form className="relative w-full sm:w-72">
            <input type="hidden" name="f" value={f} />
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
            <input name="q" defaultValue={q} placeholder="Buscar OC, hospital, convenio…" className="h-9 w-full rounded-full border border-card-border bg-field pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
          </form>
        </div>
        {!rows.length ? (
          <EmptyState icon={<Inbox />} title={!all.length ? "Todavía no hay avisos" : f === "pendientes" ? "No falta cargar ninguna" : "No hay órdenes en esta etapa"}
            description={all.length ? undefined : "Cuando conectes tu Gmail, acá aparecen todas las órdenes que te avisa el BAC."}
            action={!all.length && <Button asChild variant="secondary"><Link href="/configuracion#gmail">Conectar Gmail</Link></Button>} />
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((r) => {
              const st = stageOf(r);
              return (
                <li key={r.id}>
                  <Link href={`/bac/${r.bac_number}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface-2/60 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_130px_200px] sm:px-5">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1 font-mono text-sm font-semibold">{r.bac_number}<CopyButton value={r.bac_number} /></p>
                      <p className="truncate text-xs text-fg-muted">{r.unit_name ?? `Unidad ${r.unit_code}`}</p>
                    </div>
                    <div className="col-span-2 min-w-0 text-xs text-fg-subtle sm:col-span-1">
                      <p className="truncate">{r.convenio_name ?? r.process_name ?? "—"}</p>
                      {r.prd_number && <p className="truncate">PRD {r.prd_number}</p>}
                    </div>
                    <div className="hidden text-xs text-fg-subtle sm:block">
                      <p>Avisó {formatDate(r.notified_at ?? r.first_seen_at)}</p>
                      {r.po_total && <p className="font-medium tabular-nums text-fg">{formatMoney(r.po_total, r.po_currency ?? "ARS")}</p>}
                    </div>
                    <div className="col-start-2 row-start-1 justify-self-end sm:col-start-auto sm:row-start-auto">
                      <span className={cn("whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium", STAGE[st].cls)}>{STAGE[st].label}</span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <div className="mt-6">
        <ContractActs sb={s.supabase} org={s.org.org_id} canEdit={["admin", "finanzas", "compras"].includes(s.org.role)} />
      </div>
    </>
  );
}

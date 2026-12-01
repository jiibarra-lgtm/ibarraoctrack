import type { Metadata } from "next";
import Link from "next/link";
import { FileText, Folder, MapPin, Receipt, Search, Truck } from "lucide-react";
import { requireOrg } from "@/lib/session";
import { PageHeader } from "@/components/ui/primitives";
import { formatDate, formatMoney } from "@/lib/format";
import { fold, loadFolders } from "@/lib/places-folder";

export const metadata: Metadata = { title: "Lugares" };

export default async function PlacesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const s = await requireOrg();
  const all = await loadFolders(s.supabase, s.org.org_id);
  const t = fold(q.trim());
  const folders = !t ? all : all.filter((f) => fold([f.name, f.address, ...f.codes, ...f.orders.map((o) => o.number), ...f.deliveries.map((d) => d.place)].join(" ")).includes(t));

  return (
    <>
      <PageHeader title="Lugares" description="Una carpeta por hospital u organismo con todo junto: órdenes, entregas, remitos y facturas." />
      <form className="relative mb-5">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
        <input name="q" defaultValue={q} placeholder="Buscar hospital, dirección, código u OC… (ej. Muñiz)" className="h-11 w-full rounded-xl border border-card-border bg-field pl-9 pr-3 text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
      </form>
      {!folders.length && <p className="rounded-2xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-fg-muted">No hay lugares que coincidan.</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {folders.map((f) => {
          const pend = f.deliveries.filter((d) => d.status === "pendiente").length;
          return (
            <Link key={f.slug} href={`/lugares/${f.slug}`} className="group flex flex-col rounded-2xl border border-card-border bg-surface p-4 transition-colors hover:bg-surface-2/60">
              <div className="flex items-start gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#e2a93b]/15 text-[#e2a93b]"><Folder className="size-6 fill-current/20" /></span>
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 font-semibold leading-snug">{f.name}</p>
                  <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-fg-subtle">{f.address ? <><MapPin className="size-3 shrink-0" /> {f.address}</> : "Sin dirección"}{f.codes.length ? ` · ${f.codes.join(", ")}` : ""}</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-muted">
                <span className="inline-flex items-center gap-1"><FileText className="size-3.5" /> {f.orders.length} OC</span>
                <span className="inline-flex items-center gap-1"><Receipt className="size-3.5" /> {f.remitos.length} remitos</span>
                <span className="inline-flex items-center gap-1"><Truck className="size-3.5" /> {f.deliveries.length} entregas</span>
                {pend > 0 && <span className="rounded-full bg-warn-soft px-2 font-medium text-warn">{pend} para llevar</span>}
              </div>
              <div className="mt-auto flex items-baseline justify-between pt-3 text-xs">
                <span className="text-fg-subtle">{f.lastActivity ? `Último movimiento ${formatDate(f.lastActivity)}` : ""}</span>
                {f.awarded > 0 && <span className="font-semibold tabular-nums text-fg">{formatMoney(f.awarded)}</span>}
              </div>
            </Link>
          );
        })}
      </div>
    </>
  );
}

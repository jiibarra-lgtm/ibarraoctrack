import type { Metadata } from "next";
import Link from "next/link";
import { requireOrg } from "@/lib/session";
import { PageHeader } from "@/components/ui/primitives";
import { loadRemito } from "@/lib/remito-load";
import { cleanOrgName } from "@/lib/contacts";
import { cn } from "@/lib/utils";
import { MonthArchive, type ArchiveRemito } from "./archive-ui";

export const metadata: Metadata = { title: "Archivo mensual de remitos" };

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const ymAr = (iso: string) => new Date(Date.parse(iso) - 3 * 3600e3).toISOString().slice(0, 7);
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

export default async function ArchivoPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const sp = await searchParams;
  const s = await requireOrg();
  const org = s.org.org_id;
  const { data: all } = await s.supabase.from("remitos").select("issued_at").eq("org_id", org).order("issued_at", { ascending: false }).limit(5000);
  const counts = new Map<string, number>();
  for (const r of all ?? []) { const m = ymAr(r.issued_at as string); counts.set(m, (counts.get(m) ?? 0) + 1); }
  const months = [...counts.keys()].sort().reverse();
  const mes = sp.mes && /^\d{4}-\d{2}$/.test(sp.mes) ? sp.mes : months[0] ?? ymAr(new Date().toISOString());

  // Del 1 al último día del mes, en hora de Buenos Aires
  const [y, m] = mes.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1, 3)).toISOString();
  const to = new Date(Date.UTC(y, m, 1, 3)).toISOString();
  const { data: rows } = await s.supabase.from("remitos").select("id, customer_id, recipient_name").eq("org_id", org)
    .gte("issued_at", from).lt("issued_at", to).order("issued_at").limit(400);
  const custIds = [...new Set((rows ?? []).map((r) => r.customer_id).filter(Boolean))] as string[];
  const { data: custs } = custIds.length ? await s.supabase.from("customers").select("id, name").in("id", custIds) : { data: [] };
  const custName = new Map((custs ?? []).map((c) => [c.id as string, c.name as string]));

  const list: ArchiveRemito[] = [];
  const ids = rows ?? [];
  for (let i = 0; i < ids.length; i += 8) {
    const chunk = await Promise.all(ids.slice(i, i + 8).map(async (r): Promise<ArchiveRemito | null> => {
      const d = await loadRemito(s.supabase, org, r.id as string);
      if (!d) return null;
      const folder = cleanOrgName((r.customer_id && custName.get(r.customer_id as string)) || (r.recipient_name as string) || "Sin destinatario");
      return { id: d.row.id, label: d.row.label, issuedAt: d.row.issued_at, status: d.row.status, oc: d.row.po_number, folder, recipient: d.row.recipient_name, sheet: d.sheet, qrSvg: d.qrSvg, qrCaption: d.qrCaption, barcodeSvg: d.barcodeSvg };
    }));
    list.push(...chunk.filter((x): x is ArchiveRemito => x !== null));
  }

  return (
    <>
      <PageHeader breadcrumb={<Link href="/remitos?v=historial" className="hover:text-fg">Remitos</Link>} title="Archivo mensual de remitos"
        description="Todos los remitos del mes en un ZIP, con una carpeta por hospital y un PDF por remito, tal cual se imprimen." />
      <div className="mb-5 flex flex-wrap gap-2">
        {months.slice(0, 18).map((k) => (
          <Link key={k} href={`/remitos/archivo?mes=${k}`} className={cn("rounded-full border px-3 py-1.5 text-sm", k === mes ? "border-brand bg-brand text-white" : "border-card-border bg-field text-fg-muted hover:text-fg")}>
            {monthLabel(k)} <span className="opacity-70">· {counts.get(k)}</span>
          </Link>
        ))}
      </div>
      <MonthArchive key={mes} month={mes} monthName={monthLabel(mes)} remitos={list} />
    </>
  );
}

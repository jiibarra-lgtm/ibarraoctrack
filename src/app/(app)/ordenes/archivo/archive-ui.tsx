"use client";
import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Download, FileText, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, EmptyState } from "@/components/ui/primitives";
import { formatDate, formatMoney } from "@/lib/format";
import { buildOcPdf, type OcPdfData } from "@/lib/oc-pdf";

export type ArchiveOc = { id: string; number: string; issueDate: string; status: string; folder: string; total: number; pdfUrl: string | null; data: OcPdfData };

const safe = (s: string) => s.normalize("NFC").replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim().slice(0, 90);
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");

export function OcMonthArchive({ monthName, orders }: { monthName: string; orders: ArchiveOc[] }) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const folders = React.useMemo(() => {
    const m = new Map<string, { name: string; items: ArchiveOc[] }>();
    for (const o of orders) {
      const k = fold(o.folder) || "sin";
      const g = m.get(k) ?? { name: o.folder, items: [] as ArchiveOc[] };
      g.items.push(o);
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
  }, [orders]);
  const originals = orders.filter((o) => o.pdfUrl).length;

  const build = async () => {
    setBusy("Preparando…");
    try {
      const { zipSync } = await import("fflate");
      const root = safe(`OC ${monthName}`);
      const files: Record<string, [Uint8Array, { level: 0 }]> = {};
      const index: string[][] = [["Carpeta", "Archivo", "OC", "Fecha", "Total", "Estado", "PDF"]];
      const failed: string[] = [];
      let n = 0;
      for (const f of folders) {
        for (const o of f.items) {
          n++;
          setBusy(`OC ${n} de ${orders.length} · ${f.name}`);
          try {
            let bytes: Uint8Array | null = null, kind = "Original de BAC";
            if (o.pdfUrl) {
              const r = await fetch(o.pdfUrl);
              if (r.ok) bytes = new Uint8Array(await r.arrayBuffer());
            }
            if (!bytes) { bytes = await buildOcPdf(o.data); kind = "Armado con los datos de BAC"; }
            const name = safe(`${o.issueDate} - OC ${o.number}`) + ".pdf";
            files[`${root}/${safe(f.name)}/${name}`] = [bytes, { level: 0 }];
            index.push([f.name, name, o.number, o.issueDate, String(o.total).replace(".", ","), o.status, kind]);
          } catch {
            failed.push(o.number);
          }
        }
      }
      const csv = "\ufeff" + index.map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\r\n");
      files[`${root}/Indice.csv`] = [new TextEncoder().encode(csv), { level: 0 }];
      setBusy("Armando el ZIP…");
      const zip = zipSync(files);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([zip as BlobPart], { type: "application/zip" }));
      a.download = `${root}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      if (failed.length) toast.warning(`No se pudieron incluir: ${failed.join(", ")}`);
      else toast.success(`Listo: ${orders.length} OC en ${folders.length} carpetas`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo armar el ZIP");
    } finally {
      setBusy(null);
    }
  };

  if (!orders.length) return <EmptyState icon={<FolderOpen />} title={`No hay OC en ${monthName}`} description="Elegí otro mes arriba." />;
  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <p className="font-semibold">{monthName}: {orders.length} OC en {folders.length} carpetas</p>
          <p className="text-sm text-fg-muted">{originals} con el PDF original de BAC · {orders.length - originals} se arman con los datos cargados</p>
        </div>
        <Button className="h-11" onClick={build} loading={!!busy}>{!busy && <Download />} {busy ?? "Descargar ZIP del mes"}</Button>
      </Card>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {folders.map((f) => (
          <Card key={f.name} className="p-4">
            <p className="flex items-center gap-2 font-medium"><FolderOpen className="size-4 text-brand" /> {f.name}</p>
            <ul className="mt-2 space-y-1 text-sm">
              {f.items.map((o) => (
                <li key={o.id} className="flex items-baseline justify-between gap-2">
                  <Link href={`/ordenes/${o.id}`} className="flex items-center gap-1 font-mono hover:underline"><FileText className={o.pdfUrl ? "size-3.5 text-accent" : "size-3.5 text-fg-subtle"} />{o.number}</Link>
                  <span className="truncate text-xs text-fg-subtle">{formatDate(o.issueDate)} · {formatMoney(o.total, o.data.currency)}</span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}

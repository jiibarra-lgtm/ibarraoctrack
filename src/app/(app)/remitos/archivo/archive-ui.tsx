"use client";
import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Download, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, EmptyState } from "@/components/ui/primitives";
import { RemitoSheet } from "@/components/remito/remito-sheet";
import { formatDate } from "@/lib/format";
import type { RemitoSheetData } from "@/lib/remitos";

export type ArchiveRemito = {
  id: string; label: string; issuedAt: string; status: string; oc: string | null; folder: string; recipient: string;
  sheet: RemitoSheetData; qrSvg: string | null; qrCaption: string | null; barcodeSvg: string | null;
};

const W = 612, H = 792; // carta en puntos
const safe = (s: string) => s.normalize("NFC").replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim().slice(0, 90);
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
const dayAr = (iso: string) => new Date(Date.parse(iso) - 3 * 3600e3).toISOString().slice(0, 10);

export function MonthArchive({ month, monthName, remitos }: { month: string; monthName: string; remitos: ArchiveRemito[] }) {
  const [voided, setVoided] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const sheets = React.useRef<Record<string, HTMLDivElement | null>>({});
  const chosen = remitos.filter((r) => voided || r.status !== "anulado");

  // Carpetas: mismo hospital escrito distinto va junto (se usa el nombre que más aparece)
  const folders = React.useMemo(() => {
    const m = new Map<string, { name: string; names: Map<string, number>; items: ArchiveRemito[] }>();
    for (const r of chosen) {
      const k = fold(r.folder) || "sin";
      const g = m.get(k) ?? { name: r.folder, names: new Map<string, number>(), items: [] as ArchiveRemito[] };
      g.items.push(r);
      g.names.set(r.folder, (g.names.get(r.folder) ?? 0) + 1);
      g.name = [...g.names.entries()].sort((a, b) => b[1] - a[1])[0][0];
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
  }, [chosen]);

  const build = async () => {
    if (!chosen.length) return;
    setBusy("Preparando…");
    try {
      const [{ PDFDocument }, { toJpeg }, { zipSync }] = await Promise.all([import("pdf-lib"), import("html-to-image"), import("fflate")]);
      const root = safe(`Remitos ${monthName}`);
      const files: Record<string, [Uint8Array, { level: 0 }]> = {};
      const index: string[][] = [["Carpeta", "Archivo", "Remito", "Fecha", "OC", "Destinatario", "Estado"]];
      const failed: string[] = [];
      let n = 0;
      for (const f of folders) {
        for (const r of f.items) {
          n++;
          setBusy(`Remito ${n} de ${chosen.length} · ${f.name}`);
          try {
            const el = sheets.current[r.id];
            if (!el) throw new Error("hoja");
            const jpg = await toJpeg(el, { pixelRatio: 2, quality: 0.9, backgroundColor: "#ffffff", cacheBust: true });
            const pdf = await PDFDocument.create();
            pdf.setTitle(`Remito ${r.label}`);
            const img = await pdf.embedJpg(await (await fetch(jpg)).arrayBuffer());
            pdf.addPage([W, H]).drawImage(img, { x: 0, y: 0, width: W, height: H });
            const name = safe(`${dayAr(r.issuedAt)} - Remito ${r.label}${r.oc ? ` - OC ${r.oc}` : ""}${r.status === "anulado" ? " - ANULADO" : ""}`) + ".pdf";
            files[`${root}/${safe(f.name)}/${name}`] = [await pdf.save(), { level: 0 }];
            index.push([f.name, name, r.label, dayAr(r.issuedAt), r.oc ?? "", r.recipient, r.status]);
          } catch {
            failed.push(r.label);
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
      else toast.success(`Listo: ${chosen.length} remitos en ${folders.length} carpetas`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo armar el ZIP");
    } finally {
      setBusy(null);
    }
  };

  if (!remitos.length) return <EmptyState icon={<FolderOpen />} title={`No hay remitos en ${monthName}`} description="Elegí otro mes arriba." />;
  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <p className="font-semibold">{monthName}: {chosen.length} remitos en {folders.length} carpetas</p>
          <label className="mt-1 flex items-center gap-2 text-sm text-fg-muted"><input type="checkbox" checked={voided} onChange={(e) => setVoided(e.target.checked)} className="size-4 accent-[var(--brand)]" /> Incluir anulados ({remitos.filter((r) => r.status === "anulado").length})</label>
        </div>
        <Button className="h-11" onClick={build} loading={!!busy} disabled={!chosen.length}>{!busy && <Download />} {busy ?? "Descargar ZIP del mes"}</Button>
      </Card>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {folders.map((f) => (
          <Card key={f.name} className="p-4">
            <p className="flex items-center gap-2 font-medium"><FolderOpen className="size-4 text-brand" /> {f.name}</p>
            <ul className="mt-2 space-y-1 text-sm">
              {f.items.map((r) => (
                <li key={r.id} className="flex items-baseline justify-between gap-2">
                  <Link href={`/remitos/${r.id}`} className="font-mono hover:underline">{r.label}</Link>
                  <span className="truncate text-xs text-fg-subtle">{formatDate(dayAr(r.issuedAt))}{r.oc ? ` · OC ${r.oc}` : ""}{r.status === "anulado" ? " · anulado" : ""}</span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
      {/* Hojas fuera de pantalla para pasarlas a PDF tal cual se imprimen */}
      <div aria-hidden data-month={month} style={{ position: "fixed", left: -10000, top: 0, pointerEvents: "none" }}>
        {chosen.map((r) => (
          <div key={r.id} ref={(el) => { sheets.current[r.id] = el; }} style={{ width: 816, background: "#fff" }}>
            <RemitoSheet data={r.sheet} qrSvg={r.qrSvg} qrCaption={r.qrCaption} barcodeSvg={r.barcodeSvg} />
          </div>
        ))}
      </div>
    </div>
  );
}

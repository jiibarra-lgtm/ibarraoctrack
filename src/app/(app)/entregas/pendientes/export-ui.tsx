"use client";
import * as React from "react";
import { toast } from "sonner";
import { Camera } from "lucide-react";
import { Button } from "@/components/ui/button";
import { downloadBlob, listReportPng, stamp, type ExportLine } from "@/lib/export-image";

export type PendingGroup = {
  name: string; address: string | null; urgency: "atrasada" | "hoy" | "semana" | "despues" | "sinfecha";
  due: string | null; daysLate: number; entregas: number; lines: ExportLine[]; ocs: string[];
};
const U = {
  atrasada: { label: "Atrasada", color: "#e5484d" },
  hoy: { label: "Vence hoy o mañana", color: "#f76b15" },
  semana: { label: "Vence esta semana", color: "#f5a524" },
  despues: { label: "Con tiempo", color: "#3e9b4f" },
  sinfecha: { label: "Sin fecha", color: "#8b8d98" },
} as const;
const fdate = (d: string | null) => (d ? d.split("-").reverse().join("/") : "");

/** Foto de todo lo que hay para llevar, agrupado por lugar y ordenado por urgencia. */
export function ExportPendingButton({ groups }: { groups: PendingGroup[] }) {
  const [busy, setBusy] = React.useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const st = stamp();
      const late = groups.filter((g) => g.urgency === "atrasada").length;
      const week = groups.filter((g) => g.urgency === "hoy" || g.urgency === "semana").length;
      const b = await listReportPng({
        title: "Entregas pendientes · para llevar",
        subtitle: `${groups.length} lugares · ${groups.reduce((a, g) => a + g.entregas, 0)} entregas · ${late} atrasados · ${week} vencen esta semana · al ${st.text}`,
        legend: Object.values(U).map((u) => ({ color: u.color, label: u.label })),
        stops: groups.map((g, i) => ({
          n: i + 1, color: U[g.urgency].color, name: g.name, address: g.address ?? "Sin dirección cargada",
          status: g.urgency === "atrasada" ? `Atrasada ${g.daysLate} día${g.daysLate === 1 ? "" : "s"} (vencía ${fdate(g.due)})` : g.due ? `${U[g.urgency].label} · ${fdate(g.due)}` : "Sin fecha límite",
          statusColor: U[g.urgency].color, lines: g.lines, ocs: g.ocs,
        })),
        footer: "Ibarra Insumos · fabricante y distribuidor · OC Track",
      });
      downloadBlob(b, `entregas-pendientes-${st.file}.png`);
      toast.success("Foto descargada");
    } catch (e) { toast.error((e as Error).message || "No se pudo armar la foto"); }
    setBusy(false);
  };
  return <Button variant="secondary" loading={busy} onClick={run} disabled={!groups.length}>{!busy && <Camera />} Exportar foto</Button>;
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireOrg } from "@/lib/session";
import { isUuid } from "@/lib/utils";
import { loadRemito } from "@/lib/remito-load";
import { PrintSheets } from "@/components/remito/print-sheets";
import { PrintBar } from "./print-bar";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return { title: "Remito" };
  const s = await requireOrg();
  const { data } = await s.supabase.from("remitos_overview").select("label, recipient_name").eq("id", id).maybeSingle();
  // El título es el nombre sugerido del PDF al guardar
  return { title: { absolute: data ? `Remito ${data.label} - ${data.recipient_name}` : "Remito" } };
}

/** Hoja lista para imprimir o "Guardar como PDF": sale original y duplicado (o una sola copia con ?copias=1). */
export default async function PrintRemito({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ copias?: string }> }) {
  const { id } = await params;
  const { copias } = await searchParams;
  if (!isUuid(id)) notFound();
  const s = await requireOrg();
  const data = await loadRemito(s.supabase, s.org.org_id, id);
  if (!data) notFound();
  const copies = copias === "1" ? 1 : 2;
  return (
    <>
      <PrintBar ids={[id]} label={`Remito ${data.row.label}`} back={`/remitos/${id}`} copies={copies} />
      <PrintSheets list={[data]} copies={copies} />
    </>
  );
}

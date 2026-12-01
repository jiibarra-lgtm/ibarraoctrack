import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireOrg } from "@/lib/session";
import { isUuid } from "@/lib/utils";
import { loadRemito } from "@/lib/remito-load";
import { PrintSheets } from "@/components/remito/print-sheets";
import { PrintBar } from "../remito/[id]/print-bar";

export const metadata: Metadata = { title: { absolute: "Remitos" } };

/** Varios remitos juntos en un solo PDF (los que tildaste en la lista o en la carpeta del lugar). */
export default async function PrintMany({ searchParams }: { searchParams: Promise<{ ids?: string; copias?: string; volver?: string }> }) {
  const sp = await searchParams;
  const ids = [...new Set((sp.ids ?? "").split(",").filter(isUuid))].slice(0, 60);
  if (!ids.length) notFound();
  const s = await requireOrg();
  const loaded = (await Promise.all(ids.map((id) => loadRemito(s.supabase, s.org.org_id, id)))).filter((x) => x !== null);
  if (!loaded.length) notFound();
  // del más viejo al más nuevo, como en el talonario
  loaded.sort((a, b) => (a.row.number ?? 0) - (b.row.number ?? 0));
  const copies = sp.copias === "1" ? 1 : 2;
  const back = sp.volver?.startsWith("/") ? sp.volver : "/remitos";
  return (
    <>
      <PrintBar ids={loaded.map((d) => d.row.id)} label={`${loaded.length} remito${loaded.length === 1 ? "" : "s"}`} back={back} copies={copies} />
      <PrintSheets list={loaded} copies={copies} />
    </>
  );
}

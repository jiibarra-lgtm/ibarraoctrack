import type { Metadata } from "next";
import { requireOrg } from "@/lib/session";
import { LabelPrinter } from "./printer";

export const metadata: Metadata = { title: { absolute: "Etiquetas Mercado Libre" } };

/** Hoja por venta (contenido arriba, etiqueta de ML, logo). ?auto=1 deja la PC esperando ventas e imprime sola. */
export default async function LabelsPage({ searchParams }: { searchParams: Promise<{ auto?: string; vista?: string }> }) {
  await requireOrg();
  const { auto, vista } = await searchParams;
  return <LabelPrinter auto={auto === "1" && vista !== "1"} preview={vista === "1"} />;
}

import type { Metadata } from "next";
import { requireOrg } from "@/lib/session";
import QRCode from "qrcode";
import { labelPrefs } from "@/lib/ml/prefs";
import { LabelPrinter } from "./printer";

export const metadata: Metadata = { title: { absolute: "Etiquetas Mercado Libre" } };

/** Hoja por venta (contenido arriba, etiqueta de ML, logo). ?auto=1 deja la PC esperando ventas e imprime sola. */
export default async function LabelsPage({ searchParams }: { searchParams: Promise<{ auto?: string; vista?: string }> }) {
  const s = await requireOrg();
  const { data: st } = await s.supabase.from("ml_settings").select("label_prefs").eq("org_id", s.org.org_id).maybeSingle();
  const p = labelPrefs(st?.label_prefs);
  const { auto, vista } = await searchParams;
  // QR de la tarjeta: lleva a "Mis compras" de Mercado Libre, donde el comprador califica (no saca la venta de ML)
  const qr = !p.card || !p.cardQr ? null : await QRCode.toDataURL("https://myaccount.mercadolibre.com.ar/my_purchases/list", { margin: 0, width: 300 }).catch(() => null);
  return <LabelPrinter auto={auto === "1" && vista !== "1"} preview={vista === "1"} qr={qr} design={{ content: p.content, card: p.card, rate: p.cardRate, msg: p.cardMsg, cardMode: p.cardMode, cardTitle: p.cardTitle, showSku: p.showSku, showBuyer: p.showBuyer,
    bigText: p.bigText, banner: p.banner, logo: p.logo, paper: p.paper, sortBy: p.sortBy, every: p.every, hoursFrom: p.hoursFrom, hoursTo: p.hoursTo }} />;
}

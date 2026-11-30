"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireOrg, canWrite } from "@/lib/session";
import { scriptableWidget } from "@/lib/ml/widget-script";
import { widgetPrefs, type WidgetPrefs } from "@/lib/ml/widget-prefs";

/** Crea una clave nueva para un dispositivo (las otras siguen andando) y devuelve el script listo para pegar en Scriptable. */
export async function createWidgetScript(name?: string): Promise<{ script?: string; error?: string }> {
  const s = await requireOrg();
  if (s.org.role !== "admin") return { error: "Sólo un administrador puede crear la clave del widget." };
  const { data, error } = await s.supabase.rpc("widget_token_create", { p_org: s.org.org_id, p_name: name?.trim() || null });
  if (error || !data) return { error: error?.message.includes("Máximo") ? error.message : "No se pudo crear la clave." };
  revalidatePath("/mercadolibre/widget");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "ibarraoctrack.vercel.app";
  return { script: scriptableWidget(`https://${host}/api/widget/ml`, data as string) };
}

/** Guarda el diseño del widget: el iPhone lo toma en la próxima actualización, sin volver a pegar el script. */
export async function saveWidgetPrefs(p: WidgetPrefs): Promise<{ ok: true } | { ok: false; error: string }> {
  const s = await requireOrg();
  if (!canWrite(s.org.role)) return { ok: false, error: "No tenés permiso para modificar" };
  const { error } = await s.supabase.from("ml_settings").upsert({ org_id: s.org.org_id, widget_prefs: widgetPrefs(p), updated_at: new Date().toISOString() });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/mercadolibre/widget");
  return { ok: true };
}

/** Quita un dispositivo: su widget deja de actualizarse. Los demás siguen igual. */
export async function revokeWidgetDevice(id: string): Promise<{ ok: boolean; error?: string }> {
  const s = await requireOrg();
  if (s.org.role !== "admin") return { ok: false, error: "Sólo un administrador puede quitar dispositivos." };
  const { error } = await s.supabase.rpc("widget_token_revoke", { p_org: s.org.org_id, p_id: id });
  if (error) return { ok: false, error: "No se pudo quitar." };
  revalidatePath("/mercadolibre/widget");
  return { ok: true };
}

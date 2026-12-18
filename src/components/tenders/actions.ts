"use server";
import { revalidatePath } from "next/cache";
import { requireOrg } from "@/lib/session";

/** Estado propio de una licitación: preparando / presentada / no_participo (null = sin hacer). */
export async function setTenderStatus(id: string, status: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
  const s = await requireOrg();
  const { error } = await s.supabase.rpc("bac_pub_set_status", { p_id: id, p_status: status || null });
  if (error) return { ok: false, error: error.message.includes("permis") ? "No tenés permiso" : error.message };
  revalidatePath("/licitaciones");
  revalidatePath("/licitaciones/comprar");
  return { ok: true };
}

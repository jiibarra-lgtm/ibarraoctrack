"use server";
import { revalidatePath } from "next/cache";
import { requireOrg } from "@/lib/session";
import { canBill } from "@/lib/billing";
import { syncMercadoPago } from "@/lib/mercadopago";

export async function syncMp(): Promise<{ ok: true; added: number; complete: boolean } | { ok: false; error: string }> {
  const s = await requireOrg();
  if (!canBill(s.org.role)) return { ok: false, error: "Sólo administración y finanzas" };
  try {
    const r = await syncMercadoPago(s.supabase, s.org.org_id);
    revalidatePath("/tesoreria/mercadopago");
    return { ok: true, ...r };
  } catch (e) {
    revalidatePath("/tesoreria/mercadopago");
    return { ok: false, error: (e as Error).message };
  }
}

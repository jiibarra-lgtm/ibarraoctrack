"use server";
import { anonDb } from "@/lib/qr-public";

/** El cliente acepta o rechaza desde el link (sin usuario). */
export async function decideQuote(token: string, decision: "aceptado" | "rechazado", name: string, note: string): Promise<{ ok: boolean; status?: string; error?: string }> {
  if (!/^[a-f0-9]{24,64}$/.test(token)) return { ok: false, error: "Link inválido" };
  const { data, error } = await anonDb().rpc("quote_public_decide", { p_token: token, p_decision: decision, p_name: name.slice(0, 120), p_note: note.slice(0, 1000) || null });
  if (error) return { ok: false, error: error.message };
  return data as { ok: boolean; status: string };
}

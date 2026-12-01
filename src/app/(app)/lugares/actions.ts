"use server";
import { revalidatePath } from "next/cache";
import { requireOrg, canWrite } from "@/lib/session";
import { friendlyDbError } from "@/lib/errors";
import { addressKey, loadFolders, tokens } from "@/lib/places-folder";

type R = { ok: true } | { ok: false; error: string };
const canEdit = (role: string) => canWrite(role as never) || role === "logistica";

/** Notas del lugar ("entrar por Uspallata", "pedir por farmacia"…). */
export async function savePlaceNote(slug: string, body: string): Promise<R> {
  const s = await requireOrg();
  if (!canEdit(s.org.role)) return { ok: false, error: "Tu rol no permite editar" };
  const { error } = await s.supabase.from("place_notes").upsert({ org_id: s.org.org_id, slug: slug.slice(0, 200), body: body.slice(0, 4000), updated_at: new Date().toISOString() });
  if (error) return { ok: false, error: friendlyDbError(error) };
  revalidatePath(`/lugares/${slug}`);
  return { ok: true };
}

/**
 * Busca las coordenadas de las direcciones que todavía no tienen (OpenStreetMap, de a pocas por vez
 * para respetar su límite de 1 por segundo). Lo encontrado queda guardado y no se vuelve a buscar.
 */
export async function geocodeAddresses(addresses: string[]): Promise<{ found: { key: string; lat: number; lng: number }[]; left: number }> {
  const s = await requireOrg();
  const keys = new Map<string, string>();
  for (const a of addresses) if (a?.trim()) keys.set(addressKey(a), a.trim());
  const { data: have } = await s.supabase.from("place_geo").select("address_key").eq("org_id", s.org.org_id).in("address_key", [...keys.keys()]);
  const known = new Set((have ?? []).map((h) => h.address_key));
  const todo = [...keys.entries()].filter(([k]) => !known.has(k));
  const found: { key: string; lat: number; lng: number }[] = [];
  const batch = todo.slice(0, 6);
  for (const [i, [key, addr]] of batch.entries()) {
    if (i) await new Promise((r) => setTimeout(r, 1100));
    const clean = addr.replace(/\b(caba|c\.a\.b\.a\.?|capital federal)\b/gi, "").replace(/\s+/g, " ").trim();
    let lat: number | null = null, lng: number | null = null;
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ar&q=${encodeURIComponent(`${clean}, Ciudad Autónoma de Buenos Aires, Argentina`)}`;
      const r = await fetch(url, { headers: { "User-Agent": "IbarraOCTrack/1.0 (ibarraoctrack.vercel.app)", "Accept-Language": "es" }, cache: "no-store" });
      const j = (await r.json()) as { lat: string; lon: string }[];
      if (j[0]) { lat = Number(j[0].lat); lng = Number(j[0].lon); }
    } catch { /* se reintenta otro día */ continue; }
    await s.supabase.from("place_geo").upsert({ org_id: s.org.org_id, address_key: key, lat, lng, found: lat !== null });
    if (lat !== null && lng !== null) found.push({ key, lat, lng });
  }
  return { found, left: todo.length - batch.length };
}

/** Crea (o devuelve) el link privado de un lugar para pasarle al hospital. */
export async function createPortal(slug: string): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  const s = await requireOrg();
  if (!canEdit(s.org.role)) return { ok: false, error: "Tu rol no permite compartir" };
  const { data: existing } = await s.supabase.from("place_portals").select("token").eq("org_id", s.org.org_id).eq("slug", slug).maybeSingle();
  if (existing) return { ok: true, token: existing.token };
  const f = (await loadFolders(s.supabase, s.org.org_id)).find((x) => x.slug === slug);
  if (!f) return { ok: false, error: "No encontré el lugar" };
  const { data, error } = await s.supabase.from("place_portals")
    .insert({ org_id: s.org.org_id, slug, name: f.name, customer_ids: f.customerIds, name_words: [...new Set(tokens(f.name))].slice(0, 6) })
    .select("token").single();
  if (error) return { ok: false, error: friendlyDbError(error) };
  revalidatePath(`/lugares/${slug}`);
  return { ok: true, token: data.token };
}

export async function revokePortal(slug: string): Promise<R> {
  const s = await requireOrg();
  if (!canEdit(s.org.role)) return { ok: false, error: "Tu rol no permite compartir" };
  const { error } = await s.supabase.from("place_portals").delete().eq("org_id", s.org.org_id).eq("slug", slug);
  if (error) return { ok: false, error: friendlyDbError(error) };
  revalidatePath(`/lugares/${slug}`);
  return { ok: true };
}

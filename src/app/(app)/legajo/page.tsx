import { notFound, redirect } from "next/navigation";
import { requireOrg } from "@/lib/session";

/** /legajo?oc=423-19407-OC26 → abre el PDF completo de esa OC. */
export default async function LegajoByNumber({ searchParams }: { searchParams: Promise<{ oc?: string }> }) {
  const { oc = "" } = await searchParams;
  const n = oc.trim().toUpperCase().replace(/[%*,()]/g, "");
  if (n.length < 3) notFound();
  const s = await requireOrg();
  const { data } = await s.supabase.from("purchase_orders").select("id").eq("org_id", s.org.org_id)
    .ilike("bac_number", `%${n}%`).order("issue_date", { ascending: false }).limit(1);
  if (!data?.[0]) notFound();
  redirect(`/ordenes/${data[0].id}/legajo`);
}

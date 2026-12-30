import type { Metadata } from "next";
import { requireOrg } from "@/lib/session";
import { PageHeader } from "@/components/ui/primitives";
import { computeAlerts } from "@/lib/alerts";
import { lineQty, type DeliveryLine } from "@/lib/delivery-items";
import { formatDate } from "@/lib/format";
import { loadToday } from "../dashboard/today";
import { TodayChecklist, type TodayStep } from "./today-ui";

export const metadata: Metadata = { title: "Hoy" };

const DAY = 864e5;
const todayAr = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const WEEK = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/** Modo hoy: todo lo que hay que hacer hoy, en orden, en una sola pantalla. */
export default async function HoyPage() {
  const s = await requireOrg();
  const org = s.org.org_id;
  const today = todayAr();
  const tomorrow = addDays(today, 1);
  const [{ data: board }, { data: toReceive }, { data: drafts }, { data: tenders }, alerts] = await Promise.all([
    s.supabase.from("delivery_board").select("id, place, address, items, note, oc_refs").eq("org_id", org).eq("status", "pendiente").limit(300),
    s.supabase.from("purchase_orders_overview").select("id, bac_number, customer_name, dependencia, issue_date, total_amount").eq("org_id", org)
      .ilike("bac_status", "autoriz%").is("perfected_date", null).not("status", "in", "(anulada,borrador,perfeccionada)").order("issue_date").limit(30),
    s.supabase.from("remito_drafts").select("id, title, scheduled_for").eq("org_id", org).lte("scheduled_for", today).order("scheduled_for").limit(20),
    s.supabase.from("bac_publications").select("id, process_number, unit_name, title, opening_date").eq("org_id", org).eq("source", "bac")
      .gte("opening_date", today).lte("opening_date", tomorrow).order("opening_date").limit(20),
    computeAlerts(s.supabase, org),
  ]);
  const todayData = await loadToday(s.supabase, org, alerts, today.slice(0, 7));

  // Vencimiento de cada entrega: la OC abierta que vence antes
  const refs = [...new Set((board ?? []).flatMap((b) => (b.oc_refs as string[] | null) ?? []))];
  const due = new Map<string, string>();
  if (refs.length) {
    const { data: pos } = await s.supabase.from("purchase_orders").select("id, bac_number").eq("org_id", org).in("bac_number", refs);
    const ids = (pos ?? []).map((p) => p.id as string);
    const { data: sums } = ids.length ? await s.supabase.from("po_delivery_summary").select("purchase_order_id, due_date, delivered_pct").in("purchase_order_id", ids) : { data: [] };
    const num = new Map((pos ?? []).map((p) => [p.id as string, p.bac_number as string]));
    for (const x of sums ?? []) {
      if (!x.due_date || Number(x.delivered_pct ?? 0) >= 100) continue;
      const n = num.get(x.purchase_order_id as string);
      if (n && (!due.has(n) || x.due_date < due.get(n)!)) due.set(n, x.due_date as string);
    }
  }
  const steps: TodayStep[] = [];

  // 1) Entregas atrasadas, que vencen hoy o mañana
  const urgent = (board ?? []).map((b) => {
    const d = ((b.oc_refs as string[] | null) ?? []).map((r) => due.get(r)).filter(Boolean).sort()[0] ?? null;
    return { b, d };
  }).filter((x) => x.d && x.d <= tomorrow).sort((a, b) => a.d!.localeCompare(b.d!));
  for (const { b, d } of urgent) {
    const late = days(d!, today);
    const lines = ((b.items as DeliveryLine[] | null) ?? []).slice(0, 4).map((l) => `${lineQty(l)} ${l.product}`.trim()).join(" · ");
    steps.push({
      id: `del-${b.id}`, group: "Llevar", tone: late > 0 ? "danger" : "warn",
      title: `Llevar a ${b.place}`, badge: late > 0 ? `Atrasada ${late} día${late === 1 ? "" : "s"}` : d === today ? "Vence hoy" : "Vence mañana",
      detail: [lines || b.note, b.address].filter(Boolean).join(" — "), href: `/remitos?entrega=${b.id}${(b.oc_refs as string[] | null)?.[0] ? `&oc=${encodeURIComponent((b.oc_refs as string[])[0])}` : ""}`, cta: "Hacer remito",
    });
  }
  const rest = (board ?? []).length - urgent.length;
  if (rest > 0) steps.push({ id: "del-rest", group: "Llevar", tone: "neutral", title: `${rest} entrega${rest === 1 ? "" : "s"} más en la lista para llevar`, detail: "Ninguna vence hoy ni mañana: armá el viaje por zona", href: "/entregas/pendientes", cta: "Ver lista" });

  // 2) OC para recepcionar en el BAC (si no, el plazo no arranca y no la podés entregar)
  for (const p of toReceive ?? []) steps.push({
    id: `rec-${p.id}`, group: "BAC", tone: "warn", title: `Recepcionar OC ${p.bac_number}`, badge: p.issue_date ? `desde el ${formatDate(p.issue_date as string)}` : undefined,
    detail: `${String(p.dependencia || p.customer_name || "").replace(/^\d+\s*-\s*/, "")} · Entrá al BAC → Mis documentos contractuales`, href: `/ordenes/${p.id}`, cta: "Ver OC",
  });

  // 3) Remitos programados
  for (const r of drafts ?? []) steps.push({ id: `draft-${r.id}`, group: "Remitos", tone: r.scheduled_for! < today ? "danger" : "warn", title: `Emitir e imprimir: ${r.title}`, badge: r.scheduled_for! < today ? `programado ${formatDate(r.scheduled_for as string)}` : "programado hoy", href: `/remitos?borrador=${r.id}`, cta: "Abrir" });

  // 4) Licitaciones que abren hoy o mañana
  for (const t of tenders ?? []) steps.push({
    id: `lic-${t.id}`, group: "Licitaciones", tone: t.opening_date === today ? "danger" : "warn", title: `${t.opening_date === today ? "Abre hoy" : "Abre mañana"}: ${t.process_number}`,
    detail: [t.unit_name, t.title].filter(Boolean).join(" · "), href: `/licitaciones?q=${encodeURIComponent(t.process_number as string)}`, cta: "Ver",
  });

  // 5) Lo urgente y lo de la semana del resto del sistema (cobros, mails, impuestos, gastos)
  for (const t of todayData.tasks.filter((x) => x.level !== "cuando" && !["del-late", "del-soon", "board"].includes(x.id))) steps.push({
    id: `t-${t.id}`, group: t.level === "urgente" ? "Urgente" : "Esta semana", tone: t.level === "urgente" ? "danger" : "neutral", title: t.title, detail: t.detail, href: t.href, cta: t.cta, amount: t.amount,
  });

  const d = new Date(`${today}T12:00:00Z`);
  return (
    <>
      <PageHeader title={`Hoy, ${WEEK[d.getUTCDay()]} ${formatDate(today)}`} description="Lo que hay que hacer hoy, en orden. Tildá lo que vas terminando: queda guardado en este dispositivo hasta mañana." />
      <TodayChecklist day={today} steps={steps} />
    </>
  );
}

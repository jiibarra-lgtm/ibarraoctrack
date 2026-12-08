import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mlToken } from "@/lib/ml-api";
import { sessionRpc } from "@/lib/ml-rpc";

/**
 * Mercado Pago con el token de la cuenta de Mercado Libre conectada (es la misma cuenta).
 * Si se carga MP_ACCESS_TOKEN en Vercel (credencial de producción de MP), se usa esa.
 */
const MP = "https://api.mercadopago.com";
const ML = "https://api.mercadolibre.com";

type Fee = { type?: string; amount?: number; fee_payer?: string };
type Pay = {
  id: number; date_created: string; date_approved?: string | null; money_release_date?: string | null; status: string; status_detail?: string;
  operation_type?: string; payment_type_id?: string; payment_method_id?: string; description?: string | null; external_reference?: string | null;
  currency_id?: string; transaction_amount?: number; transaction_amount_refunded?: number; taxes_amount?: number;
  fee_details?: Fee[]; transaction_details?: { net_received_amount?: number; total_paid_amount?: number };
  order?: { id?: number | string; type?: string } | null; collector_id?: number;
  payer?: { id?: number | string; email?: string; first_name?: string | null; last_name?: string | null; identification?: { number?: string } } | null;
  charges_details?: { name?: string; type?: string; amounts?: { original?: number; refunded?: number }; accounts?: { from?: string; to?: string } }[];
};

async function token(sb: SupabaseClient, org: string) {
  const t = await mlToken(sessionRpc(sb, org));
  if (process.env.MP_ACCESS_TOKEN) return { token: process.env.MP_ACCESS_TOKEN, userId: t?.userId ?? 0 };
  if (!t) throw new Error("Conectá Mercado Libre (Configuración): Mercado Pago usa la misma cuenta");
  return { token: t.token, userId: t.userId };
}

async function get<T>(url: string, tk: string): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const r = await fetch(url, { cache: "no-store", headers: { authorization: `Bearer ${tk}`, accept: "application/json" } });
  const j = await r.json().catch(() => null);
  return { ok: r.ok, status: r.status, data: j as T, error: r.ok ? undefined : String(j?.message ?? j?.error ?? `Error ${r.status}`) };
}

const n2 = (x: unknown) => Math.round((Number(x) || 0) * 100) / 100;

function toRow(p: Pay, me: number) {
  const direction = p.collector_id && me && p.collector_id !== me ? "out" : "in";
  const gross = n2(p.transaction_amount);
  // Cargos que paga el vendedor (nosotros): MP los informa uno por uno con su tipo ("fee" = comisión/envío, "tax" = retención/impuesto)
  const mine = (p.charges_details ?? []).filter((c) => !c.accounts?.from || c.accounts.from === "collector");
  const taxCharges = mine.filter((c) => c.type === "tax");
  const otherCharges = mine.filter((c) => c.type !== "tax");
  const amt = (c: { amounts?: { original?: number; refunded?: number } }) => (Number(c.amounts?.original) || 0) - (Number(c.amounts?.refunded) || 0);
  const taxesFromCharges = n2(taxCharges.reduce((a, c) => a + amt(c), 0));
  const feesFromCharges = n2(otherCharges.reduce((a, c) => a + amt(c), 0));
  const feeDetails = (p.fee_details ?? []).filter((f) => f.fee_payer !== "payer").reduce((a, f) => a + (Number(f.amount) || 0), 0);
  // Con el detalle de cargos de MP (comisiones, envío, impuestos) el neto se calcula de ahí: el net_received de MP a veces incluye otras cosas
  const byCharges = mine.length > 0;
  const taxes = direction === "in" ? (byCharges ? taxesFromCharges : n2(p.taxes_amount)) : n2(p.taxes_amount);
  const fee = direction === "in" ? (byCharges ? feesFromCharges : n2(feeDetails)) : 0;
  const net = byCharges ? n2(gross - fee - taxes)
    : p.transaction_details?.net_received_amount != null ? n2(p.transaction_details.net_received_amount) : n2(gross - fee - taxes);
  const payerName = [p.payer?.first_name, p.payer?.last_name].filter(Boolean).join(" ").trim();
  return {
    mp_id: p.id, direction, date_created: p.date_created, date_approved: p.date_approved ?? null, release_date: p.money_release_date ?? null,
    status: p.status, status_detail: p.status_detail ?? null, operation_type: p.operation_type ?? null, payment_type: p.payment_type_id ?? null,
    method: p.payment_method_id ?? null, description: p.description ?? null, counterpart: payerName || p.payer?.email || null,
    external_reference: p.external_reference ?? null, ml_order_id: p.order?.type === "mercadolibre" && p.order.id ? Number(p.order.id) : null,
    currency: p.currency_id ?? "ARS", gross, fee, taxes, net: direction === "in" ? net : gross,
    refunded: n2(p.transaction_amount_refunded),
    raw: { fee_details: p.fee_details ?? [], charges: mine.map((c) => ({ name: c.name, type: c.type, amount: c.amounts?.original, refunded: c.amounts?.refunded ?? 0 })) },
  };
}

/** Trae cobros (y pagos hechos, si MP los muestra) desde la última sincronización. */
export async function syncMercadoPago(sb: SupabaseClient, org: string) {
  const started = Date.now();
  const { data: until } = await sb.rpc("mp_synced_until", { p_org: org });
  const st = { synced_until: typeof until === "string" ? until : null };
  const { token: tk, userId } = await token(sb, org);
  const from = st?.synced_until ? new Date(Date.parse(st.synced_until) - 3 * 864e5) : new Date("2026-01-01T03:00:00Z");
  const to = new Date();
  let added = 0, error: string | null = null, complete = true, last: string | null = null;

  const pull = async (extra: string, optional: boolean) => {
    for (let offset = 0; offset < 10_000; offset += 100) {
      if (Date.now() - started > 40_000) { complete = false; return; }
      const q = new URLSearchParams({ sort: "date_created", criteria: "asc", range: "date_created", begin_date: from.toISOString(), end_date: to.toISOString(), limit: "100", offset: String(offset) });
      const r = await get<{ results?: Pay[]; paging?: { total?: number } }>(`${MP}/v1/payments/search?${q}${extra}`, tk);
      if (!r.ok) {
        if (!optional) throw new Error(r.status === 401 || r.status === 403
          ? "Mercado Pago no dio permiso con la conexión de Mercado Libre. Cargá la credencial de producción de MP (Access Token) en Vercel como MP_ACCESS_TOKEN."
          : `Mercado Pago: ${r.error}`);
        return;
      }
      const rows = (r.data?.results ?? []).map((p) => toRow(p, userId));
      if (rows.length) {
        const { data, error: e } = await sb.rpc("mp_ingest", { p_org: org, p_rows: rows, p_status: null });
        if (e) throw new Error(e.message);
        added += Number(data ?? 0);
        if (!optional) last = rows[rows.length - 1].date_created;
      }
      if (rows.length < 100 || offset + 100 >= Number(r.data?.paging?.total ?? 0)) return;
    }
  };

  try {
    await pull("", false);
    if (userId) await pull(`&payer.id=${userId}`, true);
  } catch (e) {
    error = (e as Error).message;
  }

  // Saldo de la cuenta
  let bal: { total_amount?: number; available_balance?: number; unavailable_balance?: number } | null = null;
  if (userId) {
    const b = await get<{ total_amount?: number; available_balance?: number; unavailable_balance?: number }>(`${ML}/users/${userId}/mercadopago_account/balance`, tk);
    if (b.ok) bal = b.data;
  }
  await sb.rpc("mp_ingest", {
    p_org: org, p_rows: [],
    p_status: { balance: bal?.total_amount ?? null, available: bal?.available_balance ?? null, unavailable: bal?.unavailable_balance ?? null, synced_until: !error && complete ? to.toISOString() : last, error: error ?? (complete ? null : "Faltan movimientos: tocá Actualizar de nuevo para seguir trayendo") },
  });
  if (error) throw new Error(error);
  return { added, complete };
}

import { NextResponse, type NextRequest } from "next/server";
import { bgClient, bgOrgs } from "@/lib/bg-client";
import { constatarPending, refreshSupplierPadron, syncComunicaciones, syncEmitted } from "@/lib/tax-sync";
import { syncMercadoPago } from "@/lib/mercadopago";

/**
 * Tareas automáticas de ARCA y Mercado Pago. Lo llama la base (pg_cron) cada 2 horas de 7 a 23; la clave se valida en la base.
 * Trae directo de ARCA: facturas emitidas por web service, constatación de comprobantes nuevos y Domicilio Fiscal Electrónico.
 * Después reconcilia (vínculos con OC, depósitos del GCBA) y regenera la contabilidad del mes y del anterior.
 */
export const maxDuration = 120;
export const dynamic = "force-dynamic";

const nowAr = () => new Date(Date.now() - 3 * 3600e3);

export async function POST(req: NextRequest) {
  const key = req.headers.get("x-cron-key") ?? "";
  if (key.length < 32 || key.length > 200) return NextResponse.json({ error: "Sin clave" }, { status: 401 });
  const orgs = await bgOrgs(key);
  if (!orgs) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const sb = bgClient(key);
  const report: Record<string, unknown> = {};
  for (const org of orgs) {
    const log = (task: string, ok: boolean, detail: string) => sb.rpc("bg_log", { p_org: org, task, ok, detail });
    const run = async <T,>(task: string, fn: () => Promise<T>, describe: (r: T) => string) => {
      try { const r = await fn(); await log(task, true, describe(r)); return r; }
      catch (e) { await log(task, false, (e as Error).message); return null; }
    };
    // Para no cargar la base: lo pesado (contabilidad, conciliación, vínculos) solo una vez por día (corrida de las 23)
    // o cuando entraron comprobantes nuevos; el Domicilio Fiscal trae el año completo solo la primera vez.
    const hour = nowAr().getUTCHours();
    const daily = hour >= 22 || hour < 2;
    const firstDfe = (await sb.rpc("bg_dfe_empty", { p_org: org })).data === true;
    const [emit, cdc, dfe, mp] = await Promise.all([
      run("emitidos_wsfe", () => syncEmitted(sb, org, 80), (r) => `${r.added} comprobantes nuevos`),
      run("constatacion", () => constatarPending(sb, org, 120), (r) => `${r.checked} constatados, ${r.rejected} rechazados`),
      run("domicilio_fiscal", () => syncComunicaciones(sb, org, firstDfe), (r) => `${r.total} comunicaciones`),
      run("mercado_pago", () => syncMercadoPago(sb, org), (r) => `${r.added} movimientos${r.complete ? "" : " (sigue en la próxima)"}`),
    ]);
    const changed = (emit?.added ?? 0) > 0;
    if (!daily && !changed) { report[org] = { emit, cdc, dfe, mp }; continue; }
    const call = async (fn: string) => { const { data, error } = await sb.rpc(fn, { p_org: org }); if (error) throw new Error(error.message); return data; };
    await run("vinculos_oc", () => call("arca_autolink"), (r) => `${r ?? 0} vínculos`);
    await run("padron_proveedores", () => refreshSupplierPadron(sb, org, 25), (r) => `${r.checked} proveedores revisados en el padrón${r.error ? ` (${r.error.slice(0, 120)})` : ""}`);
    await run("sentido_transferencias", () => call("bank_direction_from_history"), (r) => `${r ?? 0} transferencias clasificadas como salida por historial`);
    await run("conciliacion_gcba", () => call("bank_match_gcba"), (r) => `${r ?? 0} coincidencias`);
    // Contabilidad del mes y del anterior, siempre desde los comprobantes de ARCA ya actualizados
    const t = nowAr();
    const from = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
    const to = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    await run("contabilidad", async () => {
      const { data, error } = await sb.rpc("acc_generate", { p_org: org, p_from: from, p_to: to });
      if (error) throw new Error(error.message);
      return data;
    }, (r) => `${r ?? 0} asientos ${from} a ${to}`);
    report[org] = { emit, cdc, dfe, mp };
  }
  return NextResponse.json({ ok: true, report });
}

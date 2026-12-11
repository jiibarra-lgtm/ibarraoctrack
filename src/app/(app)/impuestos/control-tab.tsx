import type { SupabaseClient } from "@supabase/supabase-js";
import { AlertTriangle, CalendarClock, FileWarning, Landmark, Receipt } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState } from "@/components/ui/primitives";
import { Stat } from "@/components/ui/stat";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const N = (x: unknown) => Number(x ?? 0) || 0;
const money = (s: string | undefined) => Number(String(s ?? "").replace(/[$\s.]/g, "").replace(",", ".")) || 0;
const per = (p: string) => (p.length >= 6 ? `${p.slice(4, 6) === "00" ? "" : `${p.slice(4, 6)}/`}${p.slice(0, 4)}` : p);
const TYPE: Record<number, string> = { 1: "Factura A", 2: "Nota déb. A", 3: "Nota créd. A", 81: "Tique-factura A", 51: "Factura M", 201: "FCE A" };
const nro = (pv: number, n: number) => `${String(pv).padStart(5, "0")}-${String(n).padStart(8, "0")}`;

type Portal = { source: string; rows: Record<string, string>[]; fetched_at: string };
type Ctrl = { periodo: string; saldo_declarado: string; saldo_comprobantes: string | null; a_pagar_declarado: string; pagado: string | null; facturas_no_computadas: number; iva_no_computado: string };
type NoComp = { arca_voucher_id: string; issue_date: string; voucher_type: number; point_of_sale: number; number: number; cuit: string; name: string; iva: string; total: string };

/** Lo que ARCA dice de vos (Cuentas Tributarias y Portal IVA), leído con tu sesión, contra lo que tiene el sistema. */
export async function ControlArcaTab({ sb, org }: { sb: SupabaseClient; org: string }) {
  const [{ data: pData }, { data: cData }, { data: nData }, { data: mData }, { data: tData }] = await Promise.all([
    sb.from("arca_portal").select("source, rows, fetched_at").eq("org_id", org).in("source", ["ctacte_deudas", "ctacte_venc", "ctacte_ddjj_pend", "ctacte_pagos", "sircreb_padron", "sifere_ddjj", "facilidades", "fiscalizaciones", "mensajes_cumplimiento"]),
    sb.from("arca_iva_control").select("*").eq("org_id", org).order("periodo", { ascending: false }),
    sb.from("arca_iva_no_computado").select("*").eq("org_id", org).order("iva", { ascending: false }).limit(500),
    sb.from("arca_percepciones_mensual").select("*").eq("org_id", org).gte("periodo", "202601").order("periodo", { ascending: false }),
    sb.from("arca_factura_tributos").select("arca_voucher_id, issue_date, voucher_type, point_of_sale, number, cuit, name, otros_tributos, perc_iva, perc_ganancias, sin_identificar, libro_iibb, libro_internos, libro_perc_iva, libro_otros")
      .eq("org_id", org).gte("issue_date", "2026-01-01").order("issue_date", { ascending: false }).limit(400),
  ]);
  const percMes = (mData ?? []) as { periodo: string; perc_iva_facturas: string; perc_iva_bancos: string; perc_ganancias: string; otros_sin_identificar: string; facturas_sin_identificar: number; perc_iva_declaradas: string | null }[];
  const factTrib = (tData ?? []) as { arca_voucher_id: string; issue_date: string; voucher_type: number; point_of_sale: number; number: number; cuit: string; name: string; otros_tributos: string; perc_iva: string; perc_ganancias: string; sin_identificar: string; libro_iibb: string | null; libro_internos: string | null; libro_perc_iva: string | null; libro_otros: string | null }[];
  const percIvaTot = percMes.reduce((a, m) => a + N(m.perc_iva_facturas) + N(m.perc_iva_bancos), 0);
  const percIvaDecl = percMes.reduce((a, m) => a + N(m.perc_iva_declaradas), 0);
  const p = new Map(((pData ?? []) as Portal[]).map((x) => [x.source, x]));
  const ctrl = (cData ?? []) as Ctrl[];
  const noComp = (nData ?? []) as NoComp[];
  const deudas = p.get("ctacte_deudas")?.rows ?? [];
  const venc = p.get("ctacte_venc")?.rows ?? [];
  const ddjj = p.get("ctacte_ddjj_pend")?.rows ?? [];
  const pagos = p.get("ctacte_pagos")?.rows ?? [];
  const sircreb = p.get("sircreb_padron")?.rows ?? [];
  const sifere = p.get("sifere_ddjj")?.rows ?? [];
  const planes = p.get("facilidades")?.rows ?? [];
  const fisc = p.get("fiscalizaciones")?.rows ?? [];
  const msgs = p.get("mensajes_cumplimiento")?.rows ?? [];
  const alic = (r: Record<string, string>) => Number((r["Alícuota"] ?? "").replace(",", ".")) || 0;
  const sircrebHoy = sircreb[0];
  const sifereRect = sifere.filter((r) => / - [1-9]$/.test(r.anticipo ?? ""));
  const sifereMonto = (pred: (r: Record<string, string>) => boolean) => sifere.filter(pred).reduce((a, r) => a + money(r.monto), 0);
  const planesVig = planes.filter((r) => !/Cancelado|Refinanciado|Caduc/i.test(r.situacion ?? ""));
  const deuda = deudas.reduce((a, r) => a + money(r["Saldo"]), 0);
  const vencido = deudas.filter((r) => { const [d, m, y] = (r["Vencimiento"] ?? "").split("/"); return y && `${y}-${m}-${d}` < new Date().toISOString().slice(0, 10); });
  const ivaPerdido = noComp.reduce((a, r) => a + N(r.iva), 0);
  const fetched = p.get("ctacte_deudas")?.fetched_at;
  const bySupplier = [...noComp.reduce((m, r) => { const k = r.name; const e = m.get(k) ?? { n: 0, iva: 0 }; e.n++; e.iva += N(r.iva); m.set(k, e); return m; }, new Map<string, { n: number; iva: number }>())].sort((a, b) => b[1].iva - a[1].iva);

  if (!p.size && !ctrl.length) return <EmptyState title="Todavía no se leyó ARCA" description="Estos datos se traen de tu cuenta de ARCA (Cuentas Tributarias y Portal IVA) con tu sesión iniciada." />;

  return (
    <div className="mt-5 space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={Landmark} label="Deuda en ARCA" value={formatMoney(deuda)} tone={vencido.length ? "danger" : undefined} sub={vencido.length ? `${vencido.length} vencida(s)` : "nada vencido"} />
        <Stat icon={CalendarClock} label="Próximo vencimiento" value={venc[0]?.["Fecha Vencimiento"] ?? "—"} sub={venc[0] ? `${venc[0]["Impuesto"]?.replace(/^\d+ - /, "")} · ${venc[0]["Detalle"]}` : ""} />
        <Stat icon={FileWarning} label="DDJJ sin presentar" value={String(ddjj.length)} tone={ddjj.length ? "warn" : undefined} sub={ddjj.length ? `${per(ddjj[0]["Período"] ?? "")} a ${per(ddjj[ddjj.length - 1]["Período"] ?? "")}` : ""} />
        <Stat icon={AlertTriangle} label="IVA crédito no tomado" value={formatMoney(ivaPerdido)} tone={ivaPerdido > 1 ? "danger" : "accent"} sub={`${noComp.length} facturas de compra que están en ARCA y no en tu Libro IVA`} />
      </div>
      {fetched && <p className="text-xs text-fg-subtle">Datos leídos de ARCA el {formatDate(fetched)}. Se actualizan cuando estás logueado en ARCA y se vuelven a leer.</p>}

      {noComp.length > 0 && (
        <Card>
          <CardHeader title="Facturas de compra que el contador no cargó en el Libro IVA"
            description="Están en ARCA (Mis Comprobantes) a tu nombre, con IVA, pero no aparecen en ningún Libro IVA presentado. Ese IVA no se descontó: pasáselas al contador para que las compute (si son gastos de la actividad)." />
          <div className="grid gap-2 px-4 pb-3 sm:grid-cols-2 lg:grid-cols-3">
            {bySupplier.slice(0, 9).map(([name, x]) => (
              <div key={name} className="flex items-center justify-between rounded-lg bg-field px-3 py-2 text-sm"><span className="truncate pr-2">{name}</span><span className="shrink-0 font-semibold">{formatMoney(x.iva)} <span className="text-xs font-normal text-fg-muted">({x.n})</span></span></div>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-fg-muted"><tr><th className="px-4 py-2">Fecha</th><th className="px-2 py-2">Proveedor</th><th className="px-2 py-2">Comprobante</th><th className="px-2 py-2 text-right">Total</th><th className="px-4 py-2 text-right">IVA</th></tr></thead>
              <tbody className="divide-y divide-card-border">
                {noComp.sort((a, b) => b.issue_date.localeCompare(a.issue_date)).map((r) => (
                  <tr key={r.arca_voucher_id}><td className="px-4 py-2">{formatDate(r.issue_date)}</td><td className="px-2 py-2">{r.name}<div className="text-xs text-fg-subtle">{r.cuit}</div></td>
                    <td className="px-2 py-2">{TYPE[r.voucher_type] ?? `Tipo ${r.voucher_type}`} {nro(r.point_of_sale, r.number)}</td><td className="px-2 py-2 text-right">{formatMoney(N(r.total))}</td><td className="px-4 py-2 text-right font-medium">{formatMoney(N(r.iva))}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {percMes.length > 0 && (
        <Card>
          <CardHeader title="Percepciones que te hicieron"
            description={`IVA y Ganancias según ARCA (Mis Retenciones), en facturas y en bancos o tarjetas. En el año: ${formatMoney(percIvaTot)} de percepciones de IVA y ${formatMoney(percIvaDecl)} descontadas en las DDJJ. Lo "sin identificar" son otros tributos de las facturas que ARCA no detalla; en el detalle por factura se ve cómo los cargó el contador en el Libro IVA (IIBB, impuestos internos, otros). En casi todos los meses el contador descontó en la DDJJ de IVA sólo las percepciones grandes (régimen 602); las chicas (régimen 493) y las de bancos quedaron sin usar.`} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-fg-muted"><tr><th className="px-4 py-2">Período</th><th className="px-2 py-2 text-right">IVA en facturas</th><th className="px-2 py-2 text-right">IVA bancos/tarjeta</th><th className="px-2 py-2 text-right">Descontado en DDJJ</th><th className="px-2 py-2 text-right">Ganancias</th><th className="px-4 py-2 text-right">Otros sin identificar</th></tr></thead>
              <tbody className="divide-y divide-card-border">
                {percMes.map((m) => {
                  const tot = N(m.perc_iva_facturas) + N(m.perc_iva_bancos);
                  const falta = m.perc_iva_declaradas != null && tot - N(m.perc_iva_declaradas) > 1000;
                  return (
                    <tr key={m.periodo}><td className="px-4 py-2">{per(m.periodo)}</td><td className="px-2 py-2 text-right">{formatMoney(N(m.perc_iva_facturas))}</td><td className="px-2 py-2 text-right">{formatMoney(N(m.perc_iva_bancos))}</td>
                      <td className={cn("px-2 py-2 text-right", falta && "font-semibold text-danger")}>{m.perc_iva_declaradas == null ? "—" : formatMoney(N(m.perc_iva_declaradas))}{falta && <div className="text-xs font-normal">faltan {formatMoney(tot - N(m.perc_iva_declaradas))}</div>}</td>
                      <td className="px-2 py-2 text-right">{formatMoney(N(m.perc_ganancias))}</td><td className="px-4 py-2 text-right">{formatMoney(N(m.otros_sin_identificar))}{m.facturas_sin_identificar > 0 && <div className="text-xs text-fg-muted">{m.facturas_sin_identificar} facturas</div>}</td></tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <details className="border-t border-border px-4 py-3 text-sm">
            <summary className="cursor-pointer font-medium">Ver factura por factura ({factTrib.length})</summary>
            <div className="mt-2 max-h-96 overflow-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-fg-muted"><tr><th className="py-1">Fecha</th><th className="px-2 py-1">Proveedor</th><th className="px-2 py-1">Comprobante</th><th className="px-2 py-1 text-right">Otros tributos</th><th className="px-2 py-1 text-right">Perc. IVA</th><th className="px-2 py-1 text-right">Perc. Ganancias</th><th className="px-2 py-1 text-right">IIBB (libro)</th><th className="px-2 py-1 text-right">Internos (libro)</th><th className="py-1 text-right">Otros (libro)</th></tr></thead>
                <tbody className="divide-y divide-card-border">
                  {factTrib.map((r) => (
                    <tr key={r.arca_voucher_id}><td className="py-1">{formatDate(r.issue_date)}</td><td className="px-2 py-1">{r.name}</td><td className="px-2 py-1">{TYPE[r.voucher_type] ?? `Tipo ${r.voucher_type}`} {nro(r.point_of_sale, r.number)}</td>
                      <td className="px-2 py-1 text-right">{formatMoney(N(r.otros_tributos))}</td><td className="px-2 py-1 text-right">{N(r.perc_iva) ? formatMoney(N(r.perc_iva)) : "—"}</td><td className="px-2 py-1 text-right">{N(r.perc_ganancias) ? formatMoney(N(r.perc_ganancias)) : "—"}</td>
                      <td className="px-2 py-1 text-right">{N(r.libro_iibb) ? formatMoney(N(r.libro_iibb)) : "—"}</td><td className="px-2 py-1 text-right">{N(r.libro_internos) ? formatMoney(N(r.libro_internos)) : "—"}</td>
                      <td className="py-1 text-right">{r.libro_iibb == null && r.libro_otros == null ? <span className="text-xs text-warn">no está en el libro</span> : N(r.libro_otros) ? formatMoney(N(r.libro_otros)) : "—"}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </Card>
      )}

      {ctrl.length > 0 && (
        <Card>
          <CardHeader title="IVA: lo declarado vs tus comprobantes de ARCA" description="Saldo de la DDJJ presentada (Portal IVA) contra el saldo que surge de los comprobantes de ARCA, y lo que efectivamente se pagó (Cuentas Tributarias)." />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-fg-muted"><tr><th className="px-4 py-2">Período</th><th className="px-2 py-2 text-right">Saldo declarado</th><th className="px-2 py-2 text-right">Según comprobantes</th><th className="px-2 py-2 text-right">Diferencia</th><th className="px-2 py-2 text-right">A pagar (DDJJ)</th><th className="px-4 py-2 text-right">Pagado</th></tr></thead>
              <tbody className="divide-y divide-card-border">
                {ctrl.map((c) => {
                  const dif = c.saldo_comprobantes == null ? null : N(c.saldo_declarado) - N(c.saldo_comprobantes);
                  const pagoOk = c.pagado != null && Math.abs(N(c.pagado) - N(c.a_pagar_declarado)) < 1;
                  return (
                    <tr key={c.periodo}><td className="px-4 py-2">{per(c.periodo)}</td><td className="px-2 py-2 text-right">{formatMoney(N(c.saldo_declarado))}</td>
                      <td className="px-2 py-2 text-right">{c.saldo_comprobantes == null ? "—" : formatMoney(N(c.saldo_comprobantes))}</td>
                      <td className={cn("px-2 py-2 text-right", dif != null && Math.abs(dif) > 1 && "font-semibold text-danger")}>{dif == null ? "—" : formatMoney(dif)}{c.facturas_no_computadas > 0 && <div className="text-xs font-normal text-fg-muted">{c.facturas_no_computadas} facturas sin cargar</div>}</td>
                      <td className="px-2 py-2 text-right">{formatMoney(N(c.a_pagar_declarado))}</td>
                      <td className="px-4 py-2 text-right">{c.pagado == null ? <Badge tone="warn">sin pago</Badge> : <span className={pagoOk ? "" : "text-danger"}>{formatMoney(N(c.pagado))}</span>}</td></tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="SIRCREB: lo que te retiene el banco por IIBB" description="Alícuota que la Comisión Arbitral le informa a los bancos cada mes (SIFERE Web). Sube cuando hay DDJJ de IIBB sin presentar o con diferencias." />
          {sircreb.length === 0 ? <EmptyState title="Sin datos" /> : (
            <div className="divide-y divide-card-border text-sm">
              {sircreb.map((r, i) => <div key={i} className="flex justify-between px-4 py-2"><span>{r["Mes/Año"]}</span><span className={cn("font-medium", alic(r) >= 1 && "text-danger")}>{r["Alícuota"] ? `${r["Alícuota"]}%` : (r["Filtrado"] ?? "no incluido")}</span></div>)}
            </div>
          )}
          {sircrebHoy && alic(sircrebHoy) >= 1 && <p className="px-4 pb-3 text-xs text-danger">Este mes te retienen {sircrebHoy["Alícuota"]}% de cada depósito. Pedile al contador que revise el riesgo fiscal en Convenio Multilateral para que baje.</p>}
        </Card>
        <Card>
          <CardHeader title="Ingresos Brutos (SIFERE)" description={sifereRect.length ? `${new Set(sifereRect.map((r) => r.anticipo?.slice(0, 7))).size} anticipos rectificados; pagado en las rectificativas: ${formatMoney(sifereMonto((r) => { const [d, m, y] = (r.fecha ?? "").split("/"); return `${y}-${m}-${d}` >= "2026-11-20"; }))}` : undefined} />
          {sifere.length === 0 ? <EmptyState title="Sin datos" /> : (
            <div className="max-h-96 divide-y divide-card-border overflow-y-auto text-sm">
              {sifere.map((r, i) => <div key={i} className="flex justify-between px-4 py-2"><span>Anticipo {r.anticipo}<span className="block text-xs text-fg-muted">{r.formulario?.replace(/^\d+ - /, "")} · {r.fecha}</span></span><span className="font-medium">{r.monto ?? ""}</span></div>)}
            </div>
          )}
        </Card>
        <Card>
          <CardHeader title="Planes de pago, fiscalizaciones y avisos de ARCA" />
          <div className="divide-y divide-card-border text-sm">
            <div className="px-4 py-2">{planesVig.length ? <span className="text-warn">{planesVig.length} plan(es) de pago vigente(s)</span> : `Sin planes de pago vigentes (${planes.length} históricos, todos cancelados)`}</div>
            <div className="px-4 py-2">{(() => { const f = fisc.find((x) => x.tipo === "fiscalizaciones"); return !f ? "Fiscalizaciones: sin dato" : Number(f.abiertas) > 0 ? <span className="text-danger">{f.abiertas} fiscalización(es) abierta(s)</span> : "Sin fiscalizaciones abiertas"; })()}{fisc.filter((f) => f.tipo === "verificacion").length > 0 && <span className="block text-xs text-fg-muted">Verificaciones: {fisc.filter((f) => f.tipo === "verificacion").map((f) => `${f.orden} ${f.estado}`).join(" · ")}</span>}</div>
            {msgs.map((m, i) => <div key={i} className="px-4 py-2"><span className="font-medium">{m.tema}</span><span className="block text-xs text-fg-muted">{m.detalle}</span></div>)}
          </div>
        </Card>
        <Card>
          <CardHeader title="Deudas y vencimientos (Cuentas Tributarias)" />
          {deudas.length + venc.length === 0 ? <EmptyState title="Sin deudas" /> : (
            <div className="divide-y divide-card-border text-sm">
              {deudas.map((r, i) => <div key={`d${i}`} className="flex justify-between px-4 py-2"><span>{r["Impuesto"]?.replace(/^\d+ - /, "")} · {r["Concepto"]?.replace(/^\d+ - /, "")} {r["Ant/Cuota"] !== "0" ? `n° ${r["Ant/Cuota"]}` : ""}<span className="block text-xs text-fg-muted">vence {r["Vencimiento"]}</span></span><span className="font-medium">{r["Saldo"]}</span></div>)}
              {venc.filter((v) => !deudas.some((d) => d["Impuesto"] === v["Impuesto"] && d["Vencimiento"] === v["Fecha Vencimiento"])).map((r, i) => <div key={`v${i}`} className="flex justify-between px-4 py-2 text-fg-muted"><span>{r["Impuesto"]?.replace(/^\d+ - /, "")} · {per(r["Período"] ?? "")}</span><span>{r["Fecha Vencimiento"]} · {r["Detalle"]}</span></div>)}
            </div>
          )}
        </Card>
        <Card>
          <CardHeader title="Pagos registrados en ARCA" description={pagos.length ? `${pagos.length} pagos este año` : undefined} />
          {pagos.length === 0 ? <EmptyState title="Sin pagos leídos" /> : (
            <div className="max-h-96 divide-y divide-card-border overflow-y-auto text-sm">
              {pagos.map((r, i) => <div key={i} className="flex justify-between px-4 py-2"><span>{r["Impuesto"]?.replace(/^\d+ - /, "")} · {per(r["Período Fiscal"] ?? "")}<span className="block text-xs text-fg-muted">{r["Fecha Operación"]}</span></span><span className="font-medium"><Receipt className="mr-1 inline size-3.5 text-fg-subtle" />{r["Importe"]}</span></div>)}
            </div>
          )}
        </Card>
      </div>
      {ddjj.length > 0 && <p className="text-xs text-fg-muted">DDJJ sin presentar según ARCA: {ddjj.length} ({[...new Set(ddjj.map((r) => r["Impuesto"]?.replace(/^\d+ - /, "")))].join(", ")}), períodos {per(ddjj[0]["Período"] ?? "")} a {per(ddjj[ddjj.length - 1]["Período"] ?? "")}.</p>}
    </div>
  );
}

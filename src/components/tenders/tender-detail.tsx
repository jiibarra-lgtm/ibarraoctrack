"use client";
import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export type TenderItem = { n: string; codigo: string | null; desc: string; cant: string; um: string | null; pmax: string | null; pmin: string | null };
export type TenderDetail = { campos?: Record<string, string>; garantias?: { tipo: string; aplica: string | null; pct: string | null }[]; rubros?: string[]; estado?: string | null; sin_acceso?: boolean };

/** Los datos del pliego que más importan para decidir, en este orden. */
const KEY_FIELDS: [string, string][] = [
  ["Fecha y hora acto de apertura", "Apertura"],
  ["Fecha y hora final de consultas", "Consultas hasta"],
  ["Fecha y hora fin recepción de documentos en soporte físico", "Documentación física hasta"],
  ["Procedimiento de selección", "Procedimiento"],
  ["Modalidad", "Modalidad"],
  ["Tipo de cotización", "Cotización"],
  ["Tipo de adjudicación", "Adjudicación"],
  ["Plazo mantenimiento de la oferta", "Mantenimiento de oferta"],
  ["Lugar de recepción de documentación física", "Lugar de entrega de documentación"],
  ["Requiere pago", "Pliego pago"],
  ["Posee pliego técnico", "Pliego técnico"],
  ["Número de expediente", "Expediente"],
  ["Teléfono de contacto de la UOA", "Teléfono de la UOA"],
  ["Valor de unidad de compra", "Valor unidad de compra"],
];

/** Detalle del pliego (leído de BAC): fechas, condiciones, garantías y renglones. */
export function TenderDetailPanel({ detail, items, at }: { detail: TenderDetail | null; items: TenderItem[] | null; at: string | null }) {
  const [open, setOpen] = React.useState(false);
  const [all, setAll] = React.useState(false);
  if (!detail && !items) return null;
  if (detail?.sin_acceso && !items?.length) {
    return <p className="col-span-full text-xs text-fg-muted">BAC: <b>{detail.estado ?? "sin acceso"}</b> · el pliego ya no se puede ver desde tu usuario (pasa cuando el proceso está en apertura o cerrado).</p>;
  }
  const c = detail?.campos ?? {};
  const rows = items ?? [];
  const units = rows.reduce((a, it) => a + (Number(String(it.cant).replace(/\./g, "").replace(",", ".")) || 0), 0);
  const shown = all ? rows : rows.slice(0, 15);
  const others = Object.entries(c).filter(([k]) => !KEY_FIELDS.some(([f]) => f === k) && !/^(Número del proceso|Nº de proceso|Nombre|Objeto|Unidad Operativa)/.test(k));
  return (
    <div className="col-span-full">
      <button type="button" onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">
        <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
        {open ? "Ocultar detalle" : `Ver detalle del pliego · ${rows.length} renglón${rows.length === 1 ? "" : "es"}`}
      </button>
      {detail?.estado && <span className="ml-2 rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] text-fg-muted">BAC: {detail.estado}</span>}
      {open && (
        <div className="mt-2 space-y-4 rounded-xl border border-card-border bg-field/40 p-3 sm:p-4">
          <dl className="grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2 lg:grid-cols-3">
            {KEY_FIELDS.filter(([k]) => c[k]).map(([k, l]) => (
              <div key={k} className="min-w-0"><dt className="text-fg-subtle">{l}</dt><dd className="font-medium">{c[k]}</dd></div>
            ))}
          </dl>
          {!!detail?.garantias?.length && (
            <div>
              <p className="mb-1 text-xs font-semibold">Garantías</p>
              <ul className="flex flex-wrap gap-1.5">
                {detail.garantias.map((g) => (
                  <li key={g.tipo} className={cn("rounded-md px-2 py-1 text-[11px]", g.aplica === "Sí" ? "bg-warn-soft text-warn" : "bg-surface-2 text-fg-muted")}>
                    {g.tipo.replace(/^Garantía de /, "")}: {g.pct ?? g.aplica ?? "—"}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!!detail?.rubros?.length && <p className="text-xs text-fg-muted"><span className="font-semibold text-fg">Rubros: </span>{detail.rubros.join(" · ")}</p>}
          <div>
            <p className="mb-1 text-xs font-semibold">Renglones <span className="font-normal text-fg-muted">· {rows.length} · {units.toLocaleString("es-AR")} unidades en total</span></p>
            <div className="overflow-x-auto rounded-lg border border-card-border">
              <table className="w-full min-w-[560px] text-xs">
                <thead className="bg-field text-left text-fg-muted">
                  <tr><th className="px-2 py-1.5 font-medium">N°</th><th className="px-2 py-1.5 font-medium">Descripción</th><th className="px-2 py-1.5 text-right font-medium">Cantidad</th><th className="px-2 py-1.5 font-medium">UM</th><th className="px-2 py-1.5 text-right font-medium">Precio máx.</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {shown.map((it, i) => (
                    <tr key={`${it.n}-${i}`} className="align-top">
                      <td className="px-2 py-1.5 tabular">{it.n}</td>
                      <td className="px-2 py-1.5">{it.desc}{it.codigo && <span className="block text-[10px] text-fg-subtle">{it.codigo}</span>}</td>
                      <td className="px-2 py-1.5 text-right tabular font-medium">{it.cant}</td>
                      <td className="px-2 py-1.5">{it.um}</td>
                      <td className="px-2 py-1.5 text-right tabular">{it.pmax || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > 15 && <button type="button" onClick={() => setAll((v) => !v)} className="mt-1 text-xs font-medium text-brand hover:underline">{all ? "Ver menos" : `Ver los ${rows.length} renglones`}</button>}
          </div>
          {others.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer font-medium text-fg-muted">Más datos del pliego ({others.length})</summary>
              <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
                {others.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-fg-subtle">{k}</dt><dd>{v}</dd></div>)}
              </dl>
            </details>
          )}
          {at && <p className="text-[10px] text-fg-subtle">Leído de Buenos Aires Compras el {new Date(at).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}</p>}
        </div>
      )}
    </div>
  );
}

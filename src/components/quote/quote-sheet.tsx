/* eslint-disable @next/next/no-img-element */
import { formatMoney } from "@/lib/format";
import { fmtQty } from "@/lib/remitos";
import { quoteLabel, quoteTotals, type QuoteSheetData } from "@/lib/quotes";

const ROWS = 14;
const ink = "#111";
const line = "1px solid #222";
const soft = "1px solid #bbb";
const yellow = "#fffbe6";
const dmy = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "");

/**
 * Hoja del presupuesto con el mismo modelo que el remito de Ibarra Insumos (carta, 8,5 x 11 in):
 * membrete, cuadro "X", datos del cliente en amarillo, renglones con la marca de agua y totales con IVA.
 */
export function QuoteSheet({ data, qrSvg, qrCaption }: { data: QuoteSheetData; qrSvg?: string | null; qrCaption?: string | null }) {
  const it = data.issuer;
  const [y, m, d] = data.issuedOn.slice(0, 10).split("-");
  const rows = [...data.items, ...Array.from({ length: Math.max(0, ROWS - data.items.length) }, () => null)];
  const t = quoteTotals(data.items, data.showIva ? data.ivaPct : 0);
  const cols = "5.2fr 1.3fr 1.9fr 2.1fr";
  const stamp = data.status === "anulado" ? "ANULADO" : data.status === "aceptado" ? "ACEPTADO" : null;
  return (
    <div className="remito-sheet" style={{ width: "8.5in", minHeight: "11in", padding: "0.42in 0.42in 0.3in", background: "#fff", color: ink, fontFamily: "Inter, 'Helvetica Neue', Arial, sans-serif", fontFeatureSettings: "\"calt\" 0", position: "relative", boxSizing: "border-box", printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
      {stamp && (
        <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none", zIndex: 5 }}>
          <span style={{ transform: "rotate(-28deg)", fontSize: 100, fontWeight: 800, color: stamp === "ANULADO" ? "rgba(200,30,30,0.16)" : "rgba(30,140,70,0.14)", letterSpacing: 8 }}>{stamp}</span>
        </div>
      )}

      {/* Encabezado (igual al remito) */}
      <div style={{ display: "grid", gridTemplateColumns: "3.75fr 1.2fr 4.2fr", border: line }}>
        <div style={{ padding: "12px 10px 8px", borderRight: line }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <img src="/brand/remito-logo.jpg" alt="Ibarra Insumos" style={{ width: 205, height: 54, objectFit: "cover" }} />
            <div style={{ fontWeight: 700, fontSize: 18, lineHeight: 1.25 }}>{it.name.split(" ").map((w, i) => <div key={i}>{w}</div>)}</div>
          </div>
          <div style={{ textAlign: "center", fontSize: 9.5, lineHeight: 1.55, marginTop: 6 }}>
            <div>{it.address}</div>
            <div>{it.phones}</div>
            <div>{it.iva}</div>
          </div>
        </div>
        <div style={{ borderRight: line, display: "grid", gridTemplateRows: "auto 1fr" }}>
          <div style={{ fontSize: 40, fontWeight: 800, textAlign: "center", lineHeight: 1, padding: "10px 0", borderBottom: line }}>X</div>
          <div style={{ fontSize: 8, fontWeight: 700, textAlign: "center", lineHeight: 1.35, padding: "6px 4px" }}>DOCUMENTO<br />NO VÁLIDO<br />COMO<br />FACTURA</div>
        </div>
        <div style={{ display: "grid", gridTemplateRows: "auto auto 1fr" }}>
          <div style={{ textAlign: "center", fontWeight: 800, fontSize: 17, padding: "10px 6px 4px" }}>
            PRESUPUESTO
            <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.5, marginTop: 2 }}>N° {quoteLabel(data.number)}</div>
            {data.validUntil && <div style={{ fontSize: 10.5, fontWeight: 700, marginTop: 3 }}>Válido hasta el {dmy(data.validUntil)}</div>}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 44px 44px 60px", borderTop: line, borderBottom: line, fontSize: 12 }}>
            <div style={{ padding: "6px 10px", fontWeight: 700 }}>FECHA</div>
            {[d, m, y].map((x, i) => <div key={i} style={{ borderLeft: line, padding: "6px 0", textAlign: "center" }}>{x}</div>)}
          </div>
          <div style={{ fontSize: 10, lineHeight: 1.7, padding: "6px 14px" }}>
            <div>C.U.I.T: {it.cuit}</div>
            <div>ING. BRUTOS: {it.iibb}</div>
            <div>INIC. ACTIVIDADES: {it.start}</div>
          </div>
        </div>
      </div>

      {/* Cliente */}
      <div style={{ border: line, borderTop: "none", fontSize: 12.5 }}>
        <Row label="Señor(es):" value={data.recipient.name} />
        <Row label="Domicilio:" value={data.recipient.address} />
        {(data.recipient.attention || data.reference) && (
          <div style={{ display: "grid", gridTemplateColumns: "92px 1fr 92px 1fr", borderBottom: line }}>
            <Cell bold>Atención:</Cell><Cell bg>{data.recipient.attention}</Cell>
            <Cell bold>Referencia:</Cell><Cell bg last>{data.reference}</Cell>
          </div>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "92px 1fr 64px 1fr" }}>
          <Cell bold>I.V.A.:</Cell>
          <Cell bg>{data.recipient.iva}</Cell>
          <Cell bold>CUIT:</Cell>
          <Cell bg last>{data.recipient.cuit}</Cell>
        </div>
      </div>

      <div style={{ fontStyle: "italic", fontSize: 11, margin: "10px 0 8px" }}>Tenemos el agrado de cotizarles lo siguiente</div>

      {/* Renglones */}
      <div style={{ border: line, position: "relative" }}>
        <img src="/brand/remito-marca.jpg" alt="" aria-hidden style={{ position: "absolute", left: "10%", top: "30%", width: "80%", opacity: 0.9, pointerEvents: "none" }} />
        <div style={{ display: "grid", gridTemplateColumns: cols, background: "#222", color: "#fff", fontSize: 11, fontWeight: 700 }}>
          <div style={{ padding: "8px 10px" }}>DESCRIPCIÓN</div>
          <div style={{ padding: "8px 0", textAlign: "center" }}>CANTIDAD</div>
          <div style={{ padding: "8px 0", textAlign: "center" }}>P. UNITARIO</div>
          <div style={{ padding: "8px 0", textAlign: "center" }}>SUBTOTAL</div>
        </div>
        {rows.map((r, i) => (
          <div key={i} style={{ display: "grid", gridTemplateColumns: cols, minHeight: 27, fontSize: 11.5, background: i % 2 ? "rgba(235,235,235,0.75)" : "rgba(255,255,255,0.6)", borderTop: soft, position: "relative" }}>
            <div style={{ padding: "6px 10px", borderRight: soft, wordBreak: "break-word" }}>
              {r?.description}
              {r?.detail ? <span style={{ color: "#555", fontSize: 10.5 }}> · {r.detail}</span> : null}
            </div>
            <div style={{ padding: "6px 4px", textAlign: "center", borderRight: soft, fontWeight: 600 }}>{r ? `${fmtQty(String(r.quantity))}${r.unit ? ` ${r.unit.toLowerCase()}` : ""}` : ""}</div>
            <div style={{ padding: "6px 6px", textAlign: "right", borderRight: soft, fontVariantNumeric: "tabular-nums" }}>{r ? formatMoney(r.unit_price) : ""}</div>
            <div style={{ padding: "6px 6px", textAlign: "right", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{r ? formatMoney(r.quantity * r.unit_price) : ""}</div>
          </div>
        ))}
        <Total cols={cols} label={data.showIva ? "SUBTOTAL" : "TOTAL"} value={t.subtotal} strong={!data.showIva} />
        {data.showIva && <Total cols={cols} label={`IVA ${String(data.ivaPct).replace(".", ",")}%`} value={t.iva} />}
        {data.showIva && <Total cols={cols} label="TOTAL" value={t.total} strong />}
      </div>

      {/* Condiciones */}
      <div style={{ border: line, borderTop: "none", fontSize: 10.5, lineHeight: 1.6, padding: "8px 10px" }}>
        {data.paymentTerms && <div><b>Forma de pago:</b> {data.paymentTerms}</div>}
        {data.deliveryTerms && <div><b>Entrega:</b> {data.deliveryTerms}</div>}
        {data.validUntil && <div><b>Validez de la oferta:</b> hasta el {dmy(data.validUntil)}</div>}
        {!data.showIva && <div><b>Precios:</b> no incluyen IVA</div>}
        {data.notes && <div><b>Observaciones:</b> {data.notes}</div>}
      </div>

      {/* Pie */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginTop: 34 }}>
        <div style={{ fontSize: 8.5, width: 160 }}>
          {qrSvg ? <div style={{ width: 82, height: 82, margin: "0 0 3px" }} dangerouslySetInnerHTML={{ __html: qrSvg }} /> : <div style={{ width: 82, height: 82 }} />}
          <div style={{ lineHeight: 1.25 }}>{qrCaption ?? "Escaneá para ver y aceptar el presupuesto online"}</div>
        </div>
        <div style={{ width: "36%", textAlign: "center", fontSize: 10.5 }}>
          <div style={{ borderTop: "1px solid #333", paddingTop: 6 }}>{it.name || "Ibarra Insumos"}</div>
        </div>
      </div>
      {data.footer && <div style={{ fontSize: 8, color: "#555", marginTop: 10, textAlign: "center" }}>{data.footer}</div>}
      <div style={{ fontSize: 7.5, color: "#777", marginTop: 6, display: "flex", justifyContent: "space-between" }}>
        <span>Presupuesto {quoteLabel(data.number)}</span>
        <span>Emitido {d}/{m}/{y}</span>
      </div>
    </div>
  );
}

function Total({ cols, label, value, strong }: { cols: string; label: string; value: number; strong?: boolean }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: cols, borderTop: strong ? line : soft, fontSize: strong ? 13 : 11.5, fontWeight: strong ? 800 : 600, background: "#fff", position: "relative" }}>
      <div style={{ padding: "7px 10px", gridColumn: "1 / span 3", textAlign: "right" }}>{label}</div>
      <div style={{ padding: "7px 6px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatMoney(value)}</div>
    </div>
  );
}
function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "92px 1fr", borderBottom: line }}>
      <Cell bold>{label}</Cell>
      <Cell bg last>{value}</Cell>
    </div>
  );
}
function Cell({ children, bold, bg, last }: { children: React.ReactNode; bold?: boolean; bg?: boolean; last?: boolean }) {
  return <div style={{ padding: "8px 10px", fontWeight: bold ? 700 : 400, background: bg ? yellow : "#fff", borderRight: last ? "none" : line }}>{children}</div>;
}

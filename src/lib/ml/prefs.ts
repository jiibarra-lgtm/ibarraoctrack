/** Preferencias de etiquetas y reglas de rentabilidad de Mercado Libre (guardadas en ml_settings). */
export type LabelPrefs = {
  format: "pdf" | "zpl";               // PDF (impresora común) o Zebra
  scope: "hoy" | "pendientes";         // sólo las ventas de hoy o todas las que están listas para despachar
  onlyNew: boolean;                    // sólo las que todavía no se imprimieron
  flex: boolean;                       // incluir envíos Flex
  colecta: boolean;                    // incluir Colecta / despacho en agencia
  // hoja A4 por venta (Etiquetas → Imprimir)
  content: boolean;                    // "contenido del paquete" arriba de todo
  card: boolean;                       // tarjeta de agradecimiento recortable
  cardQr: boolean;                     // QR a "Mis compras" para calificar
  cardRate: boolean;                   // pedir que califiquen la compra
  cardMsg: string;                     // texto propio de la tarjeta (vacío = el de siempre)
  cardMode: "misma" | "aparte";        // tarjeta en la misma hoja o todas juntas en hojas aparte (6 por hoja)
  cardTitle: string;                   // título de la tarjeta
  showSku: boolean;                    // SKU y variante en el contenido
  showBuyer: boolean;                  // comprador y número de venta
  bigText: boolean;                    // contenido con letra extra grande
  banner: string;                      // aviso grande en todas las hojas (ej. FRÁGIL), vacío = nada
  logo: boolean;                       // logo en la tarjeta
  paper: "a4" | "carta";               // tamaño de hoja
  sortBy: "limite" | "producto";       // orden de impresión
  every: number;                       // automática: cada cuántos minutos revisa
  hoursFrom: number;                   // automática: sólo desde esta hora…
  hoursTo: number;                     // …hasta esta hora (0-24)
};
export const DEFAULT_LABELS: LabelPrefs = { format: "pdf", scope: "pendientes", onlyNew: true, flex: true, colecta: true, content: true, card: true, cardQr: true, cardRate: true, cardMsg: "",
  cardMode: "misma", cardTitle: "¡Gracias por tu compra!", showSku: true, showBuyer: true, bigText: false, banner: "", logo: true, paper: "a4", sortBy: "limite", every: 1, hoursFrom: 0, hoursTo: 24 };
export const labelPrefs = (v: unknown): LabelPrefs => {
  const p = { ...DEFAULT_LABELS, ...(v && typeof v === "object" ? (v as Partial<LabelPrefs>) : {}) };
  p.cardMsg = typeof p.cardMsg === "string" ? p.cardMsg.slice(0, 280) : "";
  p.cardTitle = typeof p.cardTitle === "string" && p.cardTitle.trim() ? p.cardTitle.slice(0, 60) : DEFAULT_LABELS.cardTitle;
  p.banner = typeof p.banner === "string" ? p.banner.slice(0, 40) : "";
  if (p.cardMode !== "aparte") p.cardMode = "misma";
  if (p.paper !== "carta") p.paper = "a4";
  if (p.sortBy !== "producto") p.sortBy = "limite";
  p.every = [1, 2, 5, 10].includes(Number(p.every)) ? Number(p.every) : 1;
  const h = (x: unknown, d: number) => (Number.isInteger(Number(x)) && Number(x) >= 0 && Number(x) <= 24 ? Number(x) : d);
  p.hoursFrom = h(p.hoursFrom, 0); p.hoursTo = h(p.hoursTo, 24);
  return p;
};

export type ProfitRules = {
  shipMode: "estimado" | "ninguno" | "fijo";  // envío a cargo del vendedor
  shipFixed: number;                            // $ por venta, si shipMode = fijo
  paymentPct: number;                           // costo de cobro (% del total)
  taxesPct: number;                             // impuestos sobre la venta (IIBB, débitos y créditos…) %
  perSale: number;                              // costo fijo por venta (embalaje, etiqueta…) $
  perUnit: number;                              // costo fijo por unidad $
  adsInProfit: boolean;                         // descontar la publicidad en la ganancia
};
export const DEFAULT_RULES: ProfitRules = { shipMode: "estimado", shipFixed: 0, paymentPct: 0, taxesPct: 0, perSale: 0, perUnit: 0, adsInProfit: true };
export const profitRules = (v: unknown): ProfitRules => {
  const r = { ...DEFAULT_RULES, ...(v && typeof v === "object" ? (v as Partial<ProfitRules>) : {}) };
  for (const k of ["shipFixed", "paymentPct", "taxesPct", "perSale", "perUnit"] as const) r[k] = Number.isFinite(Number(r[k])) ? Math.max(0, Number(r[k])) : 0;
  return r;
};

/** Costos adicionales de una venta según las reglas. */
export const extraCost = (r: ProfitRules, total: number, units: number) => (total * (r.paymentPct + r.taxesPct)) / 100 + r.perSale + r.perUnit * units;
/** Envío a cargo del vendedor según las reglas (estimado = el de la publicación). */
export const shipCostOf = (r: ProfitRules, estimated: number) => (r.shipMode === "ninguno" ? 0 : r.shipMode === "fijo" ? r.shipFixed : estimated);

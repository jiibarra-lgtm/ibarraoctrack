import { parseArNumber, lineTotal, differs, isValidDecimal } from "@/lib/money";
import { parseArDate } from "@/lib/format";
import { emptyItem, emptyPurchaseOrder, statusFromBac, type PurchaseOrderInput } from "@/lib/po/schema";
import type { ExtractedOrder } from "./types";

/**
 * Parser determinístico para "Ver documento contractual" de Buenos Aires Compras (BAC).
 *
 * Acepta dos fuentes de texto:
 *  - PDF con capa de texto: etiqueta y valor apilados ("Tipo:\nOriginal").
 *  - OCR de una captura: etiquetas en una fila y valores en la siguiente, alineados por columna.
 *
 * Se apoya en patrones propios de BAC (número de OC, procedimiento, expediente, códigos de
 * catálogo) y tolera errores típicos de OCR (O/0, tildes, "Detaile"). Lo que no reconoce
 * con certeza queda vacío y marcado para revisión: nunca inventa datos.
 */

// ---------------------------------------------------------------------------
// Normalización (misma longitud que el original, para poder mapear índices)
// ---------------------------------------------------------------------------
const FOLD: Record<string, string> = {
  á: "a", é: "e", í: "i", ó: "o", ú: "u", ü: "u", ñ: "n", Á: "a", É: "e", Í: "i", Ó: "o", Ú: "u", Ü: "u", Ñ: "n",
};
function fold(s: string): string {
  let out = "";
  for (const ch of s) out += FOLD[ch] ?? ch.toLowerCase();
  return out.length === s.length ? out : s.toLowerCase(); // seguridad ante caracteres raros
}

const SECTIONS = [
  ["orden", /datos de la orden de compra/],
  ["proceso", /datos del proceso de compra/],
  ["comprador", /datos (del )?comprador/],
  ["adjudicatario", /datos (del )?adjudicatario/],
  ["detalle", /deta[il1|]{2}e del documento contractual/],
  ["totales", /total documento contractual/],
  ["entrega", /deta[il1|]{2}e de entrega/],
  ["autorizadores", /autorizadores/],
] as const;
type Section = (typeof SECTIONS)[number][0];

function splitSections(text: string): Partial<Record<Section, string>> {
  const f = fold(text);
  const found: { key: Section; start: number; end: number }[] = [];
  for (const [key, re] of SECTIONS) {
    const m = re.exec(f);
    if (m) found.push({ key, start: m.index, end: m.index + m[0].length });
  }
  found.sort((a, b) => a.start - b.start);
  const out: Partial<Record<Section, string>> = {};
  found.forEach((s, i) => {
    out[s.key] = text.slice(s.end, i + 1 < found.length ? found[i + 1].start : text.length);
  });
  return out;
}

const RE = {
  ocNumber: /\b(\d{2,4})-(\d{3,7})-[O0o]C(\d{2})\b/,
  procNumber: /\b\d{2,4}-\d{3,5}-(?![O0]C)[A-Z]{2,5}\d{2}\b/,
  expediente: /\bEX-\d{4}-\d{5,10}[\s-]*-?\s*[A-Z]{2,}(?:-[A-Z]{2,})+/,
  awardAct: /\b(?:RS|DI|RESOL|DISFC|IF)-\d{4}-\d{5,10}[\s-]*-?\s*[A-Z]{2,}(?:-[A-Z]{2,})*/,
  cuit: /\b\d{2}-\d{8}-\d\b/,
  date: /\b\d{1,2}\/\d{1,2}\/\d{4}\b/g,
  catalog: /\b\d{2}\.\d{2}\.\d{3}\.\d{4}\.\d{1,3}\b/g,
  decimal: /(?<![\d.,])(?:\d{1,3}(?:\.\d{3})+|\d+)[.,]\d{2}(?!\d)/g,
};

function clean(s: string): string {
  return s.replace(/ /g, " ").replace(/[ \t]+/g, " ").replace(/\r/g, "").trim();
}

// ---------------------------------------------------------------------------
// Pares etiqueta → valor
// ---------------------------------------------------------------------------
const LABEL_SEG = /^[A-ZÁÉÍÓÚÑ][\wÁÉÍÓÚÑáéíóúñ°º. ]{1,60}:?$/;

/** Formato apilado (PDF): "Etiqueta:\nValor" o "Etiqueta: Valor". */
function stackedValue(section: string, label: string): string {
  const f = fold(section);
  const idx = f.indexOf(fold(label));
  if (idx < 0) return "";
  const rest = section.slice(idx + label.length).replace(/^\s*:?[ \t]*/, "");
  const line = rest.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  // Si lo que sigue es otra etiqueta, no es un valor
  if (/^[A-ZÁÉÍÓÚÑ][\wÁÉÍÓÚÑáéíóúñ. ]{1,40}:/.test(line)) return "";
  // Si en la línea siguiente hay varias columnas, no es formato apilado
  if (/\S\s{3,}\S/.test(line)) return "";
  return clean(line);
}

/** Formato por filas (OCR): una línea de etiquetas y debajo la de valores, alineadas por columna. */
function rowPairs(section: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = section.split("\n");
  const segs = (line: string) => {
    const out: { text: string; col: number }[] = [];
    const re = /\S+(?: \S+)*/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) out.push({ text: m[0], col: m.index });
    return out;
  };
  for (let i = 0; i < lines.length; i++) {
    const labels = segs(lines[i]).filter((s) => s.text.endsWith(":") || LABEL_SEG.test(s.text));
    if (!labels.length || !labels.some((l) => l.text.endsWith(":"))) continue;
    if (labels.length !== segs(lines[i]).length) continue; // línea mixta: no es fila de etiquetas
    let j = i + 1;
    while (j < lines.length && !lines[j].trim()) j++;
    if (j >= lines.length) break;
    const values = segs(lines[j]);
    if (values.some((v) => v.text.endsWith(":") && LABEL_SEG.test(v.text))) continue;
    const lineLen = (segsArr: { text: string; col: number }[]) => {
      const last = segsArr[segsArr.length - 1];
      return Math.max(1, last.col + last.text.length);
    };
    const put = (label: string, value: string) => {
      const key = fold(label.replace(/:$/, "")).trim();
      map.set(key, map.has(key) ? `${map.get(key)} ${value}` : value);
    };
    if (values.length === labels.length) {
      // Misma cantidad de columnas: se emparejan en orden
      values.forEach((v, k) => put(labels[k].text, v.text));
    } else {
      // Columnas vacías: se asigna por posición relativa en la línea (el OCR no conserva espacios exactos)
      const lw = lineLen(labels), vw = Math.max(lineLen(values), lw * 0.6);
      const used = new Set<number>();
      values.forEach((v) => {
        let best = 0, dist = Infinity;
        labels.forEach((l, k) => {
          const d = Math.abs(l.col / lw - v.col / vw);
          if (d < dist && !used.has(k)) { dist = d; best = k; }
        });
        used.add(best);
        put(labels[best].text, v.text);
      });
    }
  }
  return map;
}

function field(section: string | undefined, pairs: Map<string, string>, ...labels: string[]): string {
  if (!section) return "";
  for (const l of labels) {
    const v = stackedValue(section, l);
    if (v) return v;
  }
  for (const l of labels) {
    const v = pairs.get(fold(l));
    if (v) return clean(v);
  }
  return "";
}

function firstMatch(re: RegExp, s: string | undefined): string {
  if (!s) return "";
  const m = s.match(re);
  return m ? clean(m[0]) : "";
}

const normalizeHyphens = (s: string) => s.replace(/\s+-\s*-/g, "- -").replace(/\s{2,}/g, " ").trim();

const MODALIDADES = [
  "Convenio Marco", "Licitación Pública", "Licitación Privada", "Contratación Directa", "Contratación Menor",
  "Compra Menor", "Concurso Público", "Subasta Inversa",
];

/** Dígito verificador de CUIT/CUIL. */
export function validCuit(cuit: string): boolean {
  const d = cuit.replace(/\D/g, "");
  if (d.length !== 11) return false;
  const w = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const s = w.reduce((acc, x, i) => acc + x * Number(d[i]), 0);
  let v = 11 - (s % 11);
  if (v === 11) v = 0;
  if (v === 10) v = 9;
  return v === Number(d[10]);
}

// ---------------------------------------------------------------------------
const TEL_ONE = String.raw`(?:\+54\s*9?\s*)?(?:\(?0?11\)?[\s-]*)?(?:15[\s-]*)?(?:\d{4}[\s-]*\d{4}|\d{8,11})`;
const RE_TEL_END = new RegExp(String.raw`(?:^|\s)(${TEL_ONE}(?:\s*\/\s*(?:${TEL_ONE}|\d{3,4}))*(?:\s*int\.?\s*\d{1,5}(?:\s*\/\s*\d{1,5})?)?)$`, "i");

export function parseBacText(raw: string): ExtractedOrder {
  const text = raw.replace(/\r\n/g, "\n").replace(/ /g, " ")
    // OCR: códigos de catálogo con coma en vez de punto ("18.10.003,0004.8")
    .replace(/\b(\d{2})[.,](\d{2})[.,](\d{3})[.,](\d{4})[.,](\d{1,3})\b/g, "$1.$2.$3.$4.$5");
  const flat = clean(text.replace(/\n+/g, " "));
  const S = splitSections(text);
  const review: string[] = [];
  const warnings: ExtractedOrder["warnings"] = [];
  const o: PurchaseOrderInput = { ...emptyPurchaseOrder(), items: [] };
  const P = Object.fromEntries((Object.keys(S) as Section[]).map((k) => [k, rowPairs(S[k] ?? "")])) as Record<Section, Map<string, string>>;
  const pairsOf = (k: Section) => P[k] ?? new Map<string, string>();

  // ---- Orden de compra
  const ordenSec = S.orden ?? text;
  const oc = RE.ocNumber.exec(ordenSec) ?? RE.ocNumber.exec(text);
  o.bac_number = oc ? `${oc[1]}-${oc[2]}-OC${oc[3]}` : "";
  o.fiscal_year = oc ? `20${oc[3]}` : "";
  o.bac_type = firstMatch(/\b(Original|Ampliaci[oó]n|Pr[oó]rroga|Disminuci[oó]n|Modificaci[oó]n)\b/i, ordenSec);
  o.bac_status = firstMatch(/\b(Perfeccionad[oa]|Autorizad[oa]|Anulad[oa]|Rescindid[oa]|Finalizad[oa]|Notificad[oa])\b/i, ordenSec);
  o.contract_duration = field(ordenSec, pairsOf("orden"), "Duración del contrato");
  const ordenDates = (ordenSec.match(RE.date) ?? []).map((d) => parseArDate(d)).filter(Boolean) as string[];
  o.issue_date = ordenDates[0] ?? "";
  if (/perfeccionamiento/i.test(ordenSec)) o.perfected_date = ordenDates[1] ?? "";
  o.status = statusFromBac(o.bac_status);

  // ---- Proceso de compra
  const procSec = S.proceso ?? text;
  o.expediente_number = normalizeHyphens(firstMatch(RE.expediente, procSec) || firstMatch(RE.expediente, flat));
  o.process_number = firstMatch(RE.procNumber, procSec) || firstMatch(RE.procNumber, flat);
  o.award_act_number = normalizeHyphens(firstMatch(RE.awardAct, procSec));
  o.process_type = firstMatch(/\b(Bienes|Servicios|Obras)\b/, procSec);
  o.modality = MODALIDADES.find((m) => fold(procSec).includes(fold(m))) ?? "";
  const ley = /Ley\s+N\S?\s*[\d.]+[^\n]*?(?=\s{3,}|\n|$)/i.exec(procSec);
  o.legal_framework = ley ? clean(ley[0]) : "";
  o.process_class = field(procSec, pairsOf("proceso"), "Clase");

  // ---- Comprador
  const compSec = S.comprador ?? "";
  const units = [...compSec.matchAll(/(?<![\d-])(\d{2,4})\s?-\s?([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ0-9.,'()° ]*?[A-ZÁÉÍÓÚÑ.)])(?=\s{2,}|\n|$|\s(?:Tel[eé]fono|Direcci[oó]n|Observaciones|Unidad|Jurisdicci[oó]n))/g)];
  if (units[0]) o.jurisdiction = clean(`${units[0][1]} - ${units[0][2]}`);
  if (units[1]) o.dependencia = clean(`${units[1][1]} - ${units[1][2]}`);
  o.customer_name = o.dependencia || o.jurisdiction || "";
  o.buyer_phone = field(compSec, pairsOf("comprador"), "Teléfono");
  o.buyer_address = field(compSec, pairsOf("comprador"), "Dirección");
  // "Dirección General de …" es parte del nombre del organismo, no una dirección
  if (/^general\b/i.test(o.buyer_address ?? "")) o.buyer_address = "";
  o.buyer_notes = field(compSec, pairsOf("comprador"), "Observaciones");

  // ---- Adjudicatario
  const adjSec = S.adjudicatario ?? "";
  o.awardee_cuit = firstMatch(RE.cuit, adjSec);
  o.awardee_name = field(adjSec, pairsOf("adjudicatario"), "Razón social");
  o.awardee_entity_number = field(adjSec, pairsOf("adjudicatario"), "Número ente", "Numero ente").replace(/\D/g, "");

  // ---- Totales
  const totSec = S.totales ?? "";
  const totalOf = (label: string) => {
    const m = new RegExp(`${label}\\s*:?\\s*(?:ARS|USD)?\\s*\\$?\\s*(\\d(?:[\\d.,]|\\s(?=\\d{3}(?:\\D|$)))*\\d)`, "i").exec(totSec);
    return m ? parseArNumber(m[1]) ?? "" : "";
  };
  o.total_amount = totalOf("Importe total");
  o.discount_amount = totalOf("Importe bonificado");
  o.net_amount = totalOf("Importe neto");
  o.currency = /USD|U\$S/.test(totSec) ? "USD" : "ARS";

  // ---- Renglones
  const detSec = S.detalle ?? "";
  const codes = [...detSec.matchAll(RE.catalog)];
  const segNums: string[][] = [];
  // Si la tabla se partió (OCR de una página impresa), precio unitario y total quedan después del último renglón
  const tailNums = (() => {
    const last = codes.at(-1);
    if (!last) return [] as string[];
    const after = detSec.slice((last.index ?? 0) + last[0].length);
    const m = /unitario\s+Total([\s\S]*)$/i.exec(after);
    const out = m ? [...m[1].matchAll(RE.decimal)].map((a) => parseArNumber(a[0])).filter((v): v is string => !!v) : [];
    // Impresión que parte la tabla a lo ancho: las columnas Cantidad / Precio / Total quedan más abajo,
    // después de los totales ("Cantidad medida … unitario Total … 11.200,00 44.800,00")
    for (const sp of text.matchAll(/Cantidad\s+medida(?![\s\S]{0,120}\d{2}\.\d{2}\.\d{3}\.\d{4})([\s\S]{0,400}?)(?=Son pesos|Detalle de entrega|Total documento|$)/gi))
      for (const a of sp[1].matchAll(RE.decimal)) { const v = parseArNumber(a[0]); if (v) out.push(v); }
    return out;
  })();
  codes.forEach((m, idx) => {
    const start = m.index ?? 0;
    const end = idx + 1 < codes.length ? (codes[idx + 1].index ?? detSec.length) : detSec.length;
    const before = detSec.slice(Math.max(0, start - 40), start);
    const lo = /(\d{1,4})\s+(\d{1,3})\s*$/.exec(before);
    let seg = detSec.slice(start + m[0].length, end);
    seg = seg.replace(/\s\d{1,4}\s+\d{1,3}\s*$/, "");

    const it = emptyItem(lo ? Number(lo[1]) : idx + 1);
    it.option_number = lo ? Number(lo[2]) : 1;
    it.bac_code = m[0];

    const nums = [...seg.matchAll(RE.decimal)].map((a) => ({ raw: a[0], at: a.index ?? 0, value: parseArNumber(a[0]) }));
    segNums.push(nums.map((n) => n.value).filter((v): v is string => !!v));
    const qty = nums[0];
    it.quantity = qty?.value ?? "";
    let unitRaw = "";
    if (qty) {
      const u = /^\s*([A-ZÁÉÍÓÚÑ]{2,}(?:\s(?:X|DE)\s[\w.]+)?)/.exec(seg.slice(qty.at + qty.raw.length));
      unitRaw = u ? u[1] : "";
      it.unit = unitRaw;
    }
    const amounts = nums.slice(1);
    it.unit_price = amounts[0]?.value ?? "";
    // El total es el importe que coincide con cantidad × precio (puede estar en otra línea por el ajuste de columna)
    const expected = isValidDecimal(String(it.quantity)) && isValidDecimal(String(it.unit_price)) ? lineTotal(String(it.quantity), String(it.unit_price)) : null;
    const matchTotal = expected ? amounts.slice(1).find((a) => a.value && !differs(a.value, expected)) : undefined;
    it.total_amount = matchTotal?.value ?? amounts[1]?.value ?? "";

    let desc = seg.split(/unitario\s+Total/i)[0];
    for (const n of [qty, ...amounts.slice(0, 2), matchTotal].filter(Boolean)) desc = desc.replace(n!.raw, " ");
    if (unitRaw) desc = desc.replace(new RegExp(`\\b${unitRaw}\\b`), " ");
    desc = desc
      .replace(/\bARS\b|\$|[VY]er Detalle|[VY]er m[aá]s|\bTo\b/gi, " ")
      .replace(/^\s*(?:Unidad|Unidades)\b/i, " ")
      .replace(/\s(?:Unidad|Unidades)\s/, " ")
      .replace(/[|]/g, "I")
      .replace(/\s+/g, " ")
      .trim();
    it.description_original = desc;

    const i = o.items!.length;
    (["quantity", "unit_price", "total_amount", "description_original"] as const).forEach((f) => {
      if (!it[f]) review.push(`items.${i}.${f}`);
    });
    o.items!.push(it);
  });

  // ---- Detalle de entrega (sólo lo inequívoco)
  const entSec = S.entrega ?? "";
  if (entSec && o.items!.length) {
    const ecodes = [...entSec.matchAll(RE.catalog)];
    ecodes.forEach((m, idx) => {
      const seg = entSec.slice((m.index ?? 0) + m[0].length, idx + 1 < ecodes.length ? ecodes[idx + 1].index : entSec.length);
      const target = o.items!.find((it) => it.bac_code === m[0]) ?? o.items![idx];
      if (!target) return;
      // descripción que el OCR dejó lejos de la tabla de detalle: se toma la de la tabla de entrega
      if (!target.description_original) {
        const d = clean(seg.split(/(?<![\d.,])\d[\d.]*,\d{2}/)[0].replace(/\s+/g, " ")).slice(0, 300);
        if (d.length >= 4) {
          target.description_original = d;
          const k = review.indexOf(`items.${o.items!.indexOf(target)}.description_original`);
          if (k >= 0) review.splice(k, 1);
        }
      }
      // la tabla se repite en cada página: se corta el encabezado repetido y el "renglón opción" de la fila siguiente
      const flatSeg = seg.replace(/\s+/g, " ").split(/Rengl[oó]n Opci[oó]n C[oó]digo/i)[0].replace(/\s+\d{1,4}\s+\d{1,2}\s*$/, "");
      const plazo = /Durante\s+l[oa]s?\s+\d+\s+a\s+partir\s+de\s+D[ií]as\s+(?:h[áa]biles|corridos)/i.exec(flatSeg);
      if (plazo) target.delivery_term = clean(plazo[0]);
      // Dirección y teléfono: entre la cantidad ("15,00") y el plazo ("Durante los …"); el teléfono es el final sólo numérico
      // (la última cantidad antes del plazo: la descripción puede traer números con coma)
      const addr = /^.*(?<![\d.,])\d[\d.]*,\d{2}\s+(.+?)\s*(?=Durante\s+l[oa]s?\s+\d)/i.exec(flatSeg);
      if (addr) {
        let a = clean(addr[1]).replace(/[\s,;:]+$/, "");
        // teléfono al final: 4339-1900, 46304760, 11 3007-1515, (011) 5741-2518/ (011) 3285-5357, 48623038 int 216
        const tel = RE_TEL_END.exec(a);
        if (tel) {
          target.delivery_phone = tel[1].replace(/\s+/g, " ").trim();
          a = a.slice(0, tel.index).replace(/[\s,;:-]+$/, "").replace(/\b(?:CEL|TEL|TE)\.?:?$/i, "").trim();
        }
        if (a.length >= 4 && a.length <= 200 && /[a-z]/i.test(a)) target.delivery_address = a;
      } else {
        const ph = /(?<![\d.,])(\d{8,11})(?![\d.,])/.exec(flatSeg);
        if (ph) target.delivery_phone = ph[1];
      }
      // Observaciones: lo que sigue al plazo (horarios, depósito, quién recibe)
      if (plazo) {
        const rest = clean(flatSeg.slice(flatSeg.indexOf(plazo[0]) + plazo[0].length).replace(/\b(?:Ver m[aá]s|Anexos Ingresados|Buenos Aires Ciudad Direcci[oó]n General)\b.*$/i, ""));
        if (rest.length >= 3) target.delivery_notes = rest.slice(0, 500);
      }
    });
    // Lugar de entrega de la orden: la dirección de los renglones (si hay varias distintas, todas)
    const places = [...new Set(o.items!.map((it) => it.delivery_address).filter(Boolean))] as string[];
    if (places.length) o.delivery_place = places.join(" / ").slice(0, 500);
    const first = o.items![0];
    if (first?.delivery_term) {
      o.delivery_term_text = first.delivery_term;
      const days = /(\d+)/.exec(first.delivery_term);
      o.delivery_term_days = days ? days[1] : "";
    }
  }

  // ---- Conciliación de importes (OCR): cantidad × precio = total con los números disponibles
  //      (tabla de detalle, tabla de entrega, importe neto si hay un solo renglón)
  const entCodes = [...(S.entrega ?? "").matchAll(RE.catalog)];
  const sumOk = () => o.items!.every((it) => isValidDecimal(String(it.quantity)) && isValidDecimal(String(it.unit_price)) && isValidDecimal(String(it.total_amount))
    && !differs(String(it.total_amount), lineTotal(String(it.quantity), String(it.unit_price))));
  if (o.items!.length && !sumOk()) {
    o.items!.forEach((it, idx) => {
      const okNow = isValidDecimal(String(it.quantity)) && isValidDecimal(String(it.unit_price)) && isValidDecimal(String(it.total_amount))
        && !differs(String(it.total_amount), lineTotal(String(it.quantity), String(it.unit_price)));
      if (okNow) return;
      const ent = entCodes.find((m) => m[0] === it.bac_code) ?? entCodes[idx];
      const entQty = ent ? [...(S.entrega ?? "").slice((ent.index ?? 0) + ent[0].length).matchAll(RE.decimal)].slice(0, 1).map((a) => parseArNumber(a[0])) : [];
      const nums = [...(segNums[idx] ?? []), ...(idx === o.items!.length - 1 ? tailNums : [])];
      const Q = [...new Set([...entQty, ...nums].filter((v): v is string => !!v && Number(v) > 0))];
      const T = [...new Set([...nums, ...(o.items!.length === 1 ? [o.net_amount, o.total_amount].filter(Boolean) : [])].filter((v) => Number(v) > 0))];
      let best: { q: string; p: string; t: string } | null = null;
      const entQ = entQty.filter((v): v is string => !!v && Number(v) > 0);
      // primero con la cantidad de la tabla de entrega (evita invertir cantidad y precio)
      for (const pool of entQ.length ? [entQ, Q] : [Q]) {
        for (const t of [...T].sort((a, b) => Number(b) - Number(a))) {
          for (const q of pool) for (const p of nums) {
            if (p === t || q === t || Number(p) <= 0) continue;
            if (!differs(t, lineTotal(q, p))) { best = { q, p, t }; break; }
          }
          if (best) break;
        }
        if (best) break;
      }
      for (const t of best ? [] : T.sort((a, b) => Number(b) - Number(a))) {
        // precio = total / cantidad cuando el precio no se leyó bien
        for (const q of entQty.filter((v): v is string => !!v)) {
          const p = (Number(t) / Number(q)).toFixed(2);
          if (nums.includes(p) && !differs(t, lineTotal(q, p))) { best = { q, p, t }; break; }
        }
        if (best) break;
      }
      if (best) {
        it.quantity = best.q; it.unit_price = best.p; it.total_amount = best.t;
        for (const f of ["quantity", "unit_price", "total_amount"]) {
          const k = review.indexOf(`items.${idx}.${f}`);
          if (k >= 0) review.splice(k, 1);
        }
        warnings.push({ level: "info", path: `items.${idx}`, message: `Renglón ${it.line_number}: cantidad, precio y total se ajustaron para que cierren (${best.q} × ${best.p} = ${best.t}).` });
      }
    });
  }
  rebuildFromOcr(text, o, review, warnings);

  // Importe total mal leído (dígito de más) cuando los renglones cierran con el neto y no hay bonificación
  const itemsSum = o.items!.reduce((a, it) => a + (Number(it.total_amount) || 0), 0);
  if (o.net_amount && Math.abs(itemsSum - Number(o.net_amount)) <= 1 && (!Number(o.discount_amount) || o.discount_amount === "0.00")
      && o.total_amount && Math.abs(Number(o.total_amount) - Number(o.net_amount)) > 1) {
    warnings.push({ level: "info", path: "total_amount", message: `El importe total se leyó como ${o.total_amount}; se usó el neto ${o.net_amount}, que cierra con los renglones.` });
    o.total_amount = o.net_amount;
  }

  // ---- Autorizadores
  const autSec = S.autorizadores ?? "";
  for (const a of autSec.matchAll(/([A-ZÁÉÍÓÚÑ]{2,}(?:\s[A-ZÁÉÍÓÚÑ]{2,})+)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ][\wáéíóúñÁÉÍÓÚÑ ]*?)\s+(\d{1,2}\/\d{1,2}\/\d{4})/g)) {
    if (/NOMBRE AUTORIDAD/i.test(a[1])) continue;
    o.authorizers!.push({ nombre: clean(a[1]), cargo: clean(a[2]), fecha: parseArDate(a[3]) ?? "" });
  }

  // ---- Campos clave faltantes → revisión
  (["bac_number", "process_number", "customer_name", "issue_date", "total_amount"] as const).forEach((k) => {
    if (!o[k]) review.push(k);
  });
  if (o.awardee_cuit && !validCuit(o.awardee_cuit)) review.push("awardee_cuit");
  if (!o.items!.length) {
    warnings.push({ level: "error", path: "items", message: "No se encontraron renglones en el documento." });
    o.items = [emptyItem(1)];
    review.push("items");
  }

  return { order: o, review, warnings };
}

/**
 * OCR de varias páginas: renglones repetidos por el corte de página, renglones que sólo aparecen en
 * la tabla de entrega, columnas que quedan lejos de su renglón. Si los renglones no cierran con el
 * importe neto, se rearman: cada renglón (de detalle o de entrega) toma su cantidad y busca el primer
 * par precio/total que cierre después de su código; si queda uno solo sin resolver, se completa con
 * lo que falta para el neto. El resultado sólo se usa si la suma da exactamente el neto.
 */
function rebuildFromOcr(text: string, o: PurchaseOrderInput, review: string[], warnings: ExtractedOrder["warnings"]) {
  const target = o.net_amount || o.total_amount;
  const items = o.items ?? [];
  if (!target || !items.length) return;
  const ok = (it: { quantity: unknown; unit_price: unknown; total_amount: unknown }) =>
    isValidDecimal(String(it.quantity)) && isValidDecimal(String(it.unit_price)) && isValidDecimal(String(it.total_amount))
    && !differs(String(it.total_amount), lineTotal(String(it.quantity), String(it.unit_price)));
  const sumOf = (arr: { total_amount: unknown }[]) => arr.reduce((a, it) => a + (Number(it.total_amount) || 0), 0);
  const keys = new Set(items.map((it) => `${it.line_number}|${it.bac_code}`));
  if (items.every(ok) && Math.abs(sumOf(items) - Number(target)) <= 0.01 && keys.size === items.length) return;

  const entAt = text.search(/Detalle\s+de\s+entrega/i);
  const detAt = Math.max(0, text.search(/Detalle\s+del\s+documento/i));
  const pre = text.slice(detAt, entAt > detAt ? entAt : text.length);
  const ent = entAt > detAt ? text.slice(entAt) : "";
  const rows = (src: string) => [...src.matchAll(RE.catalog)].map((m, i, all) => {
    const lo = /(?:^|\s)(\d{1,4})\s+(\d{1,3})\s*$/.exec(src.slice(Math.max(0, (m.index ?? 0) - 40), m.index));
    const end = i + 1 < all.length ? (all[i + 1].index ?? src.length) : src.length;
    return { code: m[0], line: lo ? Number(lo[1]) : null, at: m.index ?? 0, seg: src.slice((m.index ?? 0) + m[0].length, end) };
  });
  const det = rows(pre), entr = rows(ent);
  const firstNum = (seg: string) => {
    const a = [...seg.matchAll(RE.decimal)][0];
    return a ? parseArNumber(a[0]) : null;
  };

  type Row = { line: number; code: string; at: number; qs: string[]; desc: string; entDesc: string };
  const list: Row[] = [];
  for (const r of [...det, ...entr.map((e) => ({ ...e, at: -1 }))]) {
    if (r.line == null) continue;
    let row = list.find((x) => x.line === r.line && x.code === r.code);
    if (!row) {
      const desc = clean(r.seg.split(/(?<![\d.,])\d[\d.]*,\d{2}/)[0].replace(/\s+/g, " ")).slice(0, 300);
      row = { line: r.line, code: r.code, at: r.at, qs: [], desc, entDesc: "" };
      list.push(row);
    }
    if (r.at < 0 && !row.entDesc) row.entDesc = clean(r.seg.split(/(?<![\d.,])\d[\d.]*,\d{2}/)[0].replace(/\s+/g, " ")).slice(0, 300);
    const q = firstNum(r.seg);
    // la cantidad de la tabla de entrega es la más confiable
    if (q && Number(q) > 0 && !row.qs.includes(q)) {
      if (r.at < 0) row.qs.unshift(q);
      else row.qs.push(q);
    }
  }
  if (!list.length) return;
  list.sort((a, b) => a.line - b.line);

  const pool = [...pre.matchAll(RE.decimal)].map((a) => ({ at: a.index ?? 0, v: parseArNumber(a[0]) }))
    .filter((n): n is { at: number; v: string } => !!n.v && Number(n.v) > 0);
  const used = new Set<number>();
  const rank = (r: Row, n: { at: number }) => (r.at < 0 ? n.at : (n.at < r.at ? 1e9 : 0) + n.at);
  const solve = (r: Row) => {
    const order = [...pool].sort((a, b) => rank(r, a) - rank(r, b));
    for (const q of r.qs) {
      for (let i = 0; i < order.length; i++) {
        const p = order[i];
        if (used.has(p.at)) continue;
        // el total va a continuación del precio (mismo renglón de la tabla)
        const t = order.slice(i + 1, i + 4).find((n) => !used.has(n.at) && n.at > p.at && !differs(n.v, lineTotal(q, p.v)));
        if (t) {
          used.add(p.at);
          used.add(t.at);
          return { q, p: p.v, t: t.v };
        }
      }
    }
    return null;
  };
  // primero los renglones ubicados en la tabla de detalle; después los que sólo figuran en la entrega
  const solved: ({ q: string; p: string; t: string } | null)[] = list.map(() => null);
  for (const pass of [true, false]) list.forEach((r, i) => { if ((r.at >= 0) === pass) solved[i] = solve(r); });
  const missing = solved.map((s, i) => (s ? -1 : i)).filter((i) => i >= 0);
  if (missing.length === 1) {
    const i = missing[0];
    const rest = Number(target) - solved.reduce((a, s) => a + (s ? Number(s.t) : 0), 0);
    for (const q of list[i].qs) {
      const p = (rest / Number(q)).toFixed(2);
      if (rest > 0 && pool.some((n) => n.v === p) && !differs(rest.toFixed(2), lineTotal(q, p))) {
        solved[i] = { q, p, t: rest.toFixed(2) };
        break;
      }
    }
  }
  if (solved.some((s) => !s)) return;
  const total = solved.reduce((a, s) => a + Number(s!.t), 0);
  if (Math.abs(total - Number(target)) > 0.01) return;

  o.items = list.map((r, i) => {
    const prev = items.find((it) => it.line_number === r.line && it.bac_code === r.code);
    const it = prev ? { ...prev } : { ...emptyItem(r.line), bac_code: r.code, description_original: r.desc };
    if (r.entDesc && (!it.description_original || /^(Especificaciones|Unidad|Cantidad|Precio|Rengl)/i.test(it.description_original))) it.description_original = r.entDesc;
    it.quantity = solved[i]!.q;
    it.unit_price = solved[i]!.p;
    it.total_amount = solved[i]!.t;
    return it;
  });
  for (let k = review.length - 1; k >= 0; k--) if (review[k].startsWith("items.")) review.splice(k, 1);
  o.items.forEach((it, i) => {
    if (!it.description_original) review.push(`items.${i}.description_original`);
  });
  for (let k = warnings.length - 1; k >= 0; k--) if (warnings[k].path?.startsWith("items")) warnings.splice(k, 1);
  warnings.push({ level: "info", path: "items", message: `Renglones rearmados desde la lectura de las páginas: ${o.items.length} renglones que suman el neto (${target}).` });
}

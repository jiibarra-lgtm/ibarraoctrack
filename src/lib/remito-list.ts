/**
 * Lee un listado pegado ("92x12 higiénico beige", "45 litros de lavandina y 60 bidones de detergente", "Detergente 5L: 60")
 * y lo convierte en renglones de remito. Sin IA: funciona siempre. La IA (si está) se usa encima para listas desprolijas.
 */
export type ListItem = { description: string; quantity: string; detail: string };
export type ParsedList = { items: ListItem[]; place: string | null; oc: string | null; notes: string | null };

const OC_RE = /\b\d{2,5}\s*-\s*\d{3,6}\s*-\s*OC\s*\d{2}\b/i;
const NUM = String.raw`\d+(?:[.,]\d+)?`;
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const clean = (s: string) => s.replace(/^[\s\-–•*·>]+|[\s\-–•*·.,;:]+$/g, "").replace(/\s{2,}/g, " ").trim();
const qty = (s: string) => s.replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");

/** Saca lo que no es producto: fechas "al 16/11", "restan", "pedido baar", numeración "1)". */
function strip(s: string) {
  return s
    .replace(/\b(al|hasta|para el|entrega)\s+\d{1,2}\/\d{1,2}(\/\d{2,4})?/gi, "")
    .replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, "")
    .replace(/^\s*(\d+[).]|[a-z][).])\s+/i, "")
    .replace(/\b(restan|faltan|quedan)\b\s*/gi, "");
}

function one(raw: string): ListItem | null {
  const s = clean(strip(raw));
  if (!s || !/[a-záéíóúñ]/i.test(s)) return null;
  let m: RegExpMatchArray | null;
  // "92x12 higiénico beige de 36" → 92 · detalle "x12"
  if ((m = s.match(new RegExp(`^(${NUM})\\s*[xX×]\\s*(${NUM}\\s*(?:lts?|l|litros?|kg|gr?|ml|mts?|m|u|un|unidades)?)\\s+(.+)$`, "i"))))
    return { quantity: qty(m[1]), description: cap(clean(m[3])), detail: `x ${m[2].replace(/\s+/g, " ").trim()}` };
  // "200 cajas de toalla", "2 jarras termica", "60 u. detergente"
  if ((m = s.match(new RegExp(`^(${NUM})\\s*(?:u\\.?|un\\.?|unid\\.?|unidades)?\\s+(.+)$`, "i"))))
    return { quantity: qty(m[1]), description: cap(clean(m[2])), detail: "" };
  // "Detergente 5L: 60", "Detergente x 60", "Detergente - 60 u"
  if ((m = s.match(new RegExp(`^(.+?)\\s*(?:[:=\\-–]|\\bx\\b|\\bcant\\.?)\\s*(${NUM})\\s*(?:u\\.?|un\\.?|unidades|cajas|bultos)?$`, "i"))))
    return { quantity: qty(m[2]), description: cap(clean(m[1])), detail: "" };
  // "Detergente 60" (número al final, si el producto no termina en medida tipo "5L")
  if ((m = s.match(new RegExp(`^(.+?[a-záéíóúñ.)])\\s+(${NUM})$`, "i"))))
    return { quantity: qty(m[2]), description: cap(clean(m[1])), detail: "" };
  return { quantity: "1", description: cap(s), detail: "" };
}

/** Separa un renglón con varios productos: "45 litros de lavandina y 60 bidones de detergente", "a - b - c". */
function split(line: string): string[] {
  return line
    .split(/\s*\.-\s*|\s+[-–]\s+|\s*;\s*|\s*\|\s*|,\s*(?=\d)|\s+y\s+(?=\d)|\s+\+\s+/)
    .map((x) => x.trim()).filter(Boolean);
}

export function parseList(text: string, placeNames: string[] = []): ParsedList {
  const oc = text.match(OC_RE)?.[0].replace(/\s+/g, "").toUpperCase() ?? null;
  const lines = text.replace(/\r/g, "").split("\n").map((l) => l.replace(OC_RE, "").replace(/\b(o\/c|oc|orden)\s*[:#]?\s*$/i, "").trim()).filter(Boolean);
  const items: ListItem[] = [];
  let place: string | null = null;
  const notes: string[] = [];
  for (const [i, line] of lines.entries()) {
    const hasNum = /\d/.test(line);
    // primer renglón sin cantidades: suele ser el lugar ("Hospital Pirovano")
    if (!hasNum && !place && (i === 0 || matchPlace(line, placeNames))) { place = line.replace(/[:\-–]+$/, "").trim(); continue; }
    if (/^(nota|obs|observaciones?|direcci[oó]n|domicilio)\s*:/i.test(line)) { notes.push(line); continue; }
    const parts = split(line);
    for (const part of parts) {
      // en un renglón con varios productos, lo que no tiene cantidad es una nota ("pedido baar")
      if (parts.length > 1 && !/\d/.test(part)) { notes.push(clean(part)); continue; }
      const it = one(part); if (it) items.push(it);
    }
  }
  return { items, place, oc, notes: notes.join(" · ") || null };
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/^\d+\s*-\s*/, "").replace(/\b(htal|hosp|hospital|h|gral|general|dr|de|del|la|el)\b\.?/g, " ").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/** Busca el lugar de la lista que más se parece a lo escrito ("pirovano" → "427 - HTAL. IGNACIO PIROVANO"). */
export function matchPlace(text: string, names: string[]): string | null {
  const t = norm(text);
  if (t.length < 3) return null;
  const words = t.split(" ").filter((w) => w.length >= 4);
  let best: { name: string; score: number } | null = null;
  for (const n of names) {
    const k = norm(n);
    if (!k) continue;
    const score = k === t ? 100 : k.includes(t) || t.includes(k) ? 80 : words.filter((w) => k.includes(w)).length * 30;
    if (score > (best?.score ?? 0)) best = { name: n, score };
  }
  return best && best.score >= 30 ? best.name : null;
}

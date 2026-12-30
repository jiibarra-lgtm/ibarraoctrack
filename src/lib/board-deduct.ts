import type { DeliveryLine } from "@/lib/delivery-items";

/**
 * Remito hecho desde una entrega de "Para llevar": descuenta lo que sale en el remito de lo que falta llevar.
 * Ej.: faltan 2000 toallas, remito por 110 → quedan 1890. Los renglones que llegan a 0 se sacan.
 */
const STOP = new Set(["de", "del", "con", "para", "por", "los", "las", "una", "uno", "tipo", "marca", "color", "unidad", "unidades", "caja", "cajas", "bulto", "bultos", "pack", "paquete", "paquetes", "presentacion", "x"]);
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export function productTokens(s: string) {
  return fold(s).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w));
}
/** Parecido entre dos nombres de producto (0 a 1): palabras en común sobre el nombre más corto. Tolera plural/singular. */
export function productScore(a: string, b: string) {
  const ta = [...new Set(productTokens(a))], tb = [...new Set(productTokens(b))];
  if (!ta.length || !tb.length) return 0;
  const same = (x: string, y: string) => x === y || (x.length >= 4 && y.length >= 4 && (x.startsWith(y) || y.startsWith(x)));
  const hits = ta.filter((x) => tb.some((y) => same(x, y))).length;
  return hits / Math.min(ta.length, tb.length);
}

export type DeductResult = { lines: DeliveryLine[]; matched: { product: string; before: number; minus: number; after: number }[]; unmatched: string[] };

export function deductFromBoard(board: DeliveryLine[], remito: { description: string; quantity: number }[]): DeductResult {
  const lines = board.map((l) => ({ ...l }));
  const used = new Set<number>();
  const matched: DeductResult["matched"] = [];
  const unmatched: string[] = [];
  const withQty = lines.map((l, i) => ({ l, i })).filter((x) => x.l.qty !== null && x.l.qty > 0);
  for (const r of remito) {
    if (!(r.quantity > 0)) continue;
    let best = -1, bestScore = 0;
    for (const { l, i } of withQty) {
      if (used.has(i)) continue;
      const sc = productScore(l.product, r.description);
      if (sc > bestScore) { best = i; bestScore = sc; }
    }
    // Si la entrega tiene un solo producto y el remito también, van juntos aunque los nombres no coincidan
    if (bestScore < 0.5 && withQty.length === 1 && remito.filter((x) => x.quantity > 0).length === 1 && !used.has(withQty[0].i)) { best = withQty[0].i; bestScore = 1; }
    if (best < 0 || bestScore < 0.5) { unmatched.push(r.description); continue; }
    used.add(best);
    const l = lines[best];
    const before = l.qty ?? 0;
    const after = Math.max(0, Math.round((before - r.quantity) * 1000) / 1000);
    l.qty = after;
    matched.push({ product: l.product, before, minus: r.quantity, after });
  }
  return { lines: lines.filter((l) => l.qty === null || l.qty > 0), matched, unmatched };
}

/** Vuelve a escribir el texto de la entrega a partir de los renglones (mismo formato que se carga a mano). */
export function linesToNote(lines: DeliveryLine[]) {
  // Sin separador de miles: "1890", no "1.890" (si no, al volver a leer el texto queda 1,89)
  const qty = (l: DeliveryLine) => (l.qty === null ? "" : [String(l.qty).replace(".", ","), l.unit, l.pack].filter(Boolean).join(" "));
  return lines.map((l) => [qty(l), l.product, l.note && /^al \d/.test(l.note) ? l.note : ""].filter(Boolean).join(" ")).join(" - ");
}

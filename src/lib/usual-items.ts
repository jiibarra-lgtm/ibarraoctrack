/** Lo que se le suele llevar a un lugar: misma lógica en el servidor (agrupar) y en el formulario (comparar con la OC). */
export type UsualItem = { description: string; quantity: number; times: number; last: string };

const STOP = new Set("de del la el los las x por para con sin en y o u un una unid unidad unidades caja cajas paquete paq bulto".split(" "));
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export function itemWords(desc: string) {
  return fold(desc).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 2 && !STOP.has(w));
}
export const itemKey = (desc: string) => [...new Set(itemWords(desc))].sort().join(" ");

/** Parecido entre dos descripciones (0 a 1): proporción de palabras en común. */
export function similarity(a: string, b: string) {
  const A = new Set(itemWords(a)), B = new Set(itemWords(b));
  if (!A.size || !B.size) return 0;
  let n = 0;
  A.forEach((w) => { if (B.has(w)) n++; });
  return n / Math.min(A.size, B.size) * (n / Math.max(A.size, B.size)) ** 0.25;
}

export function bestUsual(desc: string, list: UsualItem[]) {
  let best: UsualItem | null = null, score = 0;
  for (const u of list) { const s = similarity(desc, u.description); if (s > score) { score = s; best = u; } }
  return score >= 0.6 ? best : null;
}

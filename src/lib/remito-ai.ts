import "server-only";
import { parseList, type ParsedList } from "@/lib/remito-list";

/**
 * Lee un listado pegado con IA (Cloudflare Workers AI, la misma cuenta del estudio de fotos; cupo gratis diario).
 * Si no hay IA o falla, se usa el lector propio. Nunca inventa: lo que no está en el texto queda vacío.
 */
const model = () => process.env.CLOUDFLARE_TEXT_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const listAiReady = () => !!(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_AI_TOKEN);

const SYSTEM = `Sos un asistente que arma remitos de entrega para un distribuidor de artículos de limpieza y papel en Buenos Aires.
Te pegan un listado (de WhatsApp, un mail, una nota). Devolvé SOLO un JSON con esta forma:
{"place": string|null, "oc": string|null, "notes": string|null, "items": [{"quantity": string, "description": string, "detail": string}]}
Reglas:
- "place": el hospital, organismo o cliente al que va (si aparece). Si no aparece, null.
- "oc": número de orden de compra con formato 123-12345-OC26 si aparece; si no, null.
- Un item por producto. "quantity" es la cantidad de bultos/unidades que se entregan, como número (usá punto decimal).
- Notación "92x12 higiénico": quantity "92", detail "x 12" (unidades por bulto). "15x5 detergente": quantity "15", detail "x 5 L".
- "description": el producto con la primera letra en mayúscula, sin la cantidad. Corregí errores de tipeo obvios (higienico → higiénico).
- "detail": presentación, medida, marca o color si están; si no, "".
- Fechas, "restan", "faltan", "pedido de X" y comentarios van a "notes", no como productos.
- Si es una factura, remito o presupuesto (tiene columnas Descripción / Cantidad / Precio): un item por renglón de la tabla, "description" es la descripción completa tal cual (con medidas como 1/2, 5/8, 6MM), "quantity" es la columna Cantidad (2,18 → "2.18"; 4,00 → "4"). Ignorá precios, totales, IVA, CUIT, direcciones, teléfonos y datos del emisor; "place" es el cliente/destinatario sólo si aparece como tal.
- No inventes productos ni cantidades. Si un producto no tiene cantidad, quantity "1".`;

export async function readListWithAi(text: string, placeNames: string[]): Promise<ParsedList & { source: "ia" | "lector" }> {
  const base = parseList(text, placeNames);
  // factura con tabla: el lector propio ya saca producto y cantidad exactos, la IA no suma
  const { parseInvoice } = await import("@/lib/remito-list");
  if (parseInvoice(text)) return { ...base, source: "lector" };
  if (!listAiReady() || text.trim().length < 3) return { ...base, source: "lector" };
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 25_000);
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/run/${model()}`, {
      method: "POST", cache: "no-store", signal: ctrl.signal,
      headers: { authorization: `Bearer ${process.env.CLOUDFLARE_AI_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "system", content: SYSTEM }, { role: "user", content: text.slice(0, 6000) }],
        max_tokens: 2000, temperature: 0,
        response_format: { type: "json_object" },
      }),
    });
    clearTimeout(t);
    const j = await r.json().catch(() => null) as { success?: boolean; result?: { response?: unknown } } | null;
    if (!r.ok || !j?.success) return { ...base, source: "lector" };
    const resp = j.result?.response;
    const data = (typeof resp === "string" ? JSON.parse(resp.slice(resp.indexOf("{"), resp.lastIndexOf("}") + 1)) : resp) as Partial<ParsedList> | null;
    const items = (Array.isArray(data?.items) ? data!.items : [])
      .map((x) => ({ quantity: String(x?.quantity ?? "1").replace(",", ".").replace(/[^\d.]/g, "") || "1", description: String(x?.description ?? "").trim().slice(0, 200), detail: String(x?.detail ?? "").trim().slice(0, 120) }))
      .filter((x) => x.description);
    // si la IA leyó menos productos que el lector propio, gana el lector (la IA a veces junta renglones)
    if (!items.length || items.length < base.items.length) return { ...base, source: "lector" };
    const oc = typeof data?.oc === "string" && /\d+-\d+-OC\d{2}/i.test(data.oc) ? data.oc.toUpperCase().replace(/\s+/g, "") : base.oc;
    return { items, place: (typeof data?.place === "string" && data.place.trim()) || base.place, oc, notes: (typeof data?.notes === "string" && data.notes.trim()) || base.notes, source: "ia" };
  } catch {
    return { ...base, source: "lector" };
  }
}

/**
 * Lee el texto de una foto (factura, remito, nota escrita) con el modelo de visión de Cloudflare.
 * Devuelve el texto tal cual, renglón por renglón; null si no hay IA o no se pudo.
 */
export async function imageToText(bytes: Uint8Array): Promise<string | null> {
  if (!listAiReady()) return null;
  const model = process.env.CLOUDFLARE_VISION_MODEL || "@cf/meta/llama-3.2-11b-vision-instruct";
  const url = `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/run/${model}`;
  const headers = { authorization: `Bearer ${process.env.CLOUDFLARE_AI_TOKEN}`, "content-type": "application/json" };
  const ask = () => fetch(url, {
    method: "POST", cache: "no-store", headers,
    body: JSON.stringify({
      messages: [
        { role: "system", content: "Transcribí el texto de la imagen tal cual, renglón por renglón. En tablas, un renglón por fila con las columnas separadas por espacios. No resumas ni agregues nada." },
        { role: "user", content: "Transcribí todo el texto de esta imagen." },
      ],
      image: Array.from(bytes), max_tokens: 2500, temperature: 0,
    }),
  });
  try {
    let r = await ask();
    let j = await r.json().catch(() => null) as { success?: boolean; result?: { response?: string }; errors?: { message?: string }[] } | null;
    // la primera vez Cloudflare pide aceptar la licencia del modelo
    if (!j?.success && JSON.stringify(j?.errors ?? "").toLowerCase().includes("agree")) {
      await fetch(url, { method: "POST", cache: "no-store", headers, body: JSON.stringify({ prompt: "agree" }) }).catch(() => null);
      r = await ask();
      j = await r.json().catch(() => null) as typeof j;
    }
    const t = j?.success ? String(j.result?.response ?? "").trim() : "";
    return t.length > 3 ? t : null;
  } catch { return null; }
}

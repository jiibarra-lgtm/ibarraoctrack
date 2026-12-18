import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes, createHash } from "node:crypto";
import { requireOrg } from "@/lib/session";

export const runtime = "nodejs";

/**
 * Baja el programa de impresión de etiquetas para Windows (7 en adelante) con la dirección de la app y un token
 * de impresora nuevo pegados al final. Cada descarga invalida la anterior.
 * El programa está en tools/etiquetas-agente (Go 1.21 con el arreglo para Windows 7).
 */
export async function GET(req: Request) {
  const s = await requireOrg();
  if (s.org.role !== "admin") return NextResponse.json({ error: "Sólo un administrador puede bajar el programa" }, { status: 403 });
  const exe = await readFile(path.join(process.cwd(), "tools/etiquetas-agente/dist/etiquetas-ml.exe")).catch(() => null);
  if (!exe) return NextResponse.json({ error: "El programa no está disponible" }, { status: 500 });
  const token = randomBytes(32).toString("hex");
  const { error } = await s.supabase.rpc("ml_printer_set", { p_org: s.org.org_id, p_hash: createHash("sha256").update(token, "utf8").digest("hex") });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const host = new URL(req.url).host;
  const base = host.includes("localhost") ? "https://ibarraoctrack.vercel.app" : `https://${host}`;
  const tail = Buffer.from(`\n#ETIQUETASML#${JSON.stringify({ base, token })}`, "utf8");
  return new NextResponse(Buffer.concat([exe, tail]), {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="Instalar etiquetas ML.exe"`,
      "cache-control": "no-store",
    },
  });
}

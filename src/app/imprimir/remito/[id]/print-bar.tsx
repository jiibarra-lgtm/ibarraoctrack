"use client";
import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { remitoAction } from "@/app/(app)/remitos/actions";

/** Barra superior (no sale impresa). Registra cada impresión en el historial de cada remito. */
export function PrintBar({ ids, label, back, copies }: { ids: string[]; label: string; back: string; copies: 1 | 2 }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const print = React.useCallback(() => {
    for (const id of ids) void remitoAction(id, "impreso");
    window.print();
  }, [ids]);
  const done = React.useRef(false);
  React.useEffect(() => {
    if (done.current) return;
    done.current = true;
    setTimeout(print, 700 + ids.length * 150); // espera a que carguen logo y marca de agua
  }, [print, ids.length]);
  const setCopies = (n: 1 | 2) => {
    const q = new URLSearchParams(sp.toString());
    if (n === 2) q.delete("copias"); else q.set("copias", "1");
    router.replace(`${path}${q.size ? `?${q}` : ""}`);
  };
  return (
    <div className="no-print fixed inset-x-0 top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-black/10 bg-white/90 px-4 py-3 backdrop-blur">
      <a href={back} className="inline-flex items-center gap-1.5 text-sm text-neutral-600 hover:text-black"><ArrowLeft className="size-4" /> Volver</a>
      <span className="font-mono text-sm font-semibold">{label}</span>
      <div className="flex items-center gap-2">
        <div className="flex rounded-full bg-neutral-100 p-0.5 text-xs font-medium">
          {([2, 1] as const).map((n) => (
            <button key={n} onClick={() => setCopies(n)} className={`rounded-full px-3 py-1.5 ${copies === n ? "bg-white shadow-sm" : "text-neutral-500"}`}>{n === 2 ? "Original + duplicado" : "Una copia"}</button>
          ))}
        </div>
        <button onClick={print} className="inline-flex items-center gap-2 rounded-full bg-black px-4 py-2 text-sm font-medium text-white"><Printer className="size-4" /> Imprimir / Guardar PDF</button>
      </div>
    </div>
  );
}

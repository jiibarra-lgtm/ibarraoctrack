import { RemitoSheet } from "@/components/remito/remito-sheet";
import type { loadRemito } from "@/lib/remito-load";

type Loaded = NonNullable<Awaited<ReturnType<typeof loadRemito>>>;

/** Una o varias hojas listas para imprimir, cada remito en original + duplicado (o una sola copia). */
export function PrintSheets({ list, copies }: { list: Loaded[]; copies: 1 | 2 }) {
  const kinds = copies === 2 ? (["ORIGINAL", "DUPLICADO"] as const) : ([null] as const);
  return (
    <div className="remito-print-root">
      <style>{`
        @page { size: letter; margin: 0; }
        html, body { background: #e9ece9 !important; }
        .remito-print-root { min-height: 100vh; padding: 72px 0 40px; display: flex; flex-direction: column; align-items: center; gap: 28px; }
        .remito-print-root .remito-sheet { box-shadow: 0 10px 40px rgba(0,0,0,.15); }
        @media print {
          html, body { background: #fff !important; }
          .remito-print-root { padding: 0; display: block; min-height: 0; }
          .remito-print-root .remito-sheet { box-shadow: none; break-after: page; page-break-after: always; }
          .remito-print-root .remito-sheet:last-child { break-after: auto; page-break-after: auto; }
          .no-print { display: none !important; }
        }
      `}</style>
      {list.flatMap((d) => kinds.map((k) => (
        <RemitoSheet key={`${d.row.id}-${k}`} copy={k} data={d.sheet} qrSvg={d.qrSvg} qrCaption={d.qrCaption} barcodeSvg={d.barcodeSvg} />
      )))}
    </div>
  );
}

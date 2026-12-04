"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Percent, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { Input } from "@/components/ui/primitives";
import { formatDate, formatMoney } from "@/lib/format";
import { safeAction } from "@/lib/safe-action";
import { cn } from "@/lib/utils";
import { bumpPrices, savePriceItem } from "../actions";

export type PriceItem = { id: string; name: string; brand: string | null; presentation: string | null; unit: string | null; rubro: string | null; price: number | null; cost: number | null; active: boolean; updated_at: string };
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(/\./g, "").replace(",", ".")));

export function PriceList({ items, canEdit }: { items: PriceItem[]; canEdit: boolean }) {
  const [q, setQ] = React.useState("");
  const [rubro, setRubro] = React.useState("");
  const [only, setOnly] = React.useState<"todos" | "con" | "sin">("todos");
  const [edit, setEdit] = React.useState<PriceItem | "new" | null>(null);
  const rubros = [...new Set(items.map((i) => i.rubro).filter(Boolean))].sort() as string[];
  const t = fold(q.trim());
  const shown = items.filter((i) => (!rubro || i.rubro === rubro) && (only === "todos" || (only === "con" ? i.price !== null : i.price === null)) && (!t || fold(`${i.name} ${i.brand ?? ""} ${i.presentation ?? ""}`).includes(t)));
  return (
    <>
      <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar producto, marca o presentación" className="h-10 pl-9" />
        </div>
        <select value={rubro} onChange={(e) => setRubro(e.target.value)} className="h-10 rounded-xl border border-card-border bg-field px-3 text-sm">
          <option value="">Todos los rubros</option>{rubros.map((r) => <option key={r}>{r}</option>)}
        </select>
        <select value={only} onChange={(e) => setOnly(e.target.value as typeof only)} className="h-10 rounded-xl border border-card-border bg-field px-3 text-sm">
          <option value="todos">Con y sin precio</option><option value="con">Con precio</option><option value="sin">Sin precio</option>
        </select>
        {canEdit && <Button onClick={() => setEdit("new")}><Plus /> Producto</Button>}
      </div>
      {canEdit && <Bump rubro={rubro} />}
      <p className="mb-2 text-xs text-fg-subtle">{shown.length} de {items.length} productos · {items.filter((i) => i.price === null).length} sin precio</p>
      <div className="overflow-hidden rounded-2xl border border-card-border bg-surface">
        <ul className="divide-y divide-border">
          {shown.slice(0, 400).map((i) => {
            const m = i.price && i.cost !== null ? (i.price - i.cost) / i.price : null;
            return (
              <li key={i.id} className={cn("flex items-center gap-3 px-4 py-2.5 sm:px-5", !i.active && "opacity-50")}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{i.name}</span>
                  <span className="block truncate text-xs text-fg-subtle">{[i.brand, i.presentation, i.unit, i.rubro].filter(Boolean).join(" · ") || "—"}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-sm font-semibold tabular-nums">{i.price !== null ? formatMoney(i.price) : <span className="font-normal text-warn">sin precio</span>}</span>
                  <span className="block text-[11px] text-fg-subtle tabular-nums">{i.cost !== null ? `costo ${formatMoney(i.cost)}${m !== null ? ` · ${Math.round(m * 100)}%` : ""}` : `act. ${formatDate(i.updated_at.slice(0, 10))}`}</span>
                </span>
                {canEdit && <button type="button" onClick={() => setEdit(i)} aria-label="Cambiar" className="grid size-9 place-items-center rounded-lg text-fg-subtle hover:bg-field hover:text-fg"><Pencil className="size-4" /></button>}
              </li>
            );
          })}
        </ul>
        {shown.length > 400 && <p className="border-t border-border px-5 py-3 text-xs text-fg-subtle">Mostrando 400. Buscá para encontrar el resto.</p>}
      </div>
      {edit && <EditDialog key={edit === "new" ? "new" : edit.id} item={edit === "new" ? null : edit} rubros={rubros} onClose={() => setEdit(null)} />}
    </>
  );
}

function EditDialog({ item, rubros, onClose }: { item: PriceItem | null; rubros: string[]; onClose: () => void }) {
  const router = useRouter();
  const [f, setF] = React.useState({ name: item?.name ?? "", brand: item?.brand ?? "", presentation: item?.presentation ?? "", unit: item?.unit ?? "", rubro: item?.rubro ?? "", price: item?.price !== null && item?.price !== undefined ? String(item.price).replace(".", ",") : "", cost: item?.cost !== null && item?.cost !== undefined ? String(item.cost).replace(".", ",") : "", active: item?.active ?? true });
  const [busy, setBusy] = React.useState(false);
  const save = async () => {
    setBusy(true);
    const r = await safeAction(() => savePriceItem({ id: item?.id ?? null, ...f, price: num(f.price), cost: num(f.cost) }));
    setBusy(false);
    if (!r.ok) { if (r.error) toast.error(r.error); return; }
    toast.success("Guardado"); onClose(); router.refresh();
  };
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent title={item ? "Cambiar producto" : "Producto nuevo"}>
        <div className="grid gap-3 sm:grid-cols-2">
          <L label="Nombre" className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></L>
          <L label="Marca"><Input value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} /></L>
          <L label="Presentación"><Input value={f.presentation} onChange={(e) => setF({ ...f, presentation: e.target.value })} placeholder="Bidón x 5 L" /></L>
          <L label="Unidad de venta"><Input value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} placeholder="Unidad, caja, pack" /></L>
          <L label="Rubro"><Input value={f.rubro} onChange={(e) => setF({ ...f, rubro: e.target.value })} list="rubros" /></L>
          <L label="Precio de venta (sin IVA)"><Input value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} inputMode="decimal" className="text-right" /></L>
          <L label="Costo (sin IVA, no se muestra)"><Input value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} inputMode="decimal" className="text-right" /></L>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Activo (aparece al cotizar)</label>
        </div>
        <datalist id="rubros">{rubros.map((r) => <option key={r} value={r} />)}</datalist>
        <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button loading={busy} disabled={!f.name.trim()} onClick={save}>Guardar</Button></div>
      </DialogContent>
    </Dialog>
  );
}

function L({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return <label className={cn("grid gap-1 text-xs font-medium text-fg-muted", className)}>{label}{children}</label>;
}

function Bump({ rubro }: { rubro: string }) {
  const router = useRouter();
  const [v, setV] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-card-border bg-surface px-3 py-2 text-sm">
      <Percent className="size-4 text-fg-subtle" />
      <span className="text-fg-muted">Actualizar precios {rubro ? `de ${rubro}` : "de todos"}:</span>
      <Input value={v} onChange={(e) => setV(e.target.value)} placeholder="+8" className="h-8 w-20 text-right" inputMode="decimal" />
      <span className="text-fg-muted">%</span>
      <Button size="sm" variant="secondary" loading={busy} onClick={async () => {
        const p = Number(v.replace(",", "."));
        if (!Number.isFinite(p) || p === 0) return toast.error("Poné un porcentaje, ej. 8 o -5");
        setBusy(true);
        const r = await safeAction(() => bumpPrices(p, rubro || null));
        setBusy(false);
        if (!r.ok) { if (r.error) toast.error(r.error); return; }
        toast.success(`${(r as { n: number }).n} precios actualizados ${p > 0 ? "+" : ""}${p}%`); setV(""); router.refresh();
      }}>Aplicar</Button>
    </div>
  );
}

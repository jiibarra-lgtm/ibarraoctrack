"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, Loader2, MapPin, Pencil, Plus, Search, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlays";
import { Badge, Input } from "@/components/ui/primitives";
import { formatDate } from "@/lib/format";
import { safeAction } from "@/lib/safe-action";
import { CopyButton } from "@/components/copy-button";
import { RemindMeButton } from "@/components/reminders";
import { cn } from "@/lib/utils";
import { lineQty, type DeliveryLine } from "@/lib/delivery-items";
import { addOrderToBoard, deleteBoardItem, lookupOrderForBoard, saveBoardItem, setBoardStatus, suggestOrders, type OrderSuggestion } from "./actions";

export type BoardOrder = { id: string; number: string; customer: string | null; delivered_pct: number | null; status: string; due_date: string | null };
export type BoardItem = {
  id: string; place: string; address: string | null; note: string | null; oc_text: string | null; oc_refs: string[];
  status: "pendiente" | "entregado"; delivered_on: string | null; orders: BoardOrder[]; items?: DeliveryLine[] | null;
  missing?: { number: string; in_bac: boolean }[];
};

const todayAr = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const mapsUrl = (a: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${a}, CABA`)}`;

function OrderChips({ item }: { item: BoardItem }) {
  const missing = item.missing ?? [];
  if (!item.orders.length && !item.oc_text) return <span className="text-xs text-fg-subtle">Sin número de OC</span>;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {item.orders.map((o) => {
        const pct = Math.round(Number(o.delivered_pct ?? 0));
        return (
          <span key={o.id} className="inline-flex items-center gap-1">
            <Link href={`/ordenes/${o.id}?tab=entregas`} title={o.customer ?? undefined}>
              <Badge tone={pct >= 100 ? "accent" : pct > 0 ? "info" : "neutral"}>OC {o.number} · {pct}% entregado</Badge>
            </Link>
            <CopyButton text={o.number} />
          </span>
        );
      })}
      {missing.map((m) => (
        <span key={m.number} className="inline-flex items-center gap-1"><Link href={m.in_bac ? `/bac?f=todas&q=${encodeURIComponent(m.number)}` : "/ordenes/importar"}
          title={m.in_bac ? "Llegó el aviso del BAC pero falta importar el PDF de la OC" : "Esta OC no está cargada: subí el PDF de la orden"}>
          <Badge tone="danger">OC {m.number} · falta el documento de la OC{m.in_bac ? " (está en Órdenes BAC)" : ""}</Badge>
        </Link><CopyButton text={m.number} /></span>
      ))}
      {!item.oc_refs.length && item.oc_text && <span className="text-xs text-fg-subtle">OC {item.oc_text}</span>}
    </div>
  );
}

export function BoardCard({ item, canEdit }: { item: BoardItem; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [confirmDel, setConfirmDel] = React.useState(false);
  const [date, setDate] = React.useState(todayAr());
  const run = async (k: string, fn: () => Promise<{ ok: true } | { ok: false; error: string }>, okMsg: string) => {
    setBusy(k);
    const r = await safeAction(fn);
    setBusy(null);
    if (!r.ok) { if (r.error) toast.error(r.error); return; }
    toast.success(okMsg);
    router.refresh();
  };
  const pending = item.status === "pendiente";
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:px-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium">{item.place}</p>
          {item.address && (
            <a href={mapsUrl(item.address)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-fg-subtle hover:text-fg">
              <MapPin className="size-3" /> {item.address}
            </a>
          )}
        </div>
        {!pending && item.delivered_on && <Badge tone="accent">Entregado {formatDate(item.delivered_on)}</Badge>}
      </div>
      {item.items?.length ? <ItemLines lines={item.items} /> : item.note && <p className="whitespace-pre-line text-sm">{item.note}</p>}
      <OrderChips item={item} />
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          {pending ? (
            <>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-8 w-36 text-xs" aria-label="Fecha de entrega" />
              <Button size="sm" loading={busy === "ok"} onClick={() => run("ok", () => setBoardStatus(item.id, "entregado", date), "Marcado como entregado")}>{busy !== "ok" && <Check />} Entregado</Button>
            </>
          ) : (
            <Button size="sm" variant="ghost" loading={busy === "undo"} onClick={() => run("undo", () => setBoardStatus(item.id, "pendiente"), "Volvió a pendientes")}>{busy !== "undo" && <Undo2 />} Volver a pendiente</Button>
          )}
          {pending && <RemindMeButton variant="ghost" title={`Llevar a ${item.place}`} notes={item.note ?? undefined}
            link={{ board_id: item.id, order_id: item.orders[0]?.id ?? null, link_path: item.orders[0] ? `/ordenes/${item.orders[0].id}?tab=entregas` : "/entregas/pendientes", link_label: `Entrega: ${item.place}${item.oc_text ? ` · OC ${item.oc_text}` : ""}` }} />}
          <ItemDialog item={item} trigger={<Button size="sm" variant="ghost"><Pencil /> Editar</Button>} />
          {confirmDel ? (
            <span className="flex items-center gap-1 text-xs">
              ¿Borrar?
              <Button size="sm" variant="ghost" className="text-danger" loading={busy === "del"} onClick={() => run("del", () => deleteBoardItem(item.id), "Borrado")}>Sí, borrar</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmDel(false)}>No</Button>
            </span>
          ) : <Button size="sm" variant="ghost" className="text-fg-subtle" onClick={() => setConfirmDel(true)}><Trash2 /></Button>}
        </div>
      )}
    </li>
  );
}

/** Productos de la entrega, uno por renglón. */
function ItemLines({ lines, muted }: { lines: DeliveryLine[]; muted?: boolean }) {
  return (
    <ul className={cn("divide-y divide-border overflow-hidden rounded-lg border border-border text-sm", muted && "text-xs")}>
      {lines.map((l, i) => (
        <li key={i} className="flex items-baseline gap-3 px-3 py-1.5">
          <span className="w-24 shrink-0 text-right font-medium tabular-nums">{lineQty(l) || "—"}</span>
          <span className="min-w-0 flex-1">{l.product}</span>
          {l.note && <span className="shrink-0 text-xs text-fg-subtle">{l.note}</span>}
        </li>
      ))}
    </ul>
  );
}

type EditRow = { key: string; qty: string; product: string };
const rid = () => Math.random().toString(36).slice(2, 9);
const rowsFrom = (item?: BoardItem): EditRow[] => {
  if (item?.items?.length) return item.items.map((l) => ({ key: rid(), qty: lineQty(l), product: [l.product, l.note].filter(Boolean).join(" ") }));
  if (item?.note?.trim()) return [{ key: rid(), qty: "", product: item.note.trim() }];
  return [{ key: rid(), qty: "", product: "" }];
};

/**
 * Cambiar o crear una entrega: a dónde, qué llevar (un producto por renglón, con su cantidad) y la OC.
 * Letra y botones grandes, sin abreviaturas.
 */
export function ItemDialog({ item, trigger, open: openProp, onOpenChange }: { item?: BoardItem; trigger?: React.ReactNode; open?: boolean; onOpenChange?: (v: boolean) => void }) {
  const router = useRouter();
  const [openState, setOpenState] = React.useState(false);
  const open = openProp ?? openState;
  const [f, setF] = React.useState({ place: item?.place ?? "", address: item?.address ?? "", oc_text: item?.oc_text ?? "" });
  const [rows, setRows] = React.useState<EditRow[]>(() => rowsFrom(item));
  const [busy, setBusy] = React.useState<string | null>(null);
  const [askDel, setAskDel] = React.useState(false);
  const setOpen = (v: boolean) => {
    setOpenState(v); onOpenChange?.(v);
    if (v) { setF({ place: item?.place ?? "", address: item?.address ?? "", oc_text: item?.oc_text ?? "" }); setRows(rowsFrom(item)); setAskDel(false); setFound(null); setSugs([]); }
  };
  const setRow = (key: string, k: "qty" | "product", v: string) => setRows((r) => r.map((x) => (x.key === key ? { ...x, [k]: v } : x)));
  // Con el número de OC completa a dónde va, la dirección y los productos que faltan entregar (todo se puede cambiar después)
  const [looking, setLooking] = React.useState(false);
  const [found, setFound] = React.useState<string | null>(null);
  const [sugs, setSugs] = React.useState<OrderSuggestion[]>([]);
  const [hl, setHl] = React.useState(0);
  const sugTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const askSugs = (v: string) => {
    if (sugTimer.current) clearTimeout(sugTimer.current);
    const q = v.trim();
    if (q.length < 2 || /^\d{1,5}-\d{1,7}-OC\d{2}$/i.test(q)) { setSugs([]); return; }
    sugTimer.current = setTimeout(async () => {
      const r = await suggestOrders(q).catch(() => []);
      setSugs(r); setHl(0);
    }, 200);
  };
  const pick = (n: string) => { setSugs([]); setF((cur) => ({ ...cur, oc_text: n })); void lookup(n); };
  const lookup = async (value: string) => {
    const oc = value.trim().toUpperCase().replace(/\s+/g, "");
    if (!/^\d{1,5}-\d{1,7}-OC\d{2}$/.test(oc) || oc === found) return;
    setLooking(true);
    const r = await safeAction(() => lookupOrderForBoard(oc));
    setLooking(false);
    if (!r.ok) { if (r.error) toast.error(r.error); return; }
    setFound(r.number);
    const empty = rows.every((x) => !x.qty.trim() && !x.product.trim());
    setF((cur) => ({ place: cur.place.trim() && item ? cur.place : r.place || cur.place, address: cur.address.trim() && item ? cur.address : r.address || cur.address, oc_text: r.number }));
    if (!item || empty) setRows(r.lines.length ? r.lines.map((l) => ({ key: rid(), qty: l.qty, product: l.product })) : [{ key: rid(), qty: "", product: "" }]);
    toast.success(r.allDelivered ? `OC ${r.number}: ya figura todo entregado; te puse las cantidades totales` : `OC ${r.number} cargada: revisá y cambiá lo que haga falta`);
  };
  const note = rows.filter((r) => r.product.trim() || r.qty.trim()).map((r) => `${r.qty.trim()} ${r.product.trim()}`.trim()).join(" - ");
  const save = async () => {
    setBusy("save");
    const r = await safeAction(() => saveBoardItem({ id: item?.id ?? "", ...f, note }));
    setBusy(null);
    if (!r.ok) { if (r.error) toast.error(r.error); return; }
    toast.success(item ? "Cambios guardados" : "Entrega agregada a Para llevar");
    setOpen(false);
    router.refresh();
  };
  const del = async () => {
    if (!item) return;
    setBusy("del");
    const r = await safeAction(() => deleteBoardItem(item.id));
    setBusy(null);
    if (!r.ok) { if (r.error) toast.error(r.error); return; }
    toast.success("Entrega borrada");
    setOpen(false);
    router.refresh();
  };
  const lbl = "grid gap-1.5 text-[15px] font-semibold text-fg";
  const big = "h-12 text-base";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent title={item ? "Cambiar esta entrega" : "Nueva entrega"} className="max-h-[84vh] max-w-xl overflow-y-auto">
        <div className="grid gap-5">
          <label className={lbl}>Número de orden de compra <span className="text-xs font-normal text-fg-muted">(ponelo y se completa todo solo)</span>
            <div className="relative">
              <Input value={f.oc_text} onChange={(e) => { const v = e.target.value; setF({ ...f, oc_text: v }); askSugs(v); if (/^\s*\d{1,5}-\d{1,7}-OC\d{2}\s*$/i.test(v)) void lookup(v); }}
                onBlur={(e) => { const v = e.target.value; setTimeout(() => setSugs([]), 150); void lookup(v); }}
                onKeyDown={(e) => {
                  if (sugs.length && e.key === "ArrowDown") { e.preventDefault(); setHl((h) => Math.min(h + 1, sugs.length - 1)); }
                  else if (sugs.length && e.key === "ArrowUp") { e.preventDefault(); setHl((h) => Math.max(h - 1, 0)); }
                  else if (e.key === "Escape" && sugs.length) { e.preventDefault(); e.stopPropagation(); setSugs([]); }
                  else if (e.key === "Enter") { e.preventDefault(); if (sugs.length) pick(sugs[hl].number); else void lookup(f.oc_text); }
                }}
                role="combobox" aria-expanded={sugs.length > 0} aria-autocomplete="list" autoComplete="off"
                placeholder="Ej.: 431-23017-OC26" className={cn(big, "pr-10 font-semibold uppercase tabular-nums")} autoFocus={!item} />
              {looking && <Loader2 className="absolute right-3 top-3.5 size-5 animate-spin text-fg-subtle" />}
              {sugs.length > 0 && (
                <ul role="listbox" className="absolute inset-x-0 top-full z-50 mt-1 max-h-72 overflow-y-auto rounded-xl border border-card-border bg-surface shadow-lg">
                  {sugs.map((o, i) => (
                    <li key={o.number} role="option" aria-selected={i === hl}>
                      <button type="button" onMouseDown={(e) => { e.preventDefault(); pick(o.number); }} onMouseEnter={() => setHl(i)}
                        className={cn("flex w-full items-center gap-3 px-3 py-2.5 text-left", i === hl ? "bg-surface-2" : "hover:bg-surface-2")}>
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold tabular-nums">{o.number}</span>
                          <span className="block truncate text-xs font-normal text-fg-muted">{o.place}</span>
                        </span>
                        <span className="shrink-0 text-right text-xs font-normal text-fg-subtle">
                          {o.pct >= 100 ? "entregada" : `${o.pct}% entregado`}{o.due ? <span className="block">límite {formatDate(o.due)}</span> : null}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {!f.oc_text.trim() && <span className="text-xs font-normal text-fg-muted">Si no tiene OC, dejalo vacío y completá a mano.</span>}
          </label>
          <label className={lbl}>¿A dónde hay que llevarlo?
            <Input value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} placeholder="Ej.: Hospital Piñero" className={big} />
          </label>
          <label className={lbl}>Dirección
            <Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="Ej.: Varela 1301" className={big} />
          </label>

          <div className="grid gap-2">
            <p className="text-[15px] font-semibold">¿Qué hay que llevar?</p>
            <div className="grid grid-cols-[6.5rem_1fr_2.75rem] gap-2 px-0.5 text-xs font-medium text-fg-muted"><span>Cantidad</span><span>Producto</span><span /></div>
            {rows.map((r) => (
              <div key={r.key} className="grid grid-cols-[6.5rem_1fr_2.75rem] items-center gap-2">
                <Input value={r.qty} onChange={(e) => setRow(r.key, "qty", e.target.value)} placeholder="150" inputMode="text" className={cn(big, "text-right font-semibold tabular-nums")} />
                <Input value={r.product} onChange={(e) => setRow(r.key, "product", e.target.value)} placeholder="Cajas de toallas de papel" className={big} />
                <button type="button" aria-label="Sacar este producto" onClick={() => setRows((x) => (x.length > 1 ? x.filter((y) => y.key !== r.key) : [{ key: rid(), qty: "", product: "" }]))}
                  className="grid size-11 place-items-center rounded-xl text-fg-subtle hover:bg-danger-soft hover:text-danger"><Trash2 className="size-5" /></button>
              </div>
            ))}
            <Button type="button" variant="secondary" className="h-11 justify-self-start text-[15px]" onClick={() => setRows((x) => [...x, { key: rid(), qty: "", product: "" }])}><Plus /> Agregar otro producto</Button>
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:items-center">
            {item && (askDel ? (
              <span className="flex flex-wrap items-center gap-2 text-sm">
                ¿Seguro que la querés borrar?
                <Button variant="ghost" className="h-11 text-danger" loading={busy === "del"} onClick={del}>Sí, borrar</Button>
                <Button variant="ghost" className="h-11" onClick={() => setAskDel(false)}>No</Button>
              </span>
            ) : <Button variant="ghost" className="h-11 text-fg-muted sm:mr-auto" onClick={() => setAskDel(true)}><Trash2 /> Borrar entrega</Button>)}
            <div className="flex gap-2 sm:ml-auto">
              <Button variant="secondary" className="h-12 flex-1 text-base sm:flex-none" onClick={() => setOpen(false)}>Cancelar</Button>
              <Button className="h-12 flex-1 text-base sm:flex-none" loading={busy === "save"} disabled={!f.place.trim()} onClick={save}>{busy !== "save" && <Check />} Guardar</Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function NewItemButton() {
  return <ItemDialog trigger={<Button><Plus /> Nueva entrega</Button>} />;
}

export function AddOrderButton({ poId }: { poId: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button size="sm" variant="secondary" loading={busy} onClick={async () => {
      setBusy(true);
      const r = await safeAction(() => addOrderToBoard(poId));
      setBusy(false);
      if (!r.ok) { if (r.error) toast.error(r.error); return; }
      toast.success("Agendada en Para llevar");
      router.refresh();
    }}>{!busy && <Plus />} Agendar</Button>
  );
}

/** Lista con buscador (por organismo, dirección, producto u OC). */
export function BoardList({ items, canEdit, empty }: { items: BoardItem[]; canEdit: boolean; empty: string }) {
  const [q, setQ] = React.useState("");
  const t = q.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const shown = !t ? items : items.filter((i) => [i.place, i.address, i.note, i.oc_text].join(" ").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").includes(t));
  return (
    <>
      {items.length > 6 && (
        <div className="relative border-b border-border px-4 pb-3 sm:px-5">
          <Search className="pointer-events-none absolute left-7 top-[9px] size-4 text-fg-subtle sm:left-8" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar organismo, producto u OC" className="h-9 pl-9" />
        </div>
      )}
      {!shown.length ? <p className="px-5 py-6 text-sm text-fg-subtle">{q ? "Nada coincide." : empty}</p> : (
        <ul className={cn("divide-y divide-border")}>{shown.map((i) => <BoardCard key={i.id} item={i} canEdit={canEdit} />)}</ul>
      )}
    </>
  );
}

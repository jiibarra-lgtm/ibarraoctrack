"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Check, FileText, MapPin, Pencil, Search, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { Input } from "@/components/ui/primitives";
import { RemindMeButton } from "@/components/reminders";
import { formatDate } from "@/lib/format";
import { safeAction } from "@/lib/safe-action";
import { lineQty } from "@/lib/delivery-items";
import { cn } from "@/lib/utils";
import { setBoardStatus } from "./actions";
import { ItemDialog, type BoardItem } from "./board-ui";

const todayAr = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const mapsUrl = (a: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${a}, CABA`)}`;
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
/** "H. Niños Dr. Pedro de Elizalde" y "Hospital Elizalde" → misma clave. */
const placeKey = (s: string) => fold(s).replace(/^\d+\s*-\s*/, "").replace(/\b(h|htal|hosp|hospital|gral|general|agudos|ninos|pediatria|dr|de|del|la|el)\b\.?/g, " ").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

type Urgency = { level: "late" | "soon" | "ok" | "none"; label: string; due: string | null };
function urgency(i: BoardItem, today: string): Urgency {
  const open = i.orders.filter((o) => Number(o.delivered_pct ?? 0) < 100 && o.due_date);
  const due = open.map((o) => o.due_date!).sort()[0] ?? null;
  if (!due) return { level: "none", label: "", due: null };
  const days = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
  if (days < 0) return { level: "late", label: `Atrasada ${-days} día${days === -1 ? "" : "s"}`, due };
  if (days <= 3) return { level: "soon", label: days === 0 ? "Vence hoy" : `Vence en ${days} día${days === 1 ? "" : "s"}`, due };
  return { level: "ok", label: `Vence ${formatDate(due)}`, due };
}
const RANK = { late: 0, soon: 1, ok: 2, none: 3 } as const;

/** Lista para llevar: agrupada por lugar y ordenada por urgencia. */
export function RouteList({ items, canEdit, mode }: { items: BoardItem[]; canEdit: boolean; mode: "pendiente" | "entregado" }) {
  const [q, setQ] = React.useState("");
  const today = todayAr();
  const t = fold(q.trim());
  const shown = !t ? items : items.filter((i) => fold([i.place, i.address, i.note, i.oc_text, ...(i.items ?? []).map((l) => l.product)].join(" ")).includes(t));

  const groups = React.useMemo(() => {
    const m = new Map<string, { key: string; place: string; address: string | null; items: BoardItem[]; worst: Urgency }>();
    for (const i of shown) {
      const k = mode === "entregado" ? `${i.delivered_on}|${placeKey(i.place)}` : placeKey(i.place) || i.id;
      const g = m.get(k) ?? { key: k, place: i.place, address: i.address, items: [], worst: { level: "none" as const, label: "", due: null } };
      g.items.push(i);
      g.address ??= i.address;
      const u = urgency(i, today);
      if (RANK[u.level] < RANK[g.worst.level] || (u.level === g.worst.level && (u.due ?? "9") < (g.worst.due ?? "9"))) g.worst = u;
      m.set(k, g);
    }
    const list = [...m.values()];
    return mode === "entregado"
      ? list.sort((a, b) => (b.items[0].delivered_on ?? "").localeCompare(a.items[0].delivered_on ?? ""))
      : list.sort((a, b) => RANK[a.worst.level] - RANK[b.worst.level] || (a.worst.due ?? "9").localeCompare(b.worst.due ?? "9") || a.place.localeCompare(b.place));
  }, [shown, mode, today]);

  return (
    <div>
      <div className="relative mb-4">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar hospital, dirección, producto u OC…" className="h-11 pl-9 text-[15px]" />
      </div>
      {!groups.length && <p className="rounded-2xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-fg-muted">{q ? "Nada coincide con la búsqueda." : mode === "pendiente" ? "No hay nada para llevar. 🎉" : "No hay entregas en este período."}</p>}
      <div className="space-y-3">
        {groups.map((g, gi) => {
          const day = mode === "entregado" ? g.items[0].delivered_on ?? "" : "";
          const header = mode === "entregado" && (gi === 0 || day !== (groups[gi - 1].items[0].delivered_on ?? "")) ? (<p key={`d-${day}`} className="px-1 pt-3 text-xs font-semibold uppercase tracking-wide text-fg-subtle first:pt-0">{day ? new Date(`${day}T12:00:00Z`).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }) : "Sin fecha"}</p>) : null;
          return (
            <React.Fragment key={g.key}>
              {header}
              <section className={cn("overflow-hidden rounded-2xl border bg-surface", g.worst.level === "late" ? "border-danger/50" : g.worst.level === "soon" ? "border-warn/50" : "border-card-border")}>
                <header className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-border px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-semibold leading-tight">{g.place}</p>
                    {g.address
                      ? <a href={mapsUrl(g.address)} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-sm text-brand hover:underline"><MapPin className="size-4" /> {g.address} · ver en el mapa</a>
                      : <span className="mt-0.5 inline-flex items-center gap-1 text-xs text-warn"><MapPin className="size-3.5" /> Sin dirección: tocá «Cambiar» para cargarla</span>}
                  </div>
                  {mode === "pendiente" && g.worst.label && (
                    <span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", g.worst.level === "late" ? "bg-danger-soft text-danger" : g.worst.level === "soon" ? "bg-warn-soft text-warn" : "bg-field text-fg-muted")}>{g.worst.label}</span>
                  )}
                  {g.items.length > 1 && <span className="rounded-full bg-field px-2.5 py-1 text-xs text-fg-muted">{g.items.length} entregas</span>}
                </header>
                <ul className="divide-y divide-border">
                  {g.items.map((i) => <Entry key={i.id} item={i} canEdit={canEdit} today={today} />)}
                </ul>
              </section>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

function Entry({ item, canEdit, today }: { item: BoardItem; canEdit: boolean; today: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [doneOpen, setDoneOpen] = React.useState(false);
  const [editOpen, setEditOpen] = React.useState(false);
  const [date, setDate] = React.useState(today);
  const pending = item.status === "pendiente";
  const u = urgency(item, today);
  const run = async (k: string, fn: () => Promise<{ ok: true } | { ok: false; error: string }>, msg: string) => {
    setBusy(k);
    const r = await safeAction(fn);
    setBusy(null);
    if (!r.ok) { if (r.error) toast.error(r.error); return; }
    toast.success(msg);
    router.refresh();
  };
  const lines = item.items?.length ? item.items : null;
  /** Marca entregado y deja deshacer por unos segundos. */
  const mark = async (d: string, k = "ok") => {
    setBusy(k);
    const r = await safeAction(() => setBoardStatus(item.id, "entregado", d));
    setBusy(null);
    if (!r.ok) { if (r.error) toast.error(r.error); return; }
    setDoneOpen(false);
    toast.success(d === today ? `Listo: ${item.place} entregado hoy` : `Listo: entregado el ${formatDate(d)}`, {
      duration: 8000,
      action: { label: "Deshacer", onClick: async () => { await safeAction(() => setBoardStatus(item.id, "pendiente")); router.refresh(); } },
    });
    router.refresh();
  };
  const ocNumber = item.orders[0]?.number ?? item.missing?.[0]?.number ?? null;

  return (
    <li className="px-4 py-3 sm:px-5">
      {/* Qué llevar */}
      {lines ? (
        <ul className="space-y-1">
          {lines.map((l, k) => (
            <li key={k} className="flex items-baseline gap-3 text-base">
              <span className="min-w-20 shrink-0 text-right font-bold tabular-nums">{lineQty(l) || "—"}</span>
              <span className="min-w-0 flex-1">{l.product}</span>
              {l.note && <span className="shrink-0 text-xs text-fg-subtle">{l.note}</span>}
            </li>
          ))}
        </ul>
      ) : <p className="whitespace-pre-line text-[15px]">{item.note || <span className="text-fg-subtle">Sin detalle de productos</span>}</p>}

      {/* OC y avisos, en una línea */}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {item.orders.map((o) => {
          const pct = Math.round(Number(o.delivered_pct ?? 0));
          return (
            <Link key={o.id} href={`/ordenes/${o.id}?tab=entregas`} className="inline-flex items-center gap-1.5 text-fg-muted hover:text-fg">
              <span className="font-mono">OC {o.number}</span>
              <span className="h-1.5 w-12 overflow-hidden rounded-full bg-field"><span className={cn("block h-full rounded-full", pct >= 100 ? "bg-accent" : "bg-brand")} style={{ width: `${Math.max(4, pct)}%` }} /></span>
              <span className="tabular-nums">{pct}% entregado</span>
            </Link>
          );
        })}
        {(item.missing ?? []).map((m) => (
          <Link key={m.number} href={m.in_bac ? `/bac?f=todas&q=${encodeURIComponent(m.number)}` : "/ordenes/importar"} className="inline-flex items-center gap-1 text-warn hover:underline">
            <AlertTriangle className="size-3.5" /> OC {m.number} sin cargar en el sistema
          </Link>
        ))}
        {!item.orders.length && !(item.missing ?? []).length && <span className="text-fg-subtle">{item.oc_text ? `OC ${item.oc_text}` : "Sin OC"}</span>}
        {pending && u.label && item.orders.length > 0 && <span className={cn(u.level === "late" ? "text-danger" : u.level === "soon" ? "text-warn" : "text-fg-subtle")}>· {u.label}</span>}
        {!pending && item.delivered_on && <span className="text-accent">✓ Entregado el {formatDate(item.delivered_on)}</span>}
      </div>

      {/* Acciones: botones grandes y con texto, a la vista */}
      {canEdit && (
        <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          {pending ? (
            <Button className="col-span-2 h-12 text-base sm:col-span-1 sm:px-6" onClick={() => { setDate(today); setDoneOpen(true); }}><Check className="size-5" /> Ya lo entregué</Button>
          ) : (
            <Button variant="secondary" className="col-span-2 h-12 text-base sm:col-span-1" loading={busy === "undo"} onClick={() => run("undo", () => setBoardStatus(item.id, "pendiente"), "Volvió a Para llevar")}>{busy !== "undo" && <Undo2 />} No se entregó, volver a Para llevar</Button>
          )}
          <Button variant="secondary" className="h-12 text-base" onClick={() => setEditOpen(true)}><Pencil className="size-5" /> Cambiar</Button>
          {pending && <Button asChild variant="secondary" className="h-12 text-base"><Link href={`/remitos?${ocNumber ? `oc=${encodeURIComponent(ocNumber)}&` : ""}entrega=${item.id}`}><FileText className="size-5" /> Hacer remito</Link></Button>}
          {pending && <span className="hidden sm:inline-flex"><RemindMeButton variant="ghost" label="" title={`Llevar a ${item.place}`} notes={item.note ?? undefined}
            link={{ board_id: item.id, order_id: item.orders[0]?.id ?? null, link_path: item.orders[0] ? `/ordenes/${item.orders[0].id}?tab=entregas` : "/entregas/pendientes", link_label: `Entrega: ${item.place}${item.oc_text ? ` · OC ${item.oc_text}` : ""}` }} /></span>}
        </div>
      )}

      <ItemDialog key={editOpen ? "abierto" : "cerrado"} item={item} open={editOpen} onOpenChange={setEditOpen} />
      {/* Confirmar entrega: pregunta antes, para no marcar por error */}
      <Dialog open={doneOpen} onOpenChange={setDoneOpen}>
        <DialogContent title="¿Ya lo entregaste?" className="max-w-md">
          <p className="text-base font-semibold">{item.place}</p>
          {lines ? (
            <ul className="mt-2 space-y-1 text-[15px]">{lines.slice(0, 8).map((l, k) => <li key={k}><b className="tabular-nums">{lineQty(l)}</b> {l.product}</li>)}</ul>
          ) : item.note ? <p className="mt-2 whitespace-pre-line text-[15px]">{item.note}</p> : null}
          <div className="mt-5 grid gap-3">
            <Button className="h-14 text-lg" loading={busy === "ok"} onClick={async () => { await mark(today); }}>{busy !== "ok" && <Check className="size-5" />} Sí, lo entregué hoy</Button>
            <div className="flex items-center gap-2 rounded-xl border border-card-border p-2">
              <span className="pl-1 text-sm text-fg-muted">Fue otro día:</span>
              <Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className="h-11 flex-1 text-base" />
              <Button variant="secondary" className="h-11" loading={busy === "date"} onClick={() => mark(date, "date")}>Guardar</Button>
            </div>
            <Button variant="ghost" className="h-11 text-base" onClick={() => setDoneOpen(false)}>Todavía no, cancelar</Button>
          </div>
        </DialogContent>
      </Dialog>
    </li>
  );
}

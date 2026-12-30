"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import QRCode from "qrcode";
import { CalendarClock, ClipboardPaste, FileText, FileUp, Link2, Loader2, Plus, Save, Search, Sparkles, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/primitives";
import { RemitoSheet } from "@/components/remito/remito-sheet";
import { waLink, type RemitoIssuer } from "@/lib/remitos";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/format";
import { parseArNumber } from "@/lib/money";

const num = (v: string) => Number(parseArNumber(v) ?? 0);
import { deleteRemitoDraft, emitRemito, findOrderForRemito, readListFile, readPastedList, saveRemitoDraft, searchProducts, type OrderForRemito } from "./actions";
import { matchPlace } from "@/lib/remito-list";

export type PlaceOption = { key: string; name: string; address: string | null; cuit: string | null; iva: string | null; place_id?: string; customer_id?: string };
type Row = { key: string; description: string; quantity: string; detail: string; price: string; purchase_order_item_id?: string; product_id?: string; line?: number; max?: string };

const uid = () => Math.random().toString(36).slice(2);

/** Achica la foto (lado mayor 1800 px, JPEG) para que suba rápido y entre en el límite del servidor. */
async function shrinkImage(f: File): Promise<File> {
  const bmp = await createImageBitmap(f);
  const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.85));
  return blob ? new File([blob], "foto.jpg", { type: "image/jpeg" }) : f;
}
const label = "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-fg-subtle";
const field = "h-10 w-full rounded-xl border border-card-border bg-field px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

export type DraftPayload = {
  pick: string; rec: { name: string; address: string; cuit: string; iva: string }; placeId?: string; customerId?: string; savePlace: boolean;
  provisional: boolean; rows: Row[]; notes: string; manualOc: string; ocQ: string; oc: OrderForRemito | null; registerDelivery: boolean; priced: boolean; pct: string;
  board?: RemitoBoardLink | null; deduct?: boolean;
};
/** Entrega de "Para llevar" desde la que se hace el remito: al emitir se descuenta de lo que falta llevar. */
export type RemitoBoardLink = { id: string; place: string; address: string | null; lines: { qty: number; product: string }[] };
export type RemitoDraft = { id: string; scheduled_for: string | null; payload: Partial<DraftPayload> };

export function RemitoForm({ places, issuer, nowDate, nowTime, initialOc, draft, board: boardProp }: {
  places: PlaceOption[]; issuer: RemitoIssuer; nowDate: string; nowTime: string; initialOc?: string; draft?: RemitoDraft | null; board?: RemitoBoardLink | null;
}) {
  const router = useRouter();
  const d = draft?.payload;
  const [pick, setPick] = React.useState(d?.pick ?? "");
  const [rec, setRec] = React.useState(d?.rec ?? { name: "", address: "", cuit: "", iva: "" });
  const [placeId, setPlaceId] = React.useState<string | undefined>(d?.placeId);
  const [customerId, setCustomerId] = React.useState<string | undefined>(d?.customerId);
  const [savePlace, setSavePlace] = React.useState(d?.savePlace ?? false);
  const [date, setDate] = React.useState(nowDate);
  const [time, setTime] = React.useState(nowTime);
  const [provisional, setProvisional] = React.useState(d?.provisional ?? true);
  const [rows, setRows] = React.useState<Row[]>(d?.rows ?? []);
  const [notes, setNotes] = React.useState(d?.notes ?? "");
  const [manualOc, setManualOc] = React.useState(d?.manualOc ?? "");
  const [ocQ, setOcQ] = React.useState(d?.ocQ ?? initialOc ?? "");
  const [oc, setOc] = React.useState<OrderForRemito | null>(d?.oc ?? null);
  const [ocBusy, setOcBusy] = React.useState(false);
  const [registerDelivery, setRegisterDelivery] = React.useState(d?.registerDelivery ?? true);
  const [priced, setPriced] = React.useState(d?.priced ?? false);
  const [pct, setPct] = React.useState(d?.pct ?? "");
  const [board, setBoard] = React.useState<RemitoBoardLink | null>(d?.board ?? boardProp ?? null);
  const [deduct, setDeduct] = React.useState(d?.deduct ?? true);

  // Borrador: se guarda solo mientras armás el remito; lo seguís desde otro dispositivo o lo programás para un día
  const draftId = React.useRef<string | null>(draft?.id ?? null);
  const emitted = React.useRef(false);
  const [scheduled, setScheduled] = React.useState(draft?.scheduled_for ?? "");
  const [savedAt, setSavedAt] = React.useState<string | null>(draft ? "abierto" : null);
  const payloadJson = JSON.stringify({ pick, rec, placeId, customerId, savePlace, provisional, rows, notes, manualOc, ocQ, oc, registerDelivery, priced, pct, board, deduct } satisfies DraftPayload);
  const lastSaved = React.useRef(draft ? JSON.stringify({ ...draft.payload }) + (draft.scheduled_for ?? "") : "");
  React.useEffect(() => {
    const p = JSON.parse(payloadJson) as DraftPayload;
    const started = p.rec.name.trim() || p.rows.some((r) => r.description.trim());
    if (!started || emitted.current) return;
    const sig = payloadJson + scheduled;
    if (sig === lastSaved.current) return;
    const t = setTimeout(async () => {
      if (emitted.current) return;
      const n = p.rows.filter((r) => r.description.trim()).length;
      const r = await saveRemitoDraft({ id: draftId.current, title: `${p.rec.name.trim() || "Sin destinatario"} · ${n} producto${n === 1 ? "" : "s"}`, scheduled_for: scheduled || null, payload: p });
      if (!r.ok || emitted.current) return;
      lastSaved.current = sig;
      if (draftId.current !== r.id) {
        draftId.current = r.id;
        window.history.replaceState(null, "", `/remitos?borrador=${r.id}`);
      }
      setSavedAt(new Date().toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" }));
    }, 1500);
    return () => clearTimeout(t);
  }, [payloadJson, scheduled]);
  const [qr, setQr] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [paste, setPaste] = React.useState<string | null>(null);
  const [reading, setReading] = React.useState(false);

  // Listado pegado → renglones (y lugar / OC si aparecen)
  const fileRef = React.useRef<HTMLInputElement>(null);
  const readFile = async (f: File | undefined) => {
    if (!f) return;
    const fd = new FormData();
    fd.append("file", f.type.startsWith("image/") ? await shrinkImage(f).catch(() => f) : f);
    setReading(true);
    const r = await readListFile(fd, places.map((p) => p.name)).catch(() => ({ ok: false as const, error: "No se pudo leer el archivo." }));
    if (fileRef.current) fileRef.current.value = "";
    if (!r.ok) { setReading(false); toast.error(r.error); return; }
    await readList(r.text);
  };
  const readList = async (text: string) => {
    if (!text.trim()) return;
    setReading(true);
    const r = await readPastedList(text, places.map((p) => p.name));
    setReading(false);
    if (!r.ok) { toast.error(r.error); return; }
    if (!r.items.length) { toast.error("No encontré productos en el texto"); return; }
    setRows((cur) => [...cur.filter((x) => x.description.trim()), ...r.items.map((i) => ({ key: uid(), description: i.description, quantity: i.quantity.replace(".", ","), detail: i.detail, price: "" }))]);
    if (r.place && !rec.name.trim()) {
      const hit = matchPlace(r.place, places.map((p) => p.name));
      const p = hit ? places.find((x) => x.name === hit) : null;
      if (p) choose(p.key); else setRec((x) => ({ ...x, name: r.place! }));
    }
    if (r.oc && !oc && !manualOc) setManualOc(r.oc); // sale impreso en el remito; vincularla con la orden es opcional (arriba)
    if (r.notes) setNotes((n) => (n ? `${n} · ${r.notes}` : r.notes!));
    setPaste(null);
    toast.success(`${r.items.length} producto${r.items.length === 1 ? "" : "s"} cargado${r.items.length === 1 ? "" : "s"}${r.source === "ia" ? " (leído con IA)" : ""}. Revisalos antes de emitir.`);
  };

  React.useEffect(() => {
    const url = waLink(issuer.whatsapp);
    if (url) QRCode.toString(url, { type: "svg", margin: 0, errorCorrectionLevel: "M" }).then(setQr).catch(() => null);
  }, [issuer.whatsapp]);

  const choose = (key: string) => {
    setPick(key);
    const p = places.find((x) => x.key === key);
    if (!p) { setPlaceId(undefined); setCustomerId(undefined); return; }
    setRec({ name: p.name, address: p.address ?? "", cuit: p.cuit ?? "", iva: p.iva ?? "" });
    setPlaceId(p.place_id); setCustomerId(p.customer_id); setSavePlace(false);
  };

  const loadOc = React.useCallback(async (q: string) => {
    if (q.trim().length < 3) return;
    setOcBusy(true);
    const r = await findOrderForRemito(q);
    setOcBusy(false);
    if (!r) { toast.error("No encontré esa orden"); return; }
    setOc(r);
    setOcQ(r.number);
    setCustomerId((c) => c ?? r.customer_id ?? undefined);
    setRec((x) => x.name ? x : {
      name: r.dependencia?.replace(/^\d+\s*-\s*/, "") || r.customer_name || "",
      address: r.delivery_place || r.customer_address || "", cuit: r.customer_cuit ?? "", iva: x.iva,
    });
    const pending = r.items.filter((i) => Number(i.pending) > 0);
    setRows((prev) => [
      ...prev.filter((p) => !p.purchase_order_item_id),
      ...(pending.length ? pending : r.items).map((i) => ({ key: uid(), description: i.description, quantity: String(Number(i.pending) > 0 ? Number(i.pending) : Number(i.quantity)), detail: "", price: i.unit_price ? String(Number(i.unit_price)).replace(".", ",") : "", purchase_order_item_id: i.id, line: i.line, max: i.pending })),
    ]);
    toast.success(`OC ${r.number}: ${pending.length || r.items.length} renglones cargados`);
  }, []);

  const auto = React.useRef(false);
  React.useEffect(() => {
    if (initialOc && !draft && !auto.current) { auto.current = true; void loadOc(initialOc); }
  }, [initialOc, loadOc, draft]);

  // Desde una entrega sin OC: destinatario y productos salen de la entrega
  const boardFilled = React.useRef(false);
  React.useEffect(() => {
    if (!boardProp || draft || initialOc || boardFilled.current) return;
    boardFilled.current = true;
    queueMicrotask(() => {
    const hit = matchPlace(boardProp.place, places.map((p) => p.name));
    const p = hit ? places.find((x) => x.name === hit) : null;
    if (p) { choose(p.key); if (boardProp.address) setRec((x) => ({ ...x, address: x.address || boardProp.address! })); }
    else setRec((x) => ({ ...x, name: boardProp.place, address: boardProp.address ?? "" }));
    if (boardProp.lines.length) setRows(boardProp.lines.map((l) => ({ key: uid(), description: l.product, quantity: String(l.qty).replace(".", ","), detail: "", price: "" })));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardProp, draft, initialOc]);

  const clearOc = () => { setOc(null); setOcQ(""); setRows((r) => r.filter((x) => !x.purchase_order_item_id)); };
  const setRow = (key: string, k: keyof Row, v: string) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, [k]: v } : r)));

  const submit = async () => {
    setSaving(true);
    emitted.current = true;
    const r = await emitRemito({
      recipient_name: rec.name, recipient_address: rec.address, recipient_cuit: rec.cuit, recipient_iva: rec.iva,
      place_id: placeId ?? "", customer_id: customerId ?? "", purchase_order_id: oc?.id ?? "",
      register_delivery: !!oc && registerDelivery, save_place: savePlace && !placeId, provisional, date, time, notes, oc_number: oc ? "" : manualOc.trim(),
      board_id: board && deduct ? board.id : "",
      items: rows.map((x) => ({ description: x.description, quantity: x.quantity, detail: x.detail, unit_price: priced ? x.price : "", purchase_order_item_id: x.purchase_order_item_id ?? "", product_id: x.product_id ?? "" })),
    });
    setSaving(false);
    if (!r.ok) { emitted.current = false; return toast.error(r.error); }
    if (draftId.current) void deleteRemitoDraft(draftId.current);
    toast.success("Remito emitido");
    const b = r.board;
    if (b && "error" in b) toast.error(b.error, { duration: 10000 });
    else if (b) {
      const fmt = (n: number) => n.toLocaleString("es-AR");
      if (b.done) toast.success(`Entrega a ${b.place}: ya no falta nada, pasó a Entregadas`, { duration: 10000 });
      else if (b.matched.length) toast.success(`Descontado de la entrega a ${b.place}: ${b.matched.map((m) => `${m.product} ${fmt(m.before)} − ${fmt(m.minus)} = ${fmt(m.after)}`).join(" · ")}`, { duration: 12000 });
      if (b.unmatched.length) toast.warning(`No encontré en la entrega: ${b.unmatched.join(", ")}. Revisalo en Entregas.`, { duration: 12000 });
    }
    router.push(`/remitos/${r.id}?nuevo=1`);
  };

  const filled = rows.filter((r) => r.description.trim() && num(r.quantity) > 0);
  const total = priced ? filled.reduce((a, r) => a + num(r.quantity) * num(r.price), 0) : 0;
  // Entrega parcial: completa las cantidades de los renglones de la OC con un % de lo pendiente
  const fill = (factor: number | null) => setRows((rs) => rs.map((r) => {
    if (!r.purchase_order_item_id) return r;
    const base = Number(r.max ?? 0);
    if (factor === null) return { ...r, quantity: "0" };
    return { ...r, quantity: String(Math.max(0, Math.round(base * factor))) };
  }));
  const ready = rec.name.trim() && filled.length > 0;
  const over = rows.filter((r) => r.max && Number(r.quantity.replace(",", ".")) > Number(r.max) && Number(r.max) > 0);

  return (
    <div className="grid gap-5 pb-24 xl:grid-cols-[minmax(0,1fr)_460px]">
      <div className="space-y-4">
        {board && (
          <Card className="border-brand/40 bg-brand/5 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">Remito para la entrega a {board.place}</p>
                {board.lines.length > 0 && <p className="mt-0.5 text-xs text-fg-muted">Falta llevar: {board.lines.map((l) => `${l.qty.toLocaleString("es-AR")} ${l.product}`).join(" · ")}</p>}
                <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={deduct} onChange={(e) => setDeduct(e.target.checked)} className="size-4 accent-[var(--brand)]" /> Al emitir, restar de lo que falta llevar (ej. faltan 2000, remito por 110 → quedan 1890)</label>
              </div>
              <button type="button" onClick={() => setBoard(null)} className="text-fg-subtle hover:text-danger" title="No vincular con la entrega"><X className="size-4" /></button>
            </div>
          </Card>
        )}
        {/* Orden de compra */}
        <Card className="p-5">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-bold tracking-wide"><Link2 className="size-4" /> ORDEN DE COMPRA <span className="font-normal text-fg-subtle">(opcional)</span></h3>
          {oc ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-card-border bg-field/60 px-4 py-3">
              <div className="min-w-0">
                <p className="font-mono text-sm font-semibold">OC {oc.number}</p>
                <p className="truncate text-xs text-fg-subtle">{oc.customer_name ?? "—"}{oc.dependencia ? ` · ${oc.dependencia}` : ""} · {oc.items.length} renglones</p>
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={registerDelivery} onChange={(e) => setRegisterDelivery(e.target.checked)} className="size-4 accent-[var(--brand)]" /> Registrar la entrega en la orden</label>
                <button type="button" onClick={clearOc} className="text-fg-subtle hover:text-danger" title="Quitar la orden"><X className="size-4" /></button>
              </div>
            </div>
          ) : (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void loadOc(ocQ); }}>
              <input value={ocQ} onChange={(e) => setOcQ(e.target.value)} placeholder="Número de OC (ej. 415-18676-OC26) — completa destinatario y productos" className={field} />
              <Button type="submit" variant="secondary" disabled={ocBusy || ocQ.trim().length < 3}>{ocBusy ? <Loader2 className="animate-spin" /> : <Search />} Buscar</Button>
            </form>
          )}
          {!oc && (
            <div className="mt-3">
              <label className={label} htmlFor="r-ocnum">¿La OC no está cargada? Escribí el número igual para que salga en el remito</label>
              <input id="r-ocnum" value={manualOc} maxLength={60} onChange={(e) => setManualOc(e.target.value)} placeholder="Ej. 423-19407-OC26" className={field} />
            </div>
          )}
        </Card>

        {/* Destinatario */}
        <Card className="p-5">
          <h3 className="mb-3 text-sm font-bold tracking-wide">DESTINATARIO</h3>
          <label className={label} htmlFor="r-pick">Hospital / cliente (elegí o escribí)</label>
          <select id="r-pick" value={pick} onChange={(e) => choose(e.target.value)} className={cn(field, "mb-3")}>
            <option value="">— Elegir de la lista —</option>
            {places.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
          </select>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><label className={label} htmlFor="r-name">Nombre</label><input id="r-name" value={rec.name} onChange={(e) => { setRec({ ...rec, name: e.target.value }); setPlaceId(undefined); }} className={field} /></div>
            <div className="sm:col-span-2"><label className={label} htmlFor="r-addr">Domicilio</label><input id="r-addr" value={rec.address} onChange={(e) => setRec({ ...rec, address: e.target.value })} className={field} /></div>
            <div><label className={label} htmlFor="r-cuit">CUIT</label><input id="r-cuit" value={rec.cuit} inputMode="numeric" onChange={(e) => setRec({ ...rec, cuit: e.target.value })} className={field} /></div>
            <div><label className={label} htmlFor="r-iva">Cond. IVA</label><input id="r-iva" value={rec.iva} placeholder="Resp. Inscripto / Exento" onChange={(e) => setRec({ ...rec, iva: e.target.value })} className={field} /></div>
          </div>
          {!placeId && rec.name.trim() && (
            <label className="mt-3 inline-flex items-center gap-2 rounded-full border border-card-border px-3 py-1.5 text-xs font-medium">
              <input type="checkbox" checked={savePlace} onChange={(e) => setSavePlace(e.target.checked)} className="size-4 accent-[var(--brand)]" /><Save className="size-3.5" /> Guardar este lugar en la lista
            </label>
          )}
        </Card>

        {/* Datos */}
        <Card className="p-5">
          <h3 className="mb-3 text-sm font-bold tracking-wide">DATOS DEL REMITO</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className={label} htmlFor="r-date">Fecha</label><input id="r-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} /></div>
            <div><label className={label} htmlFor="r-time">Hora</label><input id="r-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} className={field} /></div>
          </div>
          <label className="mt-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide"><input type="checkbox" checked={provisional} onChange={(e) => setProvisional(e.target.checked)} className="size-4 accent-[var(--brand)]" /> Remito provisorio</label>
        </Card>

        {/* Productos */}
        <Card className="p-5">
          <h3 className="mb-3 text-sm font-bold tracking-wide">PRODUCTOS</h3>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 rounded-full border border-card-border px-3 py-1.5 text-xs font-medium">
              <input type="checkbox" checked={priced} onChange={(e) => setPriced(e.target.checked)} className="size-4 accent-[var(--brand)]" /> Remito valorizado (precio y total)
            </label>
            {oc && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-fg-subtle">Cantidades de la OC:</span>
                <button type="button" onClick={() => fill(1)} className="rounded-full border border-card-border px-2.5 py-1 hover:bg-surface-2">Todo lo pendiente</button>
                <button type="button" onClick={() => fill(0.5)} className="rounded-full border border-card-border px-2.5 py-1 hover:bg-surface-2">Mitad</button>
                <button type="button" onClick={() => fill(null)} className="rounded-full border border-card-border px-2.5 py-1 hover:bg-surface-2">En cero</button>
                <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); const v = num(pct); if (v > 0 && v <= 100) fill(v / 100); }}>
                  <input value={pct} onChange={(e) => setPct(e.target.value)} inputMode="decimal" placeholder="%" aria-label="Porcentaje de lo pendiente" className="h-7 w-14 rounded-full border border-card-border bg-field px-2 text-center" />
                  <button type="submit" className="rounded-full border border-card-border px-2.5 py-1 hover:bg-surface-2">Aplicar %</button>
                </form>
              </div>
            )}
          </div>
          <div className="mb-3 rounded-xl border border-dashed border-card-border bg-field/40 p-3">
            {paste === null ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <button type="button" onClick={() => setPaste("")} className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm">
                  <ClipboardPaste className="size-4 shrink-0 text-brand" />
                  <span><b>Pegar un listado</b> <span className="text-fg-subtle">· de WhatsApp, un mail o una nota: se arma el remito solo</span></span>
                </button>
                <input ref={fileRef} type="file" accept="application/pdf,image/*" className="hidden" onChange={(e) => void readFile(e.target.files?.[0])} />
                <Button type="button" size="sm" variant="secondary" loading={reading} onClick={() => fileRef.current?.click()}>
                  <FileUp className="size-4" /> Desde factura o foto
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                <label htmlFor="r-paste" className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="size-4 text-brand" /> Pegá el listado</label>
                <textarea id="r-paste" autoFocus value={paste} onChange={(e) => setPaste(e.target.value)} rows={5}
                  onPaste={(e) => { const t = e.clipboardData.getData("text"); if (t && !paste) { e.preventDefault(); setPaste(t); void readList(t); } }}
                  placeholder={"Hospital Tobar García\n8x12 acondicionador - 48x18 higiénico beige - 50 cajas de toalla blanca\n15x5 detergente y 150 trapos de piso"}
                  className="w-full resize-y rounded-xl border border-card-border bg-field p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" onClick={() => void readList(paste)} loading={reading} disabled={!paste.trim()}><Sparkles className="size-4" /> Armar remito</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setPaste(null)}>Cancelar</Button>
                  <span className="text-[11px] text-fg-subtle">Si nombrás el hospital o la OC, también se completan.</span>
                </div>
              </div>
            )}
          </div>
          <ProductSearch onPick={(p) => setRows((r) => [...r, { key: uid(), description: p.description, quantity: "1", detail: "", price: "", product_id: p.id }])} />
          <div className="mt-3 hidden grid-cols-[minmax(0,1fr)_96px_minmax(0,0.6fr)_32px] gap-2 border-b-2 border-fg/80 pb-1.5 text-[11px] font-bold uppercase text-fg-subtle sm:grid">
            <span>Descripción</span><span>Cantidad</span><span>{priced ? "Precio unit. · Detalle" : "Detalle"}</span><span />
          </div>
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_88px_32px] gap-2 py-2 sm:grid-cols-[minmax(0,1fr)_96px_minmax(0,0.6fr)_32px]">
                <div className="min-w-0">
                  <input value={r.description} onChange={(e) => setRow(r.key, "description", e.target.value)} placeholder="Descripción" className={cn(field, "h-9")} />
                  {r.line && <span className="mt-0.5 block text-[11px] text-fg-subtle">Renglón {r.line} de la OC{r.max ? ` · pendiente ${r.max}` : ""}</span>}
                </div>
                <input value={r.quantity} onChange={(e) => setRow(r.key, "quantity", e.target.value)} inputMode="decimal" aria-label="Cantidad"
                  className={cn(field, "h-9 text-center tabular", r.max && Number(r.quantity.replace(",", ".")) > Number(r.max) && Number(r.max) > 0 && "border-warn")} />
                <div className={cn("col-span-2 flex gap-2 sm:col-span-1")}>
                  {priced && <input value={r.price} onChange={(e) => setRow(r.key, "price", e.target.value)} inputMode="decimal" placeholder="$ unit." aria-label="Precio unitario" className={cn(field, "h-9 w-28 shrink-0 text-right tabular")} />}
                  <input value={r.detail} onChange={(e) => setRow(r.key, "detail", e.target.value)} placeholder="Marca, lote, presentación…" aria-label="Detalle" className={cn(field, "h-9 min-w-0")} />
                </div>
                <button type="button" onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))} className="row-start-1 grid h-9 place-items-center text-fg-subtle hover:text-danger sm:row-start-auto" style={{ gridColumn: "3" }} aria-label="Quitar"><Trash2 className="size-4" /></button>
              </li>
            ))}
          </ul>
          <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={() => setRows((r) => [...r, { key: uid(), description: "", quantity: "1", detail: "", price: "" }])}><Plus /> Fila vacía</Button>
          {priced && <p className="mt-3 text-right text-sm">Total del remito: <span className="font-semibold tabular">{formatMoney(total)}</span></p>}
          {over.length > 0 && <p className="mt-2 text-xs text-warn">Ojo: {over.length === 1 ? "un renglón supera" : `${over.length} renglones superan`} lo pendiente de la OC.</p>}
        </Card>

        <Card className="p-5">
          <label className={label} htmlFor="r-notes">Notas (opcional — salen en el remito)</label>
          <textarea id="r-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="w-full rounded-xl border border-card-border bg-field px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        </Card>
      </div>

      {/* Vista previa */}
      <div className="hidden xl:block">
        <div className="sticky top-4">
          <p className="mb-2 text-xs font-medium text-fg-subtle">Vista previa</p>
          <div className="overflow-hidden rounded-2xl border border-card-border bg-white shadow-sm" style={{ height: 1056 * 0.56 }}>
            <div style={{ transform: "scale(0.56)", transformOrigin: "top left", width: 816 }}>
              <RemitoSheet qrSvg={qr} data={{
                label: null, provisional, issuedAt: `${date}T${time}:00-03:00`, recipient: rec,
                items: filled.map((r) => ({ description: r.description, quantity: String(num(r.quantity)), detail: r.detail, unit_price: priced && r.price.trim() ? String(num(r.price)) : null })), notes, issuer, poNumber: oc?.number ?? (manualOc.trim().toUpperCase() || null),
              }} />
            </div>
          </div>
        </div>
      </div>

      <div className="fixed inset-x-0 z-30 border-t border-card-border bg-surface/90 px-4 py-3 backdrop-blur" style={{ bottom: "var(--bottom-nav, 0px)" }}>
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-xs text-fg-subtle">{ready ? `${filled.length} ${filled.length === 1 ? "producto" : "productos"} para ${rec.name}` : "Completá el destinatario y agregá productos"}</p>
            {savedAt && <p className="truncate text-[11px] text-fg-subtle">{savedAt === "abierto" ? "Borrador abierto" : `Borrador guardado ${savedAt}`} · lo seguís desde cualquier dispositivo</p>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-fg-muted" title="Lo dejás armado y ese día aparece listo para emitir e imprimir">
              <CalendarClock className="size-4" /><span className="hidden sm:inline">Programar</span>
              <input type="date" value={scheduled} min={nowDate} onChange={(e) => setScheduled(e.target.value)} className="h-9 rounded-lg border border-card-border bg-field px-2 text-xs" />
            </label>
            {scheduled && savedAt && savedAt !== "abierto"
              ? <Button variant="secondary" onClick={() => { toast.success(`Queda programado para el ${scheduled.split("-").reverse().join("/")}`); router.push("/remitos"); }}>Listo</Button>
              : null}
            <Button onClick={submit} loading={saving} disabled={!ready}><FileText /> Emitir</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ProductSearch({ onPick }: { onPick: (p: { id: string; description: string }) => void }) {
  const [q, setQ] = React.useState("");
  const [res, setRes] = React.useState<{ id: string; description: string }[]>([]);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    if (q.trim().length < 2) return;
    const t = setTimeout(() => { searchProducts(q).then((r) => { setRes(r); setOpen(true); }); }, 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
      <input value={q} onChange={(e) => { setQ(e.target.value); if (e.target.value.trim().length < 2) setOpen(false); }} onFocus={() => res.length && setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="Buscar producto del catálogo para agregar…" className={cn(field, "pl-9")} />
      {open && (
        <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-xl border border-card-border bg-surface-solid p-1 shadow-lg">
          {res.length ? res.map((p) => (
            <li key={p.id}><button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(p); setQ(""); setRes([]); setOpen(false); }} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-field">{p.description}</button></li>
          )) : <li className="px-3 py-2 text-sm text-fg-subtle">Sin resultados: usá “Fila vacía” y se agrega al catálogo al emitir.</li>}
        </ul>
      )}
    </div>
  );
}

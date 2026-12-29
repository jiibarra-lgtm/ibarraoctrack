"use client";
import * as React from "react";
import "leaflet/dist/leaflet.css";
import type * as Leaflet from "leaflet";
import { ArrowDown, ArrowUp, Camera, Check, Map as MapIcon, Navigation, Plus, Printer, Route, Search, Truck, X } from "lucide-react";
import { toast } from "sonner";
import { downloadBlob, mapReportPng, stamp, zoneOf, ZONE_HINT, ZONES, type ExportStop, type Zone } from "@/lib/export-image";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { lineQty, type DeliveryLine } from "@/lib/delivery-items";
import { geocodeAddresses } from "./actions";

export type Urgency = "atrasada" | "hoy" | "semana" | "despues" | "sinfecha";
export type MapStop = { id: string; oc: string | null; lines: DeliveryLine[]; note: string | null };
export type MapPoint = {
  key: string; address: string; name: string; href: string;
  stops: MapStop[]; urgency: Urgency; due: string | null; daysLate: number;
  sales: number; salesOrders: number;
  lat?: number; lng?: number;
};

/** Depósito (punto de partida del viaje). */
const DEPOT = { address: "Laguna 1311, Parque Avellaneda, CABA", lat: -34.6455, lng: -58.4772 };
const U: Record<Urgency, { label: string; color: string; rank: number }> = {
  atrasada: { label: "Atrasada", color: "#e5484d", rank: 0 },
  hoy: { label: "Vence hoy o mañana", color: "#f76b15", rank: 1 },
  semana: { label: "Vence esta semana", color: "#f5a524", rank: 2 },
  despues: { label: "Con tiempo", color: "#3e9b4f", rank: 3 },
  sinfecha: { label: "Sin fecha", color: "#8b8d98", rank: 4 },
};
const FILTERS: [string, string][] = [["todo", "Todo"], ["atrasada", "Atrasadas"], ["hoy", "Vencen hoy o mañana"], ["semana", "Esta semana"]];
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const money = (n: number) => n.toLocaleString("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const fdate = (d: string | null) => (d ? d.split("-").reverse().join("/") : "");
const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371, dLat = ((b.lat - a.lat) * Math.PI) / 180, dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};
const dueText = (p: MapPoint) => p.urgency === "atrasada" ? `Atrasada ${p.daysLate} día${p.daysLate === 1 ? "" : "s"}` : p.due ? `Vence ${fdate(p.due)}` : "Sin fecha límite";

/** Suma lo que hay que llevar, agrupado por unidad (cajas, bidones x5 L, etc.). */
function totals(points: MapPoint[]) {
  const by = new Map<string, { qty: number; label: string }>();
  let sinCantidad = 0;
  for (const p of points) for (const s of p.stops) for (const l of s.lines) {
    if (l.qty === null) { sinCantidad++; continue; }
    const unit = [l.unit, l.pack ? (/^x/i.test(l.pack) ? l.pack : `x${l.pack}`) : ""].filter(Boolean).join(" ") || "unidades";
    const cur = by.get(unit) ?? { qty: 0, label: unit };
    cur.qty += l.qty;
    by.set(unit, cur);
  }
  return { rows: [...by.values()].sort((a, b) => b.qty - a.qty), sinCantidad };
}

function markerHtml(n: number | string, color: string, opts: { selected?: boolean; size?: number } = {}) {
  const s = opts.size ?? 30;
  return `<div style="width:${s}px;height:${s}px;border-radius:9999px;background:${color};color:#fff;display:grid;place-items:center;font:700 ${s > 30 ? 14 : 12}px/1 system-ui,sans-serif;border:${opts.selected ? "3px solid #fff" : "2px solid rgba(255,255,255,.85)"};box-shadow:${opts.selected ? `0 0 0 3px ${color},0 4px 12px rgba(0,0,0,.5)` : "0 2px 8px rgba(0,0,0,.45)"}">${n}</div>`;
}

/**
 * Mapa de entregas: lista lateral con qué llevar, filtros por urgencia, armado del viaje
 * (paradas, totales, recorrido en Google Maps y hoja para imprimir) y capa de ventas por lugar.
 */
export function PlacesMap({ points: initial }: { points: MapPoint[] }) {
  const el = React.useRef<HTMLDivElement>(null);
  const mapRef = React.useRef<Leaflet.Map | null>(null);
  const LRef = React.useRef<typeof Leaflet | null>(null);
  const layerRef = React.useRef<Leaflet.FeatureGroup | null>(null);
  const markers = React.useRef(new Map<string, Leaflet.Marker | Leaflet.CircleMarker>());
  const [points, setPoints] = React.useState(initial);
  const [status, setStatus] = React.useState("");
  const [mode, setMode] = React.useState<"entregas" | "ventas">("entregas");
  const [filter, setFilter] = React.useState("todo");
  const [q, setQ] = React.useState("");
  const [trip, setTrip] = React.useState<string[]>([]);
  const [ready, setReady] = React.useState(false);

  // Lo que se ve: en Entregas, los lugares con algo para llevar; en Ventas, los que te compraron.
  const shown = React.useMemo(() => {
    const t = fold(q.trim());
    return points
      .filter((p) => (mode === "entregas" ? p.stops.length > 0 : p.sales > 0))
      .filter((p) => mode === "ventas" || filter === "todo" || (filter === "semana" ? ["atrasada", "hoy", "semana"].includes(p.urgency) : p.urgency === filter))
      .filter((p) => !t || fold([p.name, p.address, ...p.stops.flatMap((s) => [s.oc ?? "", s.note ?? "", ...s.lines.map((l) => l.product)])].join(" ")).includes(t))
      .sort((a, b) => mode === "ventas" ? b.sales - a.sales : U[a.urgency].rank - U[b.urgency].rank || (a.due ?? "9").localeCompare(b.due ?? "9") || b.daysLate - a.daysLate);
  }, [points, mode, filter, q]);
  const num = React.useMemo(() => new Map(shown.map((p, i) => [p.key, i + 1])), [shown]);
  const tripPts = trip.map((k) => points.find((p) => p.key === k)).filter(Boolean) as MapPoint[];
  const maxSales = Math.max(1, ...points.map((p) => p.sales));

  // Mapa (una vez)
  React.useEffect(() => {
    let stop = false;
    (async () => {
      const L = await import("leaflet");
      if (stop || !el.current) return;
      LRef.current = L;
      const map = L.map(el.current, { zoomControl: true, attributionControl: true }).setView([-34.615, -58.44], 12);
      // Mapa de OpenStreetMap oscurecido con un filtro (acorde a la app, sin claves)
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap", className: "oct-dark-tiles" }).addTo(map);
      L.marker([DEPOT.lat, DEPOT.lng], {
        icon: L.divIcon({ className: "", html: markerHtml("D", "#2b2b33", { size: 28 }), iconSize: [28, 28], iconAnchor: [14, 14] }),
        zIndexOffset: -100,
      }).bindTooltip("Depósito (salida)").addTo(map);
      layerRef.current = L.featureGroup().addTo(map);
      mapRef.current = map;
      setReady(true);
    })();
    return () => { stop = true; mapRef.current?.remove(); mapRef.current = null; };
  }, []);

  // Ubicar las direcciones que todavía no tienen coordenadas
  React.useEffect(() => {
    let stop = false;
    (async () => {
      let todo = initial.filter((p) => p.lat === undefined);
      while (!stop && todo.length) {
        setStatus(`Ubicando ${todo.length} dirección${todo.length === 1 ? "" : "es"} en el mapa…`);
        const r = await geocodeAddresses(todo.map((p) => p.address)).catch(() => null);
        if (!r || stop) break;
        const got = new Map(r.found.map((f) => [f.key, f]));
        if (got.size) setPoints((cur) => cur.map((p) => { const g = got.get(p.key); return g ? { ...p, lat: g.lat, lng: g.lng } : p; }));
        todo = todo.filter((p) => !got.has(p.key));
        if (!r.left) break;
      }
      if (!stop) setStatus("");
    })();
    return () => { stop = true; };
  }, [initial]);

  // Dibujar los puntos
  const fitted = React.useRef("");
  React.useEffect(() => {
    const L = LRef.current, map = mapRef.current, layer = layerRef.current;
    if (!ready || !L || !map || !layer) return;
    layer.clearLayers();
    markers.current.clear();
    for (const p of shown) {
      if (p.lat === undefined || p.lng === undefined) continue;
      const inTrip = trip.indexOf(p.key);
      let m: Leaflet.Marker | Leaflet.CircleMarker;
      if (mode === "ventas") {
        const r = 8 + 26 * Math.sqrt(p.sales / maxSales);
        m = L.circleMarker([p.lat, p.lng], { radius: r, color: "#fff", weight: 1.5, fillColor: "#3e9b4f", fillOpacity: 0.55 });
        m.bindPopup(`<b>${esc(p.name)}</b><br><span style="color:#888">${esc(p.address)}</span><br>Compró <b>${money(p.sales)}</b> este año en ${p.salesOrders} OC<br><a href="${p.href}">Abrir carpeta →</a>`);
      } else {
        const label = inTrip >= 0 ? `${inTrip + 1}` : String(num.get(p.key) ?? "");
        const color = inTrip >= 0 ? "#3e63dd" : U[p.urgency].color;
        m = L.marker([p.lat, p.lng], {
          icon: L.divIcon({ className: "", html: markerHtml(label, color, { selected: inTrip >= 0, size: inTrip >= 0 ? 34 : 30 }), iconSize: [34, 34], iconAnchor: [17, 17] }),
          zIndexOffset: inTrip >= 0 ? 1000 : 500 - U[p.urgency].rank * 100,
        });
        const lines = p.stops.flatMap((s) => s.lines.length ? s.lines.map((l) => `${esc(lineQty(l) || "—")} ${esc(l.product)}`) : s.note ? [esc(s.note)] : []).slice(0, 8);
        m.bindPopup(`<b>${esc(p.name)}</b><br><span style="color:#888">${esc(p.address)}</span><br><b style="color:${U[p.urgency].color}">${esc(dueText(p))}</b>${lines.length ? `<ul style="margin:6px 0 0;padding-left:16px">${lines.map((x) => `<li>${x}</li>`).join("")}</ul>` : ""}<div style="margin-top:6px"><a href="${p.href}">Abrir carpeta →</a> · <a target="_blank" rel="noreferrer" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(p.address + ", CABA")}">Cómo llegar</a></div>`);
      }
      m.on("click", () => document.getElementById(`stop-${p.key}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
      m.addTo(layer);
      markers.current.set(p.key, m);
    }
    // Línea del viaje
    if (mode === "entregas" && tripPts.length) {
      const path = [[DEPOT.lat, DEPOT.lng], ...tripPts.filter((p) => p.lat !== undefined).map((p) => [p.lat!, p.lng!])] as [number, number][];
      L.polyline(path, { color: "#3e63dd", weight: 4, opacity: 0.8, dashArray: "8 8" }).addTo(layer);
    }
    const sig = `${mode}|${filter}|${q}|${shown.filter((p) => p.lat !== undefined).length}`;
    if (sig !== fitted.current && layer.getLayers().length) {
      fitted.current = sig;
      map.fitBounds(layer.getBounds().pad(0.12), { maxZoom: 15 });
    }
  }, [ready, shown, mode, trip, num, tripPts, maxSales, filter, q]);

  const focus = (p: MapPoint) => {
    const m = markers.current.get(p.key);
    if (!m || p.lat === undefined || !mapRef.current) return;
    mapRef.current.flyTo([p.lat, p.lng!], Math.max(mapRef.current.getZoom(), 15), { duration: 0.6 });
    setTimeout(() => m.openPopup(), 650);
  };
  const toggleTrip = (k: string) => setTrip((t) => (t.includes(k) ? t.filter((x) => x !== k) : [...t, k]));
  const move = (i: number, d: -1 | 1) => setTrip((t) => { const n = [...t]; const j = i + d; if (j < 0 || j >= n.length) return t; [n[i], n[j]] = [n[j], n[i]]; return n; });
  /** Ordena las paradas por cercanía saliendo del depósito (la más cercana primero, después la más cercana a esa, etc.). */
  const sortByDistance = () => setTrip((t) => {
    const left = t.map((k) => points.find((p) => p.key === k)!).filter((p) => p && p.lat !== undefined);
    const noGeo = t.filter((k) => !left.some((p) => p.key === k));
    const out: string[] = [];
    let at = { lat: DEPOT.lat, lng: DEPOT.lng };
    while (left.length) {
      let bi = 0;
      for (let i = 1; i < left.length; i++) if (km(at, left[i] as { lat: number; lng: number }) < km(at, left[bi] as { lat: number; lng: number })) bi = i;
      const [n] = left.splice(bi, 1);
      out.push(n.key); at = { lat: n.lat!, lng: n.lng! };
    }
    return [...out, ...noGeo];
  });
  const tripKm = (() => {
    let d = 0, at = { lat: DEPOT.lat, lng: DEPOT.lng };
    for (const p of tripPts) if (p.lat !== undefined) { d += km(at, { lat: p.lat, lng: p.lng! }); at = { lat: p.lat, lng: p.lng! }; }
    return d * 1.35; // calles, no línea recta
  })();
  const gmaps = () => {
    const stops = tripPts.map((p) => `${p.address}, CABA`);
    const dest = stops[stops.length - 1];
    const way = stops.slice(0, -1).slice(0, 9).join("|");
    return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(DEPOT.address)}&destination=${encodeURIComponent(dest)}${way ? `&waypoints=${encodeURIComponent(way)}` : ""}&travelmode=driving`;
  };
  const tot = totals(tripPts);
  const printTrip = () => {
    const w = window.open("", "_blank");
    if (!w) return;
    const today = new Date().toLocaleDateString("es-AR");
    w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Hoja de ruta ${today}</title><style>
      body{font:14px/1.4 system-ui,sans-serif;color:#111;margin:24px}h1{font-size:20px;margin:0 0 4px}.sub{color:#555;margin-bottom:16px}
      .stop{border:1px solid #ccc;border-radius:8px;padding:10px 12px;margin-bottom:10px;break-inside:avoid}.n{display:inline-grid;place-items:center;width:24px;height:24px;border-radius:50%;background:#111;color:#fff;font-weight:700;margin-right:8px}
      table{width:100%;border-collapse:collapse;margin-top:6px}td{padding:3px 4px;border-top:1px solid #eee;vertical-align:top}td.q{width:120px;text-align:right;font-weight:600;white-space:nowrap}
      .firma{display:flex;gap:24px;margin-top:8px;color:#555;font-size:12px}.firma span{flex:1;border-top:1px solid #999;padding-top:2px}.tot{margin-top:16px}
    </style></head><body><h1>Hoja de ruta · ${today}</h1><div class="sub">Salida: ${esc(DEPOT.address)} · ${tripPts.length} paradas · ~${Math.round(tripKm)} km</div>
    ${tripPts.map((p, i) => `<div class="stop"><div><span class="n">${i + 1}</span><b>${esc(p.name)}</b> — ${esc(p.address)} <span style="color:${U[p.urgency].color}">· ${esc(dueText(p))}</span></div>
      <table>${p.stops.flatMap((s) => s.lines.length ? s.lines.map((l) => `<tr><td class="q">${esc(lineQty(l) || "—")}</td><td>${esc(l.product)}${l.note ? ` <i>(${esc(l.note)})</i>` : ""}${s.oc ? ` <small style="color:#777">OC ${esc(s.oc)}</small>` : ""}</td></tr>`) : [`<tr><td class="q">—</td><td>${esc(s.note ?? "")}${s.oc ? ` <small style="color:#777">OC ${esc(s.oc)}</small>` : ""}</td></tr>`]).join("")}</table>
      <div class="firma"><span>Recibió (firma y aclaración)</span><span>Hora</span></div></div>`).join("")}
    <div class="tot"><b>Total a cargar:</b> ${tot.rows.map((r) => `${r.qty.toLocaleString("es-AR")} ${esc(r.label)}`).join(" · ") || "—"}</div>
    <script>window.onload=()=>window.print()</script></body></html>`);
    w.document.close();
  };

  // --- Exportar a foto ---
  const [exporting, setExporting] = React.useState<string | null>(null);
  const [zoneSel, setZoneSel] = React.useState<string>("todas");
  const legendU = (Object.keys(U) as Urgency[]).map((k) => ({ color: U[k].color, label: U[k].label }));
  const toStop = (p: MapPoint, n: number | string, color?: string): ExportStop => ({
    n, color: color ?? U[p.urgency].color, name: p.name, address: p.address, lat: p.lat, lng: p.lng,
    status: dueText(p), statusColor: U[p.urgency].color,
    lines: p.stops.flatMap((s) => s.lines.length ? s.lines.map((l) => ({ qty: lineQty(l), text: [l.product, l.note].filter(Boolean).join(" · ") })) : s.note ? [{ qty: "", text: s.note }] : []),
    ocs: [...new Set(p.stops.map((s) => s.oc).filter(Boolean) as string[])],
  });
  const summary = (ps: MapPoint[]) => {
    const late = ps.filter((p) => p.urgency === "atrasada").length, soon = ps.filter((p) => p.urgency === "hoy" || p.urgency === "semana").length;
    return `${ps.length} lugar${ps.length === 1 ? "" : "es"} · ${ps.reduce((a, p) => a + p.stops.length, 0)} entregas · ${late} atrasado${late === 1 ? "" : "s"} · ${soon} vencen esta semana`;
  };
  const filterName = FILTERS.find(([k]) => k === filter)?.[1] ?? "Todo";
  const runExport = async (k: string, fn: () => Promise<void>) => {
    setExporting(k);
    try { await fn(); } catch (e) { toast.error((e as Error).message || "No se pudo armar la foto"); }
    setExporting(null);
  };
  const exportMap = () => runExport("mapa", async () => {
    const st = stamp();
    const ps = shown.filter((p) => p.stops.length);
    const b = await mapReportPng({
      title: `Entregas pendientes${filter !== "todo" ? ` · ${filterName}` : ""}${q ? ` · “${q}”` : ""}`,
      subtitle: `${summary(ps)} · al ${st.text}`,
      stops: ps.map((p) => toStop(p, num.get(p.key) ?? "")), legend: legendU, depot: DEPOT,
      footer: "Ibarra Insumos · fabricante y distribuidor · OC Track",
    });
    downloadBlob(b, `entregas-mapa-${st.file}.png`);
    toast.success("Foto del mapa descargada");
  });
  const exportTrip = () => runExport("viaje", async () => {
    const st = stamp();
    const b = await mapReportPng({
      title: `Viaje · ${tripPts.length} parada${tripPts.length === 1 ? "" : "s"} · ~${Math.round(tripKm)} km`,
      subtitle: `Salida: ${DEPOT.address} · Total a cargar: ${tot.rows.map((r) => `${r.qty.toLocaleString("es-AR")} ${r.label}`).join(" · ") || "—"} · ${st.text}`,
      stops: tripPts.map((p, i) => toStop(p, i + 1, "#3e63dd")), legend: [{ color: "#3e63dd", label: "Parada del viaje (en orden)" }, { color: "#2b2b33", label: "D = depósito (salida)" }],
      depot: DEPOT, route: tripPts.filter((p) => p.lat !== undefined).map((p) => ({ lat: p.lat!, lng: p.lng! })),
      footer: "Ibarra Insumos · fabricante y distribuidor · OC Track",
    });
    downloadBlob(b, `viaje-${st.file}.png`);
    toast.success("Foto del viaje descargada");
  });
  const exportZones = () => runExport("zonas", async () => {
    const st = stamp();
    const geo = shown.filter((p) => p.stops.length && p.lat !== undefined);
    const by = new Map<Zone, MapPoint[]>();
    for (const p of geo) { const z = zoneOf(p.lat!, p.lng!); by.set(z, [...(by.get(z) ?? []), p]); }
    const zones = (zoneSel === "todas" ? [...ZONES] : [zoneSel as Zone]).filter((z) => by.get(z)?.length);
    if (!zones.length) throw new Error("No hay entregas en esa zona");
    for (const z of zones) {
      const ps = by.get(z)!;
      const b = await mapReportPng({
        title: `Zona ${z} · entregas pendientes`,
        subtitle: `${ZONE_HINT[z]} · ${summary(ps)} · al ${st.text}`,
        stops: ps.map((p, i) => toStop(p, i + 1)), legend: legendU,
        footer: "Ibarra Insumos · fabricante y distribuidor · OC Track · zonas aproximadas por ubicación",
      });
      downloadBlob(b, `entregas-zona-${z.toLowerCase()}-${st.file}.png`);
      await new Promise((r) => setTimeout(r, 400));
    }
    toast.success(zones.length === 1 ? `Foto de la zona ${zones[0]} descargada` : `${zones.length} fotos descargadas, una por zona`);
  });
  const zoneCount = React.useMemo(() => {
    const c = new Map<string, number>();
    for (const p of shown) if (p.stops.length && p.lat !== undefined) { const z = zoneOf(p.lat, p.lng!); c.set(z, (c.get(z) ?? 0) + 1); }
    return c;
  }, [shown]);

  const counts = React.useMemo(() => {
    const c: Record<string, number> = { todo: 0, atrasada: 0, hoy: 0, semana: 0 };
    for (const p of points) if (p.stops.length) { c.todo++; if (p.urgency === "atrasada") c.atrasada++; if (p.urgency === "hoy") c.hoy++; if (["atrasada", "hoy", "semana"].includes(p.urgency)) c.semana++; }
    return c;
  }, [points]);
  const noGeo = shown.filter((p) => p.lat === undefined).length;

  return (
    <div className="space-y-3">
      {/* Barra de herramientas */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-xl bg-field p-1">
          {([["entregas", "Entregas", Truck], ["ventas", "Ventas del año", MapIcon]] as const).map(([k, l, Icon]) => (
            <button key={k} type="button" onClick={() => setMode(k)} className={cn("inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium", mode === k ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg")}>
              <Icon className="size-4" /> {l}
            </button>
          ))}
        </div>
        {mode === "entregas" && FILTERS.map(([k, l]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            className={cn("rounded-full px-3 py-1.5 text-xs font-medium", filter === k ? "bg-primary text-primary-fg" : "bg-field text-fg-muted hover:text-fg")}>
            {l} · {counts[k]}
          </button>
        ))}
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Organismo, barrio, calle, producto u OC" className="h-9 pl-9" />
        </div>
      </div>

      {mode === "entregas" && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-card-border bg-surface px-3 py-2">
          <span className="inline-flex items-center gap-1.5 text-sm font-medium"><Camera className="size-4" /> Exportar foto</span>
          <Button size="sm" variant="secondary" loading={exporting === "mapa"} disabled={!!exporting} onClick={exportMap}>Mapa con la lista</Button>
          <span className="text-fg-subtle">·</span>
          <select value={zoneSel} onChange={(e) => setZoneSel(e.target.value)} className="h-8 rounded-lg border border-card-border bg-field px-2 text-sm" aria-label="Zona">
            <option value="todas">Todas las zonas (una foto por zona)</option>
            {ZONES.map((z) => <option key={z} value={z}>Zona {z} ({zoneCount.get(z) ?? 0})</option>)}
          </select>
          <Button size="sm" variant="secondary" loading={exporting === "zonas"} disabled={!!exporting} onClick={exportZones}>Por zona</Button>
          {tripPts.length > 0 && <><span className="text-fg-subtle">·</span><Button size="sm" loading={exporting === "viaje"} disabled={!!exporting} onClick={exportTrip}>Viaje armado</Button></>}
          <span className="ml-auto hidden text-xs text-fg-subtle xl:inline">Sale con los filtros y la búsqueda que tengas puestos.</span>
        </div>
      )}

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* Mapa */}
        <div className="overflow-hidden rounded-2xl border border-card-border">
          <style>{`.oct-dark-tiles{filter:invert(1) hue-rotate(180deg) brightness(.85) contrast(.9) saturate(.6)}`}</style>
          <div ref={el} className="h-[68vh] min-h-96 w-full bg-[#1b1b1f]" />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-surface px-4 py-2 text-xs text-fg-muted">
            {mode === "entregas" ? (
              <>
                {(Object.keys(U) as Urgency[]).map((k) => <span key={k} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: U[k].color }} /> {U[k].label}</span>)}
                <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-[#3e63dd]" /> En el viaje</span>
              </>
            ) : <span>El tamaño del círculo es cuánto te compró cada lugar este año.</span>}
            {(status || noGeo > 0) && <span className="ml-auto text-fg-subtle">{status || `${noGeo} sin ubicar en el mapa`}</span>}
          </div>
        </div>

        {/* Panel lateral */}
        <div className="flex max-h-[calc(68vh+2.25rem)] min-h-96 flex-col overflow-hidden rounded-2xl border border-card-border bg-surface">
          {mode === "entregas" && (
            <div className={cn("border-b border-border p-3", tripPts.length ? "bg-[#3e63dd]/10" : "")}>
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-sm font-semibold"><Route className="size-4" /> Viaje {tripPts.length ? `· ${tripPts.length} parada${tripPts.length === 1 ? "" : "s"} · ~${Math.round(tripKm)} km` : ""}</p>
                {tripPts.length > 0 && <button type="button" onClick={() => setTrip([])} className="text-xs text-fg-subtle hover:text-fg">Vaciar</button>}
              </div>
              {!tripPts.length ? (
                <p className="mt-1 text-xs text-fg-muted">Tocá <b>+</b> en las paradas para armar el viaje. Te ordena el recorrido, suma lo que hay que cargar y te da la hoja de ruta para imprimir.</p>
              ) : (
                <>
                  <ol className="mt-2 space-y-1">
                    {tripPts.map((p, i) => (
                      <li key={p.key} className="flex items-center gap-2 text-sm">
                        <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#3e63dd] text-[11px] font-bold text-white">{i + 1}</span>
                        <button type="button" onClick={() => focus(p)} className="min-w-0 flex-1 truncate text-left hover:underline">{p.name}</button>
                        <button type="button" aria-label="Subir" onClick={() => move(i, -1)} className="text-fg-subtle hover:text-fg disabled:opacity-30" disabled={!i}><ArrowUp className="size-3.5" /></button>
                        <button type="button" aria-label="Bajar" onClick={() => move(i, 1)} className="text-fg-subtle hover:text-fg disabled:opacity-30" disabled={i === tripPts.length - 1}><ArrowDown className="size-3.5" /></button>
                        <button type="button" aria-label="Sacar del viaje" onClick={() => toggleTrip(p.key)} className="text-fg-subtle hover:text-danger"><X className="size-3.5" /></button>
                      </li>
                    ))}
                  </ol>
                  <div className="mt-2 rounded-lg bg-field px-2.5 py-2 text-xs">
                    <p className="font-medium">Total a cargar</p>
                    <p className="mt-0.5 text-fg-muted">{tot.rows.map((r) => `${r.qty.toLocaleString("es-AR")} ${r.label}`).join(" · ") || "Sin cantidades cargadas"}{tot.sinCantidad ? ` · ${tot.sinCantidad} renglón${tot.sinCantidad === 1 ? "" : "es"} sin cantidad` : ""}</p>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {tripPts.length > 1 && <Button size="sm" variant="secondary" onClick={sortByDistance}><Route /> Ordenar por cercanía</Button>}
                    <Button size="sm" variant="secondary" asChild><a href={gmaps()} target="_blank" rel="noreferrer"><Navigation /> Abrir en Google Maps</a></Button>
                    <Button size="sm" onClick={printTrip}><Printer /> Hoja de ruta</Button>
                  </div>
                  {tripPts.length > 10 && <p className="mt-1 text-[11px] text-warn">Google Maps abre hasta 10 paradas por vez.</p>}
                </>
              )}
            </div>
          )}

          <ul className="flex-1 divide-y divide-border overflow-y-auto">
            {!shown.length && <li className="px-4 py-10 text-center text-sm text-fg-muted">{q ? "Nada coincide con la búsqueda." : mode === "ventas" ? "Sin ventas este año." : "No hay entregas en este filtro."}</li>}
            {shown.map((p) => {
              const inTrip = trip.includes(p.key);
              return (
                <li key={p.key} id={`stop-${p.key}`} className={cn("px-3 py-3", inTrip && "bg-[#3e63dd]/5")}>
                  <div className="flex items-start gap-2.5">
                    {mode === "entregas"
                      ? <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-bold text-white" style={{ background: U[p.urgency].color }}>{num.get(p.key)}</span>
                      : <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-[#3e9b4f]/20 text-[11px] font-bold text-[#3e9b4f]">{num.get(p.key)}</span>}
                    <div className="min-w-0 flex-1">
                      <button type="button" onClick={() => focus(p)} className="block w-full text-left">
                        <span className="block text-sm font-semibold leading-snug hover:underline">{p.name}</span>
                        <span className="block truncate text-xs text-fg-subtle">{p.address}{p.lat === undefined ? " · sin ubicar" : ""}</span>
                      </button>
                      {mode === "ventas" ? (
                        <p className="mt-1 text-xs"><b className="tabular-nums">{money(p.sales)}</b> <span className="text-fg-subtle">en {p.salesOrders} OC este año</span></p>
                      ) : (
                        <>
                          <p className="mt-0.5 text-xs font-medium" style={{ color: U[p.urgency].color }}>{dueText(p)}</p>
                          <ul className="mt-1.5 space-y-0.5 text-xs">
                            {p.stops.flatMap((s) => s.lines.length
                              ? s.lines.map((l, i) => <li key={`${s.id}-${i}`} className="flex gap-2"><span className="w-20 shrink-0 text-right font-semibold tabular-nums">{lineQty(l) || "—"}</span><span className="min-w-0 flex-1">{l.product}{l.note ? <span className="text-fg-subtle"> · {l.note}</span> : null}</span></li>)
                              : s.note ? [<li key={s.id} className="text-fg-muted">{s.note}</li>] : []).slice(0, 12)}
                          </ul>
                          {p.stops.some((s) => s.oc) && <p className="mt-1 truncate text-[11px] text-fg-subtle">OC {[...new Set(p.stops.map((s) => s.oc).filter(Boolean))].join(" · ")}</p>}
                        </>
                      )}
                    </div>
                    {mode === "entregas" && (
                      <button type="button" onClick={() => toggleTrip(p.key)} aria-label={inTrip ? "Sacar del viaje" : "Agregar al viaje"}
                        className={cn("grid size-8 shrink-0 place-items-center rounded-lg border", inTrip ? "border-[#3e63dd] bg-[#3e63dd] text-white" : "border-card-border text-fg-muted hover:text-fg")}>
                        {inTrip ? <Check className="size-4" /> : <Plus className="size-4" />}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}

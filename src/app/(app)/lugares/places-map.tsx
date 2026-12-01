"use client";
import * as React from "react";
import "leaflet/dist/leaflet.css";
import type * as Leaflet from "leaflet";
import { geocodeAddresses } from "./actions";

export type MapPoint = { key: string; address: string; name: string; href: string; pending: number; late: boolean; detail: string; lat?: number; lng?: number };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Mapa de los lugares con entregas pendientes. Las direcciones nuevas se ubican solas la primera vez. */
export function PlacesMap({ points }: { points: MapPoint[] }) {
  const el = React.useRef<HTMLDivElement>(null);
  const [status, setStatus] = React.useState("");
  React.useEffect(() => {
    let map: Leaflet.Map | null = null;
    let stop = false;
    (async () => {
      const L = await import("leaflet");
      if (stop || !el.current) return;
      map = L.map(el.current, { zoomControl: true }).setView([-34.615, -58.44], 12);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
      const layer = L.featureGroup().addTo(map);
      const add = (p: MapPoint) => {
        if (p.lat === undefined || p.lng === undefined) return;
        const color = p.late ? "#e5484d" : "#f5a524";
        L.circleMarker([p.lat, p.lng], { radius: 9 + Math.min(p.pending, 6), color: "#fff", weight: 2, fillColor: color, fillOpacity: 0.95 })
          .bindPopup(`<b>${esc(p.name)}</b><br><span style="color:#666">${esc(p.address)}</span><br>${p.pending} para llevar${p.late ? " · <b style='color:#e5484d'>atrasada</b>" : ""}${p.detail ? `<br><small>${esc(p.detail)}</small>` : ""}<br><a href="${p.href}">Abrir carpeta →</a> · <a target="_blank" rel="noreferrer" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(p.address + ", CABA")}">Cómo llegar</a>`)
          .addTo(layer);
      };
      points.forEach(add);
      const fit = () => { if (map && layer.getLayers().length) map.fitBounds(layer.getBounds().pad(0.15), { maxZoom: 15 }); };
      fit();
      // ubicar las direcciones que faltan
      let todo = points.filter((p) => p.lat === undefined);
      while (!stop && todo.length) {
        setStatus(`Ubicando ${todo.length} dirección${todo.length === 1 ? "" : "es"} en el mapa…`);
        const r = await geocodeAddresses(todo.map((p) => p.address)).catch(() => null);
        if (!r || stop) break;
        const got = new Map(r.found.map((f) => [f.key, f]));
        for (const p of todo) { const g = got.get(p.key); if (g) add({ ...p, lat: g.lat, lng: g.lng }); }
        fit();
        todo = todo.filter((p) => !got.has(p.key));
        if (!r.left) break;
      }
      if (!stop) setStatus("");
    })();
    return () => { stop = true; map?.remove(); };
  }, [points]);
  return (
    <div className="overflow-hidden rounded-2xl border border-card-border">
      <div ref={el} className="h-[60vh] min-h-80 w-full bg-field" />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-surface px-4 py-2 text-xs text-fg-muted">
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-[#e5484d]" /> Atrasada</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-[#f5a524]" /> Pendiente</span>
        <span>El tamaño del punto es la cantidad de entregas.</span>
        {status && <span className="ml-auto text-fg-subtle">{status}</span>}
      </div>
    </div>
  );
}

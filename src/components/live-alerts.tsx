"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { liveAlerts } from "@/lib/live-alerts-actions";
import { playFor } from "@/lib/sounds";

const EVERY = 30_000;

/**
 * Mientras el sistema está abierto, revisa cada 30 s si entró una venta, pregunta o reclamo de Mercado Libre
 * y lo avisa en pantalla (con sonido). Si la pestaña está en segundo plano, además manda la notificación del sistema.
 */
export function LiveAlerts() {
  const router = useRouter();
  const since = React.useRef<string>(new Date().toISOString());
  const seen = React.useRef(new Set<string>());

  React.useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const r = await liveAlerts(since.current);
        if (!alive) return;
        since.current = r.now;
        const fresh = r.alerts.filter((a) => !seen.current.has(a.id));
        if (!fresh.length) return;
        fresh.forEach((a) => seen.current.add(a.id));
        // un solo sonido por vuelta: el más importante (reclamo > venta > pregunta)
        playFor(fresh.find((a) => a.kind === "reclamo")?.kind ?? fresh.find((a) => a.kind === "venta")?.kind ?? fresh[0].kind);
        for (const a of fresh) {
          const url = a.url ?? "/mercadolibre/panel";
          toast(a.title, {
            description: a.detail ?? undefined, duration: 20_000,
            action: { label: "Ver", onClick: () => router.push(url) },
          });
          if (document.visibilityState === "hidden" && "Notification" in window && Notification.permission === "granted") {
            navigator.serviceWorker?.getRegistration().then((reg) => reg?.showNotification(a.title, { body: a.detail ?? "", tag: `ml-${a.id}`, data: { url }, icon: "/icons/icon-192.png" })).catch(() => null);
          }
        }
        router.refresh();
      } catch { /* sin conexión: reintenta en la próxima vuelta */ }
    };
    const id = window.setInterval(tick, EVERY);
    const onVisible = () => { if (document.visibilityState === "visible") void tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { alive = false; window.clearInterval(id); document.removeEventListener("visibilitychange", onVisible); };
  }, [router]);

  return null;
}

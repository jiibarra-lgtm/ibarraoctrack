"use client";
import * as React from "react";
import { Play } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { SOUNDS, loadSounds, playSound, saveSounds, type AlertKind, type SoundId } from "@/lib/sounds";

const KINDS: { k: AlertKind; label: string }[] = [
  { k: "venta", label: "Venta" }, { k: "pregunta", label: "Pregunta" }, { k: "reclamo", label: "Reclamo" },
];

const noop = () => () => {};
/** Sonido de cada aviso (se guarda en esta PC / celular). Suena con el sistema abierto. */
export function SoundSettings() {
  // sólo en el navegador: lo elegido vive en este dispositivo
  const client = React.useSyncExternalStore(noop, () => true, () => false);
  return client ? <Inner /> : null;
}

function Inner() {
  const [s, setS] = React.useState(loadSounds);
  const set = (k: AlertKind, v: SoundId) => { const n = { ...s, [k]: v }; setS(n); saveSounds(n); playSound(v, n.volume); };
  return (
    <Card>
      <CardHeader title="Sonidos de los avisos" description="Suenan cuando entra una venta, pregunta o reclamo con el sistema abierto. Se guardan en este dispositivo." />
      <CardBody className="space-y-4">
        {KINDS.map(({ k, label }) => (
          <div key={k}>
            <p className="mb-1.5 text-sm font-medium">{label}</p>
            <div className="flex flex-wrap gap-1.5">
              {SOUNDS.map((o) => (
                <button key={o.id} type="button" title={o.hint} onClick={() => set(k, o.id)}
                  className={cn("inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs", s[k] === o.id ? "border-brand bg-brand/10 font-medium text-fg" : "border-card-border text-fg-muted hover:text-fg")}>
                  {o.id !== "ninguno" && <Play className="size-3" />}{o.label}
                </button>
              ))}
            </div>
          </div>
        ))}
        <label className="flex items-center gap-3 text-sm">
          <span className="text-fg-muted">Volumen</span>
          <input type="range" min={0.1} max={1} step={0.1} value={s.volume} className="w-40"
            onChange={(e) => { const n = { ...s, volume: Number(e.target.value) }; setS(n); saveSounds(n); }}
            onPointerUp={() => playSound(s.venta, s.volume)} />
        </label>
        <p className="text-[11px] text-fg-subtle">El navegador sólo deja sonar después de que tocaste algo en la página: si dejás el sistema abierto todo el día, hacé un clic al abrirlo. Las notificaciones del celular con la app cerrada usan el sonido del teléfono.</p>
      </CardBody>
    </Card>
  );
}

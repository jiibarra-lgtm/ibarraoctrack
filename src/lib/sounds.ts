/**
 * Sonidos de los avisos (venta, pregunta, reclamo), generados en el navegador: sin archivos que bajar.
 * La elección se guarda en este dispositivo (cada PC o celular puede tener los suyos).
 */
export type SoundId = "caja" | "moneda" | "campana" | "fanfarria" | "ding" | "alerta" | "ninguno";
export type AlertKind = "venta" | "pregunta" | "reclamo";

export const SOUNDS: { id: SoundId; label: string; hint: string }[] = [
  { id: "caja", label: "Caja registradora", hint: "Cha-ching: el clásico de venta" },
  { id: "moneda", label: "Moneda", hint: "Dos notas rápidas, alegre" },
  { id: "campana", label: "Campana de mostrador", hint: "Un ring limpio" },
  { id: "fanfarria", label: "Fanfarria", hint: "Cuatro notas que suben: ¡vendiste!" },
  { id: "ding", label: "Ding", hint: "Corto y discreto" },
  { id: "alerta", label: "Alerta", hint: "Dos tonos graves, para lo urgente" },
  { id: "ninguno", label: "Sin sonido", hint: "" },
];

export const DEFAULT_SOUNDS: Record<AlertKind, SoundId> = { venta: "caja", pregunta: "ding", reclamo: "alerta" };
const KEY = "octrack:sonidos";

export function loadSounds(): Record<AlertKind, SoundId> & { volume: number } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Record<AlertKind, SoundId>> & { volume?: number };
    const ok = (s: unknown, d: SoundId) => (SOUNDS.some((x) => x.id === s) ? (s as SoundId) : d);
    return { venta: ok(v.venta, DEFAULT_SOUNDS.venta), pregunta: ok(v.pregunta, DEFAULT_SOUNDS.pregunta), reclamo: ok(v.reclamo, DEFAULT_SOUNDS.reclamo), volume: typeof v.volume === "number" ? Math.min(1, Math.max(0.1, v.volume)) : 0.8 };
  } catch { return { ...DEFAULT_SOUNDS, volume: 0.8 }; }
}
export function saveSounds(v: Record<AlertKind, SoundId> & { volume: number }) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* sin almacenamiento */ }
}

let shared: AudioContext | null = null;
function ctx() {
  const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!C) return null;
  if (!shared || shared.state === "closed") shared = new C();
  if (shared.state === "suspended") void shared.resume().catch(() => null);
  return shared;
}

/** Una nota con ataque rápido y caída. */
function tone(c: AudioContext, out: AudioNode, freq: number, at: number, dur: number, type: OscillatorType = "sine", peak = 0.3) {
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, at);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(out); o.start(at); o.stop(at + dur + 0.02);
}
/** Ruido corto filtrado (el "cha" de la caja). */
function noise(c: AudioContext, out: AudioNode, at: number, dur: number, peak = 0.25) {
  const len = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  f.type = "bandpass"; f.frequency.value = 3500; f.Q.value = 0.8;
  g.gain.setValueAtTime(peak, at);
  s.buffer = buf; s.connect(f).connect(g).connect(out); s.start(at);
}

export function playSound(id: SoundId, volume = 0.8) {
  if (id === "ninguno") return;
  try {
    const c = ctx();
    if (!c) return;
    const out = c.createGain(); out.gain.value = volume; out.connect(c.destination);
    const t = c.currentTime + 0.02;
    switch (id) {
      case "caja": // cha-ching
        noise(c, out, t, 0.08, 0.35);
        tone(c, out, 1568, t + 0.09, 0.35, "triangle", 0.18);
        tone(c, out, 2637, t + 0.11, 0.9, "sine", 0.22);
        tone(c, out, 3951, t + 0.11, 0.6, "sine", 0.08);
        tone(c, out, 2093, t + 0.2, 1.0, "sine", 0.2);
        tone(c, out, 3136, t + 0.2, 0.7, "sine", 0.07);
        break;
      case "moneda":
        tone(c, out, 988, t, 0.09, "square", 0.12);
        tone(c, out, 1319, t + 0.08, 0.45, "square", 0.12);
        break;
      case "campana": // parciales inarmónicos, como una campanita de mostrador
        for (const [k, a, d] of [[1, 0.3, 1.4], [2.76, 0.12, 0.9], [5.4, 0.06, 0.5], [8.93, 0.03, 0.3]] as const) tone(c, out, 1175 * k, t, d, "sine", a);
        break;
      case "fanfarria":
        [523, 659, 784].forEach((f, i) => tone(c, out, f, t + i * 0.1, 0.18, "triangle", 0.22));
        tone(c, out, 1047, t + 0.3, 0.7, "triangle", 0.26);
        tone(c, out, 1568, t + 0.3, 0.5, "sine", 0.06);
        break;
      case "ding":
        tone(c, out, 880, t, 0.12, "sine", 0.25);
        tone(c, out, 1320, t + 0.12, 0.45, "sine", 0.25);
        break;
      case "alerta":
        for (const k of [0, 0.32]) { tone(c, out, 440, t + k, 0.14, "square", 0.1); tone(c, out, 330, t + k + 0.15, 0.16, "square", 0.1); }
        break;
    }
  } catch { /* sin sonido */ }
}

/** Sonido del tipo de aviso según lo elegido en este dispositivo. */
export function playFor(kind: string) {
  const s = loadSounds();
  const k = (["venta", "pregunta", "reclamo"].includes(kind) ? kind : "pregunta") as AlertKind;
  playSound(s[k], s.volume);
}

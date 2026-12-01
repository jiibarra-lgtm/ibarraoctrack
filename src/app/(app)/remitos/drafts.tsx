"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarClock, FilePen, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { deleteRemitoDraft } from "./actions";

type D = { id: string; title: string; scheduled_for: string | null; updated_at: string };
const dmy = (d: string) => d.split("-").reverse().slice(0, 2).join("/");
const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 60 ? `hace ${Math.max(m, 1)} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`;
};

/** Remitos a medio hacer y programados: tocás y seguís donde lo dejaste (en este u otro dispositivo). */
export function DraftList({ drafts, today }: { drafts: D[]; today: string }) {
  const router = useRouter();
  const [gone, setGone] = React.useState<Set<string>>(new Set());
  const list = drafts.filter((d) => !gone.has(d.id));
  if (!list.length) return null;
  const due = list.filter((d) => d.scheduled_for && d.scheduled_for <= today);
  return (
    <div className="mb-5 overflow-hidden rounded-2xl border border-card-border bg-surface">
      <p className="flex items-center justify-between border-b border-border px-4 py-2.5 text-sm font-semibold sm:px-5">
        <span>Remitos sin terminar <span className="font-normal text-fg-subtle">· {list.length}</span></span>
        {due.length > 0 && <span className="rounded-full bg-warn-soft px-2 py-0.5 text-xs font-medium text-warn">{due.length} para hoy</span>}
      </p>
      <ul className="divide-y divide-border">
        {list.map((d) => {
          const isDue = d.scheduled_for && d.scheduled_for <= today;
          return (
            <li key={d.id} className="flex items-center gap-2 pr-2">
              <Link href={`/remitos?borrador=${d.id}`} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5 hover:bg-surface-2/60 sm:px-5">
                {d.scheduled_for ? <CalendarClock className={cn("size-4 shrink-0", isDue ? "text-warn" : "text-fg-subtle")} /> : <FilePen className="size-4 shrink-0 text-fg-subtle" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{d.title || "Sin destinatario"}</span>
                  <span className={cn("block text-xs", isDue ? "font-medium text-warn" : "text-fg-subtle")}>
                    {d.scheduled_for ? (isDue ? (d.scheduled_for < today ? `Era para el ${dmy(d.scheduled_for)}: emitilo` : "Para hoy: emitilo e imprimilo") : `Programado para el ${dmy(d.scheduled_for)}`) : `Borrador · ${ago(d.updated_at)}`}
                  </span>
                </span>
                <span className="shrink-0 text-xs font-medium text-brand">Seguir →</span>
              </Link>
              <button type="button" aria-label="Borrar borrador" className="grid size-8 shrink-0 place-items-center rounded-lg text-fg-subtle hover:bg-danger-soft hover:text-danger"
                onClick={async () => { setGone((g) => new Set(g).add(d.id)); await deleteRemitoDraft(d.id); router.refresh(); }}>
                <Trash2 className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

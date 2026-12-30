"use client";
import * as React from "react";
import Link from "next/link";
import { Clock, Download, Mail, MapPin, Phone, Search, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, EmptyState } from "@/components/ui/primitives";
import { CopyButton } from "@/components/copy-button";
import { formatDate } from "@/lib/format";
import { toCsv, toVcf, type OrgContacts } from "@/lib/contacts";

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const telHref = (d: string) => `tel:${d.length === 8 ? `+5411${d}` : d.length === 10 ? `+54${d}` : d}`;
const mapsUrl = (a: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${a}, CABA`)}`;
function download(name: string, text: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function ContactsView({ list }: { list: OrgContacts[] }) {
  const [q, setQ] = React.useState("");
  const t = fold(q.trim());
  const shown = !t ? list : list.filter((o) => fold([o.name, o.jurisdiction, ...o.phones.map((p) => `${p.display} ${p.digits}`), ...o.people.map((p) => `${p.name} ${p.role}`), ...o.emails, ...o.addresses.map((a) => a.text), ...o.sectors.map((a) => a.text)].join(" ")).includes(t));
  const withPhone = list.filter((o) => o.phones.length).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar hospital, persona, teléfono, sector…" className="h-11 w-full rounded-xl border border-card-border bg-field pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        </div>
        <Button variant="secondary" onClick={() => download("contactos-organismos.vcf", toVcf(shown), "text/vcard")}><Download /> Guardar en el celular (.vcf)</Button>
        <Button variant="secondary" onClick={() => download("contactos-organismos.csv", toCsv(shown), "text/csv;charset=utf-8")}><Download /> Excel (.csv)</Button>
      </div>
      <p className="text-xs text-fg-subtle">{list.length} organismos · {withPhone} con teléfono · {list.reduce((a, o) => a + o.people.length, 0)} personas{t ? ` · mostrando ${shown.length}` : ""}</p>
      {!shown.length ? <EmptyState icon={<UserRound />} title="No encontré contactos" description="Probá con otra palabra." /> : (
        <div className="grid gap-3 lg:grid-cols-2">
          {shown.map((o) => (
            <Card key={o.key} className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">{o.name}</p>
                  <p className="text-xs text-fg-subtle">
                    {o.jurisdiction && o.jurisdiction !== o.name ? o.jurisdiction : ""}{o.cuit ? ` · CUIT ${o.cuit}` : ""} · {o.orders} OC
                    {o.lastOrder && <> · última <Link href={`/ordenes/${o.lastOrder.id}`} className="font-mono hover:underline">{o.lastOrder.number}</Link>{o.lastOrder.date ? ` (${formatDate(o.lastOrder.date)})` : ""}</>}
                  </p>
                </div>
              </div>
              <div className="mt-3 space-y-2 text-sm">
                {o.phones.map((p) => (
                  <div key={p.digits} className="flex items-center gap-2">
                    <Phone className="size-4 shrink-0 text-fg-subtle" />
                    <a href={telHref(p.digits)} className="font-medium tabular-nums hover:underline">{p.display}</a>
                    <span className="text-xs text-fg-subtle">{p.where.join(" y ")} · en {p.times} OC</span>
                    <CopyButton text={p.display} label="" />
                  </div>
                ))}
                {o.people.map((p) => (
                  <div key={p.name} className="flex items-center gap-2">
                    <UserRound className="size-4 shrink-0 text-fg-subtle" />
                    <span>{p.name}</span>{p.role && <span className="text-xs text-fg-subtle">{p.role}{p.last ? ` · ${/coordinar/i.test(p.role) ? "figura en OC del" : "firmó el"} ${formatDate(p.last)}` : ""}</span>}
                  </div>
                ))}
                {o.emails.map((e) => (
                  <div key={e} className="flex items-center gap-2"><Mail className="size-4 shrink-0 text-fg-subtle" /><span className="select-all">{e}</span><CopyButton text={e} label="" /></div>
                ))}
                {o.addresses.slice(0, 3).map((a) => (
                  <a key={a.text} href={mapsUrl(a.text)} target="_blank" rel="noreferrer" className="flex items-center gap-2 hover:underline"><MapPin className="size-4 shrink-0 text-fg-subtle" />{a.text}</a>
                ))}
                {o.sectors.length > 0 && <p className="pl-6 text-xs text-fg-muted">Sectores: {o.sectors.slice(0, 8).map((a) => a.text).join(" · ")}</p>}
                {o.hours.map((h) => <div key={h} className="flex items-start gap-2 text-fg-muted"><Clock className="mt-0.5 size-4 shrink-0 text-fg-subtle" />{h}</div>)}
                {!o.phones.length && !o.people.length && !o.addresses.length && <p className="text-xs text-fg-subtle">Las OC de este organismo no traen datos de contacto.</p>}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

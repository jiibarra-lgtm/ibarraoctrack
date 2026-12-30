/**
 * Cartera de contactos armada con lo que ya trae cada OC: teléfonos de compras y de entrega,
 * direcciones y sectores, horarios de recepción, autorizantes (nombre y cargo) y mails que aparezcan en las notas.
 */
export type ContactPhone = { display: string; digits: string; where: string[]; times: number; last: string | null };
export type ContactPerson = { name: string; role: string; last: string | null };
export type ContactPlace = { text: string; times: number };
export type OrgContacts = {
  key: string; name: string; customerId: string | null; cuit: string | null; jurisdiction: string | null;
  phones: ContactPhone[]; people: ContactPerson[]; emails: string[]; addresses: ContactPlace[]; sectors: ContactPlace[]; hours: string[];
  orders: number; lastOrder: { id: string; number: string; date: string | null } | null;
};

export type PoForContacts = {
  id: string; bac_number: string | null; issue_date: string | null; customer_id: string | null; dependencia: string | null; jurisdiction: string | null;
  buyer_phone: string | null; buyer_address: string | null; buyer_notes: string | null; delivery_place: string | null;
  authorizers: { nombre?: string; cargo?: string; fecha?: string }[] | null;
};
export type ItemForContacts = { purchase_order_id: string; delivery_phone: string | null; delivery_address: string | null; delivery_notes: string | null };

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const HOURS = /(\b\d{1,2}(?:[:.]\d{2})?\s*(?:a|-|y)\s*\d{1,2}(?:[:.]\d{2})?\s*(?:hs?|horas)\b|\bhorario\b|\bde\s+lunes\b|\bl\s*a\s*v\b|\blunes a viernes\b)/i;
/** Palabras que indican un sector dentro del hospital y no una dirección de calle. */
const looksLikeStreet = (s: string) => /\d{2,}/.test(s) && /[a-z]{3,}/i.test(s);
const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s(./-])([a-záéíóúñ])/g, (_, a, b) => a + b.toUpperCase());
export const cleanOrgName = (s: string) => s.replace(/^\s*\d+\s*-\s*/, "").replace(/\bHTAL[.,]?\s*/i, "Hospital ").replace(/\s+/g, " ").trim();

/** Separa "4809-2030 / 4809-2031 int 123" en teléfonos sueltos. */
export function splitPhones(raw: string | null | undefined): { display: string; digits: string }[] {
  if (!raw) return [];
  return raw.split(/\s*(?:\/|;|,|\by\b|\bó\b|\bo\b)\s*/i).map((p) => p.trim()).filter(Boolean).map((p) => {
    const clean = p.replace(/^(?:tel[eé]fono|tel|cel(?:ular)?|whatsapp|wsp)\.?\s*:?\s*/i, "");
    const digits = clean.replace(/\D/g, "");
    return { display: clean.replace(/\s+/g, " "), digits };
  }).filter((p) => p.digits.length >= 7 && p.digits.length <= 15);
}
/** Mismo número escrito distinto ("4809-2030", "011 4809 2030", "1148092030") → misma clave. */
export const phoneKey = (d: string) => d.replace(/^(?:54)?(?:0)?(?:11)?(?=\d{8}$)/, "").slice(-10);

export function buildContacts(pos: PoForContacts[], items: ItemForContacts[], customers: Map<string, { name: string; cuit: string | null }>): OrgContacts[] {
  const byPo = new Map<string, ItemForContacts[]>();
  for (const i of items) byPo.set(i.purchase_order_id, [...(byPo.get(i.purchase_order_id) ?? []), i]);
  const orgs = new Map<string, OrgContacts & { _phones: Map<string, ContactPhone>; _people: Map<string, ContactPerson>; _addr: Map<string, ContactPlace>; _sect: Map<string, ContactPlace>; _hours: Set<string>; _emails: Set<string> }>();
  const sorted = [...pos].sort((a, b) => (b.issue_date ?? "").localeCompare(a.issue_date ?? ""));
  for (const p of sorted) {
    const cust = p.customer_id ? customers.get(p.customer_id) : undefined;
    const key = p.customer_id ?? fold(cleanOrgName(p.dependencia ?? "sin organismo"));
    let o = orgs.get(key);
    if (!o) {
      o = {
        key, name: cleanOrgName(cust?.name || p.dependencia || "Sin organismo"), customerId: p.customer_id, cuit: cust?.cuit ?? null, jurisdiction: p.jurisdiction ? cleanOrgName(p.jurisdiction) : null,
        phones: [], people: [], emails: [], addresses: [], sectors: [], hours: [], orders: 0, lastOrder: null,
        _phones: new Map(), _people: new Map(), _addr: new Map(), _sect: new Map(), _hours: new Set(), _emails: new Set(),
      };
      orgs.set(key, o);
    }
    o.orders++;
    o.lastOrder ??= { id: p.id, number: p.bac_number ?? "", date: p.issue_date };
    const addPhone = (raw: string | null, where: string) => {
      for (const ph of splitPhones(raw)) {
        const k = phoneKey(ph.digits);
        const cur = o!._phones.get(k) ?? { display: ph.display, digits: ph.digits, where: [], times: 0, last: p.issue_date };
        cur.times++;
        if (!cur.where.includes(where)) cur.where.push(where);
        o!._phones.set(k, cur);
      }
    };
    const PHONE_IN_TEXT = /(?:\+?54\s?9?\s?)?(?:\(?0?11\)?[\s-]?(?:15[\s-]?)?)?\d{4}[\s-]?\d{4}/g;
    const PERSON = /[Cc]oordinar(?:\s+(?:[Ll]a\s+)?[Ee]ntrega)?\s+[Cc]on\s+(?:el\s+|la\s+|[Ss]r\.?\s+|[Ss]ra\.?\s+)?([A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+){1,2})/g;
    const scan = (t: string) => {
      for (const m of t.matchAll(PERSON)) {
        const name = m[1].trim();
        if (/^(direcci|depart|divisi|secci|servicio|area|área|oficina|el |la )/i.test(name) || /contacto|contcto|coordinar|entrega/i.test(name)) continue;
        const k = fold(name);
        if (!o!._people.has(k)) o!._people.set(k, { name: titleCase(name), role: "Contacto para coordinar la entrega", last: p.issue_date });
      }
    };
    const addPlace = (raw: string | null) => {
      let t = (raw ?? "").replace(/\s+/g, " ").trim();
      if (!t) return;
      scan(t);
      // teléfonos escritos dentro de la dirección ("Cel: 1123424167")
      for (const m of t.match(PHONE_IN_TEXT) ?? []) addPhone(m, "Entrega");
      t = t.replace(/(?:tel[eé]fono|tel|cel(?:ular)?)\.?\s*:?\s*/gi, "").replace(PHONE_IN_TEXT, "").replace(/[\s,.:;-]+$/, "").trim();
      if (!t || t.length < 3 || /^(coordinar con|a coordinar|x+|-+|s\/?d|sin dato)/i.test(t)) return;
      const map = looksLikeStreet(t) ? o!._addr : o!._sect;
      const k = fold(t).replace(/[^a-z0-9]/g, "");
      const cur = map.get(k) ?? { text: looksLikeStreet(t) ? titleCase(t) : t[0].toUpperCase() + t.slice(1).toLowerCase(), times: 0 };
      cur.times++;
      map.set(k, cur);
    };
    const notes = (t: string | null) => {
      if (!t) return;
      scan(t);
      for (const m of t.match(EMAIL) ?? []) o!._emails.add(m.toLowerCase());
      for (const part of t.split(/[.\n;]+/)) if (HOURS.test(part) && part.trim().length < 160) o!._hours.add(part.trim().replace(/\s+/g, " "));
    };
    addPhone(p.buyer_phone, "Compras");
    addPlace(p.buyer_address);
    addPlace(p.delivery_place);
    notes(p.buyer_notes);
    for (const a of p.authorizers ?? []) {
      if (!a?.nombre) continue;
      const k = fold(a.nombre).replace(/\s+/g, " ").trim();
      if (!o._people.has(k)) o._people.set(k, { name: titleCase(a.nombre.trim()), role: a.cargo?.trim() ?? "", last: a.fecha ?? p.issue_date });
    }
    for (const i of byPo.get(p.id) ?? []) {
      addPhone(i.delivery_phone, "Entrega");
      addPlace(i.delivery_address);
      notes(i.delivery_notes);
    }
  }
  return [...orgs.values()].map(({ _phones, _people, _addr, _sect, _hours, _emails, ...o }) => ({
    ...o,
    phones: [..._phones.values()].sort((a, b) => b.times - a.times),
    people: [..._people.values()],
    addresses: [..._addr.values()].sort((a, b) => b.times - a.times),
    sectors: [..._sect.values()].sort((a, b) => b.times - a.times),
    hours: [..._hours].slice(0, 4),
    emails: [..._emails],
  })).sort((a, b) => b.orders - a.orders || a.name.localeCompare(b.name, "es"));
}

/** Tarjetas de contacto (.vcf) para guardar en el celular: una por organismo, con todos sus teléfonos. */
export function toVcf(list: OrgContacts[]) {
  const esc = (s: string) => s.replace(/([,;\\])/g, "\\$1").replace(/\n/g, " ");
  return list.filter((o) => o.phones.length || o.emails.length).map((o) => [
    "BEGIN:VCARD", "VERSION:3.0", `FN:${esc(o.name)}`, `ORG:${esc(o.name)}`,
    ...o.phones.map((p) => `TEL;TYPE=WORK:${p.digits.length === 8 ? `+5411${p.digits}` : p.digits.length === 10 ? `+54${p.digits}` : p.digits}`),
    ...o.emails.map((e) => `EMAIL;TYPE=WORK:${e}`),
    ...(o.addresses[0] ? [`ADR;TYPE=WORK:;;${esc(o.addresses[0].text)};CABA;;;Argentina`] : []),
    `NOTE:${esc([o.people.map((p) => `${p.name}${p.role ? ` (${p.role})` : ""}`).join(", "), o.hours.join(" · ")].filter(Boolean).join(" — "))}`,
    "END:VCARD",
  ].join("\r\n")).join("\r\n");
}

export function toCsv(list: OrgContacts[]) {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const rows = [["Organismo", "Teléfonos", "Personas", "Mails", "Dirección", "Sectores", "Horarios", "OC cargadas", "Última OC"]];
  for (const o of list) rows.push([
    o.name, o.phones.map((p) => `${p.display} (${p.where.join("/")})`).join(" | "), o.people.map((p) => `${p.name}${p.role ? ` - ${p.role}` : ""}`).join(" | "),
    o.emails.join(" | "), o.addresses.map((a) => a.text).join(" | "), o.sectors.map((a) => a.text).join(" | "), o.hours.join(" | "), String(o.orders), o.lastOrder?.number ?? "",
  ]);
  return "\ufeff" + rows.map((r) => r.map(q).join(";")).join("\r\n");
}

-- Cotizador: lista de precios, presupuestos con renglones, historial (seguimiento) y link para el cliente

-- Lista de precios (precio neto, sin IVA)
create table if not exists public.price_list (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 400),
  brand text, presentation text, unit text, rubro text,
  price numeric(14,2) check (price is null or price >= 0),
  cost numeric(14,2) check (cost is null or cost >= 0),
  active boolean not null default true,
  source text not null default 'manual', src_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, source, src_id)
);
create index if not exists price_list_org_idx on public.price_list (org_id, active, name);
alter table public.price_list enable row level security;
create policy price_list_select on public.price_list for select to authenticated using (public.is_org_member(org_id));
create policy price_list_write on public.price_list for all to authenticated
  using (public.has_org_role(org_id, array['admin','compras','finanzas']::public.app_role[]))
  with check (public.has_org_role(org_id, array['admin','compras','finanzas']::public.app_role[]));

create table if not exists public.quote_settings (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  next_number integer not null default 1,
  valid_days integer not null default 15 check (valid_days between 1 and 365),
  iva_pct numeric(5,2) not null default 21,
  payment_terms text not null default 'Transferencia bancaria. Pago a convenir.',
  delivery_terms text not null default 'Entrega en 48 a 72 hs hábiles en CABA.',
  footer text not null default 'Precios expresados en pesos argentinos. Sujetos a disponibilidad de stock al momento de confirmar.',
  updated_at timestamptz not null default now()
);
alter table public.quote_settings enable row level security;
create policy quote_settings_select on public.quote_settings for select to authenticated using (public.is_org_member(org_id));
create policy quote_settings_write on public.quote_settings for all to authenticated
  using (public.has_org_role(org_id, array['admin','compras','finanzas']::public.app_role[]))
  with check (public.has_org_role(org_id, array['admin','compras','finanzas']::public.app_role[]));

create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  number integer,
  issued_on date not null default (now() at time zone 'America/Argentina/Buenos_Aires')::date,
  valid_until date,
  status text not null default 'borrador' check (status in ('borrador','enviado','aceptado','rechazado','anulado')),
  customer_id uuid references public.customers(id) on delete set null,
  recipient_name text not null default '' check (length(recipient_name) <= 300),
  recipient_address text, recipient_cuit text, recipient_iva text, attention text,
  reference text, notes text,
  payment_terms text, delivery_terms text,
  iva_pct numeric(5,2) not null default 21,
  show_iva boolean not null default true,
  subtotal numeric(16,2) not null default 0,
  iva_amount numeric(16,2) not null default 0,
  total numeric(16,2) not null default 0,
  cost_total numeric(16,2),
  public_token text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  views integer not null default 0,
  last_view_at timestamptz,
  sent_at timestamptz, decided_at timestamptz, decision_note text,
  remito_id uuid references public.remitos(id) on delete set null,
  purchase_order_id uuid references public.purchase_orders(id) on delete set null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, number)
);
create index if not exists quotes_org_idx on public.quotes (org_id, issued_on desc);
alter table public.quotes enable row level security;
create policy quotes_select on public.quotes for select to authenticated using (public.is_org_member(org_id));
create policy quotes_write on public.quotes for all to authenticated
  using (public.has_org_role(org_id, array['admin','compras','finanzas','logistica']::public.app_role[]))
  with check (public.has_org_role(org_id, array['admin','compras','finanzas','logistica']::public.app_role[]));

create table if not exists public.quote_items (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.quotes(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  line_no integer not null,
  description text not null check (length(description) between 1 and 600),
  detail text,
  quantity numeric(14,3) not null check (quantity > 0),
  unit text,
  unit_price numeric(14,2) not null default 0 check (unit_price >= 0),
  cost numeric(14,2) check (cost is null or cost >= 0),
  price_list_id uuid references public.price_list(id) on delete set null
);
create index if not exists quote_items_quote_idx on public.quote_items (quote_id, line_no);
alter table public.quote_items enable row level security;
create policy quote_items_select on public.quote_items for select to authenticated using (public.is_org_member(org_id));
create policy quote_items_write on public.quote_items for all to authenticated
  using (public.has_org_role(org_id, array['admin','compras','finanzas','logistica']::public.app_role[]))
  with check (public.has_org_role(org_id, array['admin','compras','finanzas','logistica']::public.app_role[]));

create table if not exists public.quote_events (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.quotes(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null,
  note text,
  actor text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists quote_events_quote_idx on public.quote_events (quote_id, created_at);
alter table public.quote_events enable row level security;
create policy quote_events_select on public.quote_events for select to authenticated using (public.is_org_member(org_id));
create policy quote_events_insert on public.quote_events for insert to authenticated
  with check (public.has_org_role(org_id, array['admin','compras','finanzas','logistica']::public.app_role[]));

-- Número correlativo por empresa (bloquea la fila de configuración para no repetir)
create or replace function public.tg_quote_number() returns trigger language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if new.number is not null and new.number > 0 then return new; end if;
  insert into public.quote_settings (org_id) values (new.org_id) on conflict (org_id) do nothing;
  select next_number into n from public.quote_settings where org_id = new.org_id for update;
  new.number := n;
  update public.quote_settings set next_number = n + 1, updated_at = now() where org_id = new.org_id;
  return new;
end $$;
drop trigger if exists trg_quote_number on public.quotes;
create trigger trg_quote_number before insert on public.quotes for each row execute function public.tg_quote_number();

-- Lo que ve el cliente con el link (cuenta la visita)
create or replace function public.quote_public_view(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare q public.quotes; s public.remito_settings; qs public.quote_settings;
begin
  select * into q from public.quotes where public_token = p_token and status <> 'anulado';
  if not found then return null; end if;
  if q.last_view_at is null or q.last_view_at < now() - interval '30 minutes' then
    insert into public.quote_events (quote_id, org_id, kind, actor) values (q.id, q.org_id, 'visto', 'cliente');
  end if;
  update public.quotes set views = views + 1, last_view_at = now() where id = q.id;
  select * into s from public.remito_settings where org_id = q.org_id;
  select * into qs from public.quote_settings where org_id = q.org_id;
  return jsonb_build_object(
    'quote', to_jsonb(q) - 'created_by' - 'cost_total' - 'public_token' - 'customer_id' - 'remito_id' - 'purchase_order_id',
    'items', coalesce((select jsonb_agg(jsonb_build_object('description', i.description, 'detail', i.detail, 'quantity', i.quantity, 'unit', i.unit, 'unit_price', i.unit_price) order by i.line_no) from public.quote_items i where i.quote_id = q.id), '[]'::jsonb),
    'issuer', jsonb_build_object('name', s.issuer_name, 'address', s.address_line, 'phones', s.phones_line, 'iva', s.iva_condition, 'cuit', s.cuit, 'iibb', s.iibb, 'start', s.start_date, 'whatsapp', s.whatsapp),
    'footer', qs.footer,
    'expired', q.valid_until is not null and q.valid_until < (now() at time zone 'America/Argentina/Buenos_Aires')::date
  );
end $$;

-- El cliente acepta o rechaza desde el link
create or replace function public.quote_public_decide(p_token text, p_decision text, p_name text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare q public.quotes;
begin
  if p_decision not in ('aceptado', 'rechazado') then raise exception 'Respuesta inválida' using errcode = '22023'; end if;
  if length(coalesce(trim(p_name), '')) < 2 then raise exception 'Poné tu nombre' using errcode = '22023'; end if;
  select * into q from public.quotes where public_token = p_token for update;
  if not found or q.status in ('anulado', 'aceptado', 'rechazado') then return jsonb_build_object('ok', false, 'status', coalesce(q.status, 'no_existe')); end if;
  if q.valid_until is not null and q.valid_until < (now() at time zone 'America/Argentina/Buenos_Aires')::date then
    return jsonb_build_object('ok', false, 'status', 'vencido');
  end if;
  update public.quotes set status = p_decision, decided_at = now(), decision_note = left(p_note, 1000), updated_at = now() where id = q.id;
  insert into public.quote_events (quote_id, org_id, kind, note, actor) values (q.id, q.org_id, p_decision, left(p_note, 1000), left(trim(p_name), 120));
  return jsonb_build_object('ok', true, 'status', p_decision);
end $$;

revoke all on function public.quote_public_view(text) from public;
revoke all on function public.quote_public_decide(text, text, text, text) from public;
grant execute on function public.quote_public_view(text) to anon, authenticated;
grant execute on function public.quote_public_decide(text, text, text, text) to anon, authenticated;

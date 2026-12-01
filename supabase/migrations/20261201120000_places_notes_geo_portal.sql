-- Carpeta de cada lugar: notas, coordenadas para el mapa y link privado para el hospital

create table if not exists public.place_notes (
  org_id uuid not null references public.organizations(id) on delete cascade,
  slug text not null,
  body text not null default '' check (length(body) <= 4000),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (org_id, slug)
);
alter table public.place_notes enable row level security;
create policy place_notes_select on public.place_notes for select to authenticated using (public.is_org_member(org_id));
create policy place_notes_write on public.place_notes for all to authenticated
  using (public.has_org_role(org_id, array['admin','compras','finanzas','logistica']::public.app_role[]))
  with check (public.has_org_role(org_id, array['admin','compras','finanzas','logistica']::public.app_role[]));

-- Dirección → coordenadas (se busca una sola vez y queda guardada)
create table if not exists public.place_geo (
  org_id uuid not null references public.organizations(id) on delete cascade,
  address_key text not null,
  lat double precision,
  lng double precision,
  found boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (org_id, address_key)
);
alter table public.place_geo enable row level security;
create policy place_geo_select on public.place_geo for select to authenticated using (public.is_org_member(org_id));
create policy place_geo_write on public.place_geo for all to authenticated
  using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

-- Link privado para que el hospital vea sus órdenes y remitos (se puede revocar)
create table if not exists public.place_portals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  slug text not null,
  name text not null,
  customer_ids uuid[] not null default '{}',
  name_words text[] not null default '{}',
  token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  views int not null default 0,
  last_view_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (org_id, slug)
);
alter table public.place_portals enable row level security;
create policy place_portals_select on public.place_portals for select to authenticated using (public.is_org_member(org_id));
create policy place_portals_write on public.place_portals for all to authenticated
  using (public.has_org_role(org_id, array['admin','compras','finanzas','logistica']::public.app_role[]))
  with check (public.has_org_role(org_id, array['admin','compras','finanzas','logistica']::public.app_role[]));

create or replace function public.portal_fold(p text) returns text language sql immutable set search_path = '' as $$
  select lower(translate(coalesce(p, ''), 'ÁÉÍÓÚÀÈÌÒÙÄËÏÖÜÂÊÎÔÛÑáéíóúàèìòùäëïöüâêîôûñ', 'AEIOUAEIOUAEIOUAEIOUNaeiouaeiouaeiouaeioun'))
$$;

-- Remitos que pertenecen a un portal
create or replace function public.portal_remito_ids(p public.place_portals)
returns setof uuid language sql stable security definer set search_path = '' as $$
  with po as (
    select id, upper(bac_number) n from public.purchase_orders
    where org_id = p.org_id and customer_id = any(p.customer_ids) and status <> 'anulada'
  )
  select r.id from public.remitos r
  where r.org_id = p.org_id and r.status <> 'anulado' and (
    r.customer_id = any(p.customer_ids)
    or r.purchase_order_id in (select id from po)
    or upper(r.oc_number) in (select n from po where n is not null)
    or (cardinality(p.name_words) > 0 and (
      select count(*) from unnest(p.name_words) w where public.portal_fold(r.recipient_name) ~ ('\m' || w || '\M')
    ) >= least(2, cardinality(p.name_words)))
  )
$$;
revoke all on function public.portal_remito_ids(public.place_portals) from public, anon, authenticated;

-- Lo que ve el hospital con el link
create or replace function public.portal_view(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.place_portals; org_name text; res jsonb;
begin
  select * into p from public.place_portals where token = p_token;
  if not found then return null; end if;
  update public.place_portals set views = views + 1, last_view_at = now() where id = p.id;
  select coalesce(s.issuer_name, o.name) into org_name from public.organizations o left join public.remito_settings s on s.org_id = o.id where o.id = p.org_id;
  select jsonb_build_object(
    'name', p.name, 'issuer', org_name,
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object('number', po.bac_number, 'issue_date', po.issue_date, 'status', po.status,
        'total', coalesce(po.total_amount, po.net_amount), 'currency', po.currency,
        'delivered_pct', coalesce(sm.delivered_pct, 0), 'due_date', sm.due_date) order by po.issue_date desc nulls last)
      from public.purchase_orders po left join public.po_delivery_summary sm on sm.purchase_order_id = po.id
      where po.org_id = p.org_id and po.customer_id = any(p.customer_ids) and po.status not in ('anulada', 'borrador')
    ), '[]'::jsonb),
    'remitos', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'label', o.label, 'issued_at', o.issued_at, 'status', o.status,
        'po_number', coalesce(o.po_number, o.oc_number), 'items_text', o.items_text, 'signed', o.signed_document_id is not null) order by o.issued_at desc)
      from public.remitos_overview o
      where o.id in (select public.portal_remito_ids(p))
    ), '[]'::jsonb)
  ) into res;
  return res;
end $$;

-- Un remito para ver o imprimir desde el portal
create or replace function public.portal_remito(p_token text, p_remito uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p public.place_portals;
begin
  select * into p from public.place_portals where token = p_token;
  if not found or p_remito not in (select public.portal_remito_ids(p)) then return null; end if;
  return (
    select jsonb_build_object('row', to_jsonb(o) - 'created_by_name' - 'created_by' - 'voided_by', 'items', coalesce((
      select jsonb_agg(jsonb_build_object('description', i.description, 'quantity', i.quantity, 'detail', i.detail, 'unit_price', i.unit_price) order by i.line_no)
      from public.remito_items i where i.remito_id = o.id), '[]'::jsonb))
    from public.remitos_overview o where o.id = p_remito
  );
end $$;

grant execute on function public.portal_view(text) to anon, authenticated;
grant execute on function public.portal_remito(text, uuid) to anon, authenticated;

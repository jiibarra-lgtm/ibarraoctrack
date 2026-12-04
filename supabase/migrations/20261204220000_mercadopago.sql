-- Mercado Pago: cobros y pagos de la cuenta (vía la conexión de Mercado Libre) y saldo
create table if not exists public.mp_payments (
  org_id uuid not null references public.organizations(id) on delete cascade,
  mp_id bigint not null,
  direction text not null check (direction in ('in','out')),
  date_created timestamptz not null,
  date_approved timestamptz,
  release_date timestamptz,
  status text not null,
  status_detail text,
  operation_type text,
  payment_type text,
  method text,
  description text,
  counterpart text,
  external_reference text,
  ml_order_id bigint,
  currency text not null default 'ARS',
  gross numeric(16,2) not null default 0,
  fee numeric(16,2) not null default 0,
  taxes numeric(16,2) not null default 0,
  net numeric(16,2) not null default 0,
  refunded numeric(16,2) not null default 0,
  raw jsonb,
  synced_at timestamptz not null default now(),
  primary key (org_id, mp_id)
);
create index if not exists mp_payments_date on public.mp_payments (org_id, date_created desc);
alter table public.mp_payments enable row level security;
create policy mp_payments_select on public.mp_payments for select to authenticated using (public.is_org_member(org_id));

create table if not exists public.mp_status (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  balance numeric(16,2), available numeric(16,2), unavailable numeric(16,2),
  synced_at timestamptz, synced_until timestamptz, error text
);
alter table public.mp_status enable row level security;
create policy mp_status_select on public.mp_status for select to authenticated using (public.is_org_member(org_id));

create or replace function public.mp_ingest(p_org uuid, p_rows jsonb, p_status jsonb default null)
returns int language plpgsql security definer set search_path = '' as $$
declare n int := 0;
begin
  if not public.has_org_role(p_org, array['admin','finanzas']::public.app_role[]) then raise exception 'Sin permisos' using errcode = '42501'; end if;
  if p_rows is not null and jsonb_array_length(p_rows) > 0 then
    insert into public.mp_payments as t (org_id, mp_id, direction, date_created, date_approved, release_date, status, status_detail, operation_type, payment_type, method,
      description, counterpart, external_reference, ml_order_id, currency, gross, fee, taxes, net, refunded, raw, synced_at)
    select p_org, x.mp_id, x.direction, x.date_created, x.date_approved, x.release_date, x.status, x.status_detail, x.operation_type, x.payment_type, x.method,
      left(x.description, 300), left(x.counterpart, 200), left(x.external_reference, 200), x.ml_order_id, coalesce(x.currency, 'ARS'),
      coalesce(x.gross, 0), coalesce(x.fee, 0), coalesce(x.taxes, 0), coalesce(x.net, 0), coalesce(x.refunded, 0), x.raw, now()
    from jsonb_to_recordset(p_rows) as x(mp_id bigint, direction text, date_created timestamptz, date_approved timestamptz, release_date timestamptz, status text, status_detail text,
      operation_type text, payment_type text, method text, description text, counterpart text, external_reference text, ml_order_id bigint, currency text,
      gross numeric, fee numeric, taxes numeric, net numeric, refunded numeric, raw jsonb)
    where x.mp_id is not null and x.direction in ('in','out') and x.date_created is not null and x.status is not null
    on conflict (org_id, mp_id) do update set direction = excluded.direction, date_approved = excluded.date_approved, release_date = excluded.release_date,
      status = excluded.status, status_detail = excluded.status_detail, description = excluded.description, counterpart = excluded.counterpart,
      gross = excluded.gross, fee = excluded.fee, taxes = excluded.taxes, net = excluded.net, refunded = excluded.refunded, raw = excluded.raw, synced_at = now();
    get diagnostics n = row_count;
  end if;
  if p_status is not null then
    insert into public.mp_status (org_id, balance, available, unavailable, synced_at, synced_until, error)
    values (p_org, (p_status->>'balance')::numeric, (p_status->>'available')::numeric, (p_status->>'unavailable')::numeric, now(), (p_status->>'synced_until')::timestamptz, p_status->>'error')
    on conflict (org_id) do update set
      balance = coalesce(excluded.balance, public.mp_status.balance), available = coalesce(excluded.available, public.mp_status.available),
      unavailable = coalesce(excluded.unavailable, public.mp_status.unavailable), synced_at = now(),
      synced_until = coalesce(excluded.synced_until, public.mp_status.synced_until), error = excluded.error;
  end if;
  return n;
end $$;
revoke all on function public.mp_ingest(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.mp_ingest(uuid, jsonb, jsonb) to authenticated;

-- Visitas totales de la cuenta por día (para el widget y las stats)
create table if not exists public.ml_visits_daily (
  org_id uuid not null references public.organizations(id) on delete cascade,
  day date not null,
  visits integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (org_id, day)
);
alter table public.ml_visits_daily enable row level security;
drop policy if exists ml_visits_daily_select on public.ml_visits_daily;
create policy ml_visits_daily_select on public.ml_visits_daily for select to authenticated using (public.is_org_member(org_id));

-- la sincronización (ml_pro) puede guardar en esta tabla
do $$
declare v_def text;
begin
  select pg_get_functiondef('public.ml_pro(text, uuid, text, jsonb)'::regprocedure) into v_def;
  if position('ml_visits_daily' in v_def) = 0 then
    v_def := replace(v_def, '''ml_blocked_buyers''];', '''ml_blocked_buyers'',''ml_visits_daily''];');
    execute v_def;
  end if;
end $$;

-- widget: visitas por día en el gráfico diario + totales
create or replace function public.widget_ml_data(v_org uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date; v_res jsonb;
  v_hasv boolean := exists (select 1 from public.ml_visits_daily where org_id = v_org and day > v_today - 30);
begin
  with s as (
    select (coalesce(ordered_at, created_at) at time zone 'America/Argentina/Buenos_Aires')::date d, coalesce(total_amount, unit_price * quantity, 0) amt, title, coalesce(ordered_at, created_at) at
      from public.ml_orders
     where org_id = v_org and kind = 'venta' and merged_into is null and status <> 'cancelada'
       and coalesce(ordered_at, created_at) >= (date_trunc('month', v_today) - interval '1 month')
  ), days as (
    select g::date d from generate_series(v_today - 6, v_today, interval '1 day') g
  ), v as (
    select day d, visits from public.ml_visits_daily where org_id = v_org and day > v_today - 7
  )
  select jsonb_build_object(
    'today',     (select jsonb_build_object('n', count(*), 'amount', coalesce(sum(amt), 0)) from s where d = v_today),
    'yesterday', (select jsonb_build_object('n', count(*), 'amount', coalesce(sum(amt), 0)) from s where d = v_today - 1),
    'week',      (select jsonb_build_object('n', count(*), 'amount', coalesce(sum(amt), 0)) from s where d > v_today - 7),
    'month',     (select jsonb_build_object('n', count(*), 'amount', coalesce(sum(amt), 0)) from s where d >= date_trunc('month', v_today)::date),
    'prev_month_same', (select coalesce(sum(amt), 0) from s where d >= (date_trunc('month', v_today) - interval '1 month')::date
                          and d <= ((date_trunc('month', v_today) - interval '1 month')::date + (v_today - date_trunc('month', v_today)::date))),
    'daily',     (select jsonb_agg(jsonb_build_object('d', days.d, 'amount', coalesce((select sum(amt) from s where s.d = days.d), 0),
                    'visits', case when v_hasv then coalesce((select visits from v where v.d = days.d), 0) end) order by days.d) from days),
    'visits',    jsonb_build_object('today', case when v_hasv then coalesce((select visits from v where d = v_today), 0) end,
                    'yesterday', case when v_hasv then coalesce((select visits from v where d = v_today - 1), 0) end,
                    'week', (select sum(visits) from v), 'ok', v_hasv),
    'last_sale', (select jsonb_build_object('title', title, 'amount', amt, 'at', at) from s order by at desc limit 1),
    'questions', (select count(*) from public.ml_questions where org_id = v_org and status = 'UNANSWERED'),
    'claims',    (select count(*) from public.ml_claims where org_id = v_org and coalesce(status, '') in ('opened', 'open')),
    'no_stock',  (select count(*) from public.ml_items where org_id = v_org and status = 'active' and coalesce(available, 0) <= 0),
    'active',    (select count(*) from public.ml_items where org_id = v_org and status = 'active'),
    'reputation',(select jsonb_build_object('level', level, 'power_seller', power_seller) from public.ml_reputation where org_id = v_org order by day desc limit 1),
    'updated_at', now()
  ) into v_res;
  return v_res || jsonb_build_object('prefs', coalesce((select widget_prefs from public.ml_settings where org_id = v_org), '{}'::jsonb));
end $$;
revoke all on function public.widget_ml_data(uuid) from public, anon, authenticated;

-- Tareas automáticas de ARCA y Mercado Pago sin nadie logueado: pg_cron llama a /api/cron/arca con una clave
-- guardada en Vault; la ruta llama de vuelta a bg_call con esa clave, que actúa como el administrador de la organización
-- y SOLO puede ejecutar la lista cerrada de funciones de abajo.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'arca_cron_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'arca_cron_key', 'Clave de las tareas automáticas de ARCA');
  end if;
end $$;

-- Registro de cada corrida (para ver en Impuestos si las tareas automáticas andan)
create table if not exists public.bg_runs (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  task text not null, ok boolean not null, detail text, at timestamptz not null default now()
);
create index if not exists bg_runs_org_at on public.bg_runs (org_id, at desc);
alter table public.bg_runs enable row level security;
create policy bg_runs_select on public.bg_runs for select to authenticated using (public.is_org_member(org_id));

create or replace function public._arca_cron_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_key is not null and length(p_key) >= 32
     and exists (select 1 from vault.decrypted_secrets where name = 'arca_cron_key' and decrypted_secret = p_key);
$$;
revoke all on function public._arca_cron_key_ok(text) from public, anon, authenticated;

-- Organizaciones con certificado de ARCA cargado
create or replace function public.bg_orgs(p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public._arca_cron_key_ok(p_key) then raise exception 'Clave inválida' using errcode = '28000'; end if;
  return coalesce((select jsonb_agg(c.org_id) from public.arca_connection c where c.certificate is not null), '[]'::jsonb);
end $$;

create or replace function public.bg_call(p_key text, p_fn text, p_args jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_org uuid := (p_args->>'p_org')::uuid; v_uid uuid; v jsonb;
begin
  if not public._arca_cron_key_ok(p_key) then raise exception 'Clave inválida' using errcode = '28000'; end if;
  select m.user_id into v_uid from public.organization_members m where m.org_id = v_org and m.role = 'admin' order by m.user_id limit 1;
  if v_uid is null then raise exception 'Organización sin administrador'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  case p_fn
    when 'arca_conn' then v := public.arca_conn(p_args->>'p_action', v_org, coalesce(p_args->'p_data', '{}'::jsonb));
    when 'arca_ticket' then v := public.arca_ticket(v_org, p_args->>'p_service', p_args->'p_data');
    when 'arca_emitted_max' then v := public.arca_emitted_max(v_org, (p_args->>'p_pv')::int);
    when 'arca_ingest_wsfe' then v := to_jsonb(public.arca_ingest_wsfe(v_org, p_args->'p_rows'));
    when 'tax_status_save' then perform public.tax_status_save(v_org, p_args->'p'); v := 'null'::jsonb;
    when 'arca_cdc_pending' then v := coalesce((select jsonb_agg(to_jsonb(x)) from public.arca_cdc_pending(v_org, coalesce((p_args->>'p_limit')::int, 60)) x), '[]'::jsonb);
    when 'arca_cdc_save' then v := to_jsonb(public.arca_cdc_save(v_org, p_args->'p_rows'));
    when 'arca_com_save' then v := to_jsonb(public.arca_com_save(v_org, p_args->'p_rows'));
    when 'arca_autolink' then v := to_jsonb(public.arca_autolink(v_org));
    when 'ml_conn' then v := public.ml_conn(p_args->>'p_action', v_org, null, coalesce(p_args->'p_data', '{}'::jsonb));
    when 'mp_ingest' then v := to_jsonb(public.mp_ingest(v_org, p_args->'p_rows', p_args->'p_status'));
    when 'mp_synced_until' then v := (select to_jsonb(s.synced_until) from public.mp_status s where s.org_id = v_org);
    when 'bank_match_gcba' then v := to_jsonb(public.bank_match_gcba(v_org));
    when 'acc_generate' then v := to_jsonb(public.acc_generate(v_org, (p_args->>'p_from')::date, (p_args->>'p_to')::date));
    when 'bg_log' then
      insert into public.bg_runs (org_id, task, ok, detail) values (v_org, left(p_args->>'task', 60), coalesce((p_args->>'ok')::boolean, false), left(p_args->>'detail', 1000));
      v := 'null'::jsonb;
    else raise exception 'Función no permitida: %', p_fn;
  end case;
  return coalesce(v, 'null'::jsonb);
end $$;
revoke all on function public.bg_call(text, text, jsonb) from public;
revoke all on function public.bg_orgs(text) from public;
grant execute on function public.bg_call(text, text, jsonb) to anon, authenticated;
grant execute on function public.bg_orgs(text) to anon, authenticated;

-- Disparador: cada 2 horas de 7 a 23 hora Argentina (UTC-3 → 10..02 UTC)
create or replace function public._arca_tick() returns void language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := 'https://ibarraoctrack.vercel.app/api/cron/arca',
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'x-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'arca_cron_key')),
    body := '{}'::jsonb, timeout_milliseconds := 30000);
end $$;
revoke all on function public._arca_tick() from public, anon, authenticated;
select cron.unschedule(jobid) from cron.job where jobname = 'arca-tick';
select cron.schedule('arca-tick', '7 0,2,10,12,14,16,18,20,22 * * *', 'select public._arca_tick()');

create or replace function public.mp_synced_until(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_org_member(p_org) then raise exception 'Sin acceso' using errcode = '42501'; end if;
  return (select to_jsonb(s.synced_until) from public.mp_status s where s.org_id = p_org);
end $$;
revoke all on function public.mp_synced_until(uuid) from public, anon;
grant execute on function public.mp_synced_until(uuid) to authenticated;

-- JSON null (lo que manda el cliente cuando no hay datos) ≠ NULL de SQL
do $$
declare d text;
begin
  d := pg_get_functiondef('public.bg_call(text,text,jsonb)'::regprocedure);
  d := replace(d, 'public.arca_ticket(v_org, p_args->>''p_service'', p_args->''p_data'')', 'public.arca_ticket(v_org, p_args->>''p_service'', nullif(p_args->''p_data'', ''null''::jsonb))');
  d := replace(d, 'public.mp_ingest(v_org, p_args->''p_rows'', p_args->''p_status'')', 'public.mp_ingest(v_org, p_args->''p_rows'', nullif(p_args->''p_status'', ''null''::jsonb))');
  execute d;
end $$;

-- Liviano: saber si el Domicilio Fiscal está vacío (primera carga) y podar el registro de corridas (45 días)
do $$
declare d text;
begin
  d := pg_get_functiondef('public.bg_call(text,text,jsonb)'::regprocedure);
  d := replace(d, '    when ''bg_log'' then', '    when ''bg_dfe_empty'' then v := to_jsonb(not exists (select 1 from public.arca_comunicaciones c where c.org_id = v_org));
    when ''bg_log'' then
      delete from public.bg_runs where org_id = v_org and at < now() - interval ''45 days'';');
  execute d;
end $$;

-- Limpieza diaria del historial de pg_cron y pg_net (para que la base no crezca)
select cron.unschedule(jobid) from cron.job where jobname = 'cron-cleanup';
select cron.schedule('cron-cleanup', '17 6 * * *', $c$delete from cron.job_run_details where end_time < now() - interval '7 days'; delete from net._http_response where created < now() - interval '2 days'$c$);

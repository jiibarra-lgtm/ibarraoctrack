-- Agente de impresión de etiquetas: un programita en la PC del depósito que imprime solo, sin Chrome abierto.
-- Se identifica con un token propio (sólo sirve para etiquetas: leer ventas a despachar y marcar impresas).
create table if not exists public.ml_printer_tokens (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  last_printed_at timestamptz,
  printed_total integer not null default 0,
  pc text
);
alter table public.ml_printer_tokens enable row level security;
drop policy if exists ml_printer_tokens_read on public.ml_printer_tokens;
create policy ml_printer_tokens_read on public.ml_printer_tokens for select to authenticated using (public.is_org_member(org_id));

-- el admin genera el token (se guarda sólo el hash)
create or replace function public.ml_printer_set(p_org uuid, p_hash text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_org_role(p_org, array['admin']::public.app_role[]) then raise exception 'Sólo un administrador' using errcode = '42501'; end if;
  if p_hash !~ '^[0-9a-f]{64}$' then raise exception 'Hash inválido'; end if;
  insert into public.ml_printer_tokens (org_id, token_hash) values (p_org, p_hash)
  on conflict (org_id) do update set token_hash = excluded.token_hash, created_at = now(), last_seen_at = null;
end $$;
revoke all on function public.ml_printer_set(uuid, text) from public, anon;
grant execute on function public.ml_printer_set(uuid, text) to authenticated;

-- lo que usa el agente
create or replace function public.ml_printer(p_token text, p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_ids bigint[];
begin
  if p_token is null or length(p_token) < 32 then raise exception 'Token inválido' using errcode = '28000'; end if;
  select org_id into v_org from public.ml_printer_tokens where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if v_org is null then raise exception 'Token inválido' using errcode = '28000'; end if;
  v_ids := array(select (x)::bigint from jsonb_array_elements_text(coalesce(p_data->'ids', '[]'::jsonb)) x where x ~ '^\d{1,20}$' limit 100);

  if p_action = 'state' then
    update public.ml_printer_tokens set last_seen_at = now(), pc = coalesce(left(p_data->>'pc', 60), pc) where org_id = v_org;
    return jsonb_build_object(
      'prefs', (select label_prefs from public.ml_settings where org_id = v_org),
      'printed', coalesce((select jsonb_agg(shipment_id) from public.ml_label_prints where org_id = v_org and printed_at is not null and downloaded_at > now() - interval '20 days'), '[]'::jsonb),
      'downloaded', coalesce((select jsonb_agg(shipment_id) from public.ml_label_prints where org_id = v_org and printed_at is null and downloaded_at > now() - interval '20 days'), '[]'::jsonb));
  elsif p_action = 'downloaded' then
    insert into public.ml_label_prints (org_id, shipment_id) select v_org, unnest(v_ids) on conflict (org_id, shipment_id) do nothing;
    return jsonb_build_object('ok', true);
  elsif p_action = 'printed' then
    insert into public.ml_label_prints (org_id, shipment_id, printed_at) select v_org, unnest(v_ids), now()
      on conflict (org_id, shipment_id) do update set printed_at = now();
    update public.ml_printer_tokens set last_printed_at = now(), printed_total = printed_total + coalesce(array_length(v_ids, 1), 0) where org_id = v_org;
    return jsonb_build_object('ok', true, 'n', coalesce(array_length(v_ids, 1), 0));
  end if;
  raise exception 'Acción no permitida' using errcode = '42501';
end $$;
revoke all on function public.ml_printer(text, text, jsonb) from public;
grant execute on function public.ml_printer(text, text, jsonb) to anon, authenticated;

-- el token de la impresora también sirve para pedir el acceso a ML (sólo las acciones de token: creds/refresh)
do $mig$
declare d text;
begin
  select pg_get_functiondef('public.ml_conn'::regproc) into d;
  if position('ml_printer_tokens' in d) > 0 then return; end if;
  d := replace(d, $x$    select org_id into v_org from public.inbound_tokens where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
$x$, $x$    select org_id into v_org from public.inbound_tokens where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
    if v_org is null then
      select org_id into v_org from public.ml_printer_tokens where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
    end if;
$x$);
  if position('ml_printer_tokens' in d) = 0 then raise exception 'No se pudo parchear ml_conn'; end if;
  execute d;
end $mig$;

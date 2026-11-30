-- Widget: una clave por dispositivo (antes había una sola por organización y generar otra pisaba la anterior)
alter table public.widget_tokens add column if not exists id uuid not null default gen_random_uuid();
alter table public.widget_tokens add column if not exists name text;
alter table public.widget_tokens drop constraint if exists widget_tokens_pkey;
alter table public.widget_tokens add primary key (id);
create index if not exists widget_tokens_org_idx on public.widget_tokens (org_id);
update public.widget_tokens set name = 'Primer dispositivo' where name is null;

drop function if exists public.widget_token_create(uuid);
create or replace function public.widget_token_create(p_org uuid, p_name text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_t text; v_n integer;
begin
  if not public.has_org_role(p_org, array['admin']::public.app_role[]) then raise exception 'Sin permisos' using errcode = '42501'; end if;
  select count(*) into v_n from public.widget_tokens where org_id = p_org;
  if v_n >= 10 then raise exception 'Máximo 10 dispositivos: borrá alguno' using errcode = '22023'; end if;
  v_t := 'wg_' || encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.widget_tokens (org_id, token_hash, name)
  values (p_org, encode(sha256(convert_to(v_t, 'UTF8')), 'hex'), coalesce(nullif(left(trim(p_name), 40), ''), 'Dispositivo ' || (v_n + 1)));
  return v_t;
end $$;
revoke all on function public.widget_token_create(uuid, text) from public, anon;
grant execute on function public.widget_token_create(uuid, text) to authenticated;

create or replace function public.widget_token_info(p_org uuid)
returns jsonb language sql security definer set search_path = '' stable as $$
  select case when public.is_org_member(p_org) then
    coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'created_at', created_at, 'last_used_at', last_used_at) order by created_at)
      from public.widget_tokens where org_id = p_org), '[]'::jsonb) end;
$$;

create or replace function public.widget_token_revoke(p_org uuid, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_org_role(p_org, array['admin']::public.app_role[]) then raise exception 'Sin permisos' using errcode = '42501'; end if;
  delete from public.widget_tokens where org_id = p_org and id = p_id;
end $$;
revoke all on function public.widget_token_revoke(uuid, uuid) from public, anon;
grant execute on function public.widget_token_revoke(uuid, uuid) to authenticated;

create or replace function public.widget_ml(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_org uuid;
begin
  if p_token is null or length(p_token) < 20 then raise exception 'Clave inválida' using errcode = '28000'; end if;
  select id, org_id into v_id, v_org from public.widget_tokens where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if v_org is null then raise exception 'Clave inválida' using errcode = '28000'; end if;
  update public.widget_tokens set last_used_at = now() where id = v_id;
  return public.widget_ml_data(v_org);
end $$;
revoke all on function public.widget_ml(text) from public;
grant execute on function public.widget_ml(text) to anon, authenticated;

-- Licitaciones: marcar si ya la hiciste (en preparación / presentada / no me presento).
alter table public.bac_publications
  add column if not exists my_status text check (my_status in ('preparando', 'presentada', 'no_participo')),
  add column if not exists my_status_at timestamptz;

create or replace function public.bac_pub_set_status(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select org_id into v_org from public.bac_publications where id = p_id;
  if v_org is null or not public.has_org_role(v_org, array['admin', 'compras', 'finanzas']::public.app_role[]) then
    raise exception 'Sin permisos' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('preparando', 'presentada', 'no_participo') then raise exception 'Estado inválido'; end if;
  update public.bac_publications set my_status = p_status, my_status_at = case when p_status is null then null else now() end where id = p_id;
end $$;
revoke all on function public.bac_pub_set_status(uuid, text) from public, anon;
grant execute on function public.bac_pub_set_status(uuid, text) to authenticated;

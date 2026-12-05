-- Domicilio Fiscal Electrónico (WSCCOMU): comunicaciones de ARCA listadas por web service (no se abren desde el sistema)
create table if not exists public.arca_comunicaciones (
  org_id uuid not null references public.organizations(id) on delete cascade,
  id bigint not null,
  fecha_publicacion timestamptz,
  fecha_vencimiento timestamptz,
  sistema text, sistema_desc text,
  estado int, estado_desc text,
  asunto text not null default '',
  prioridad int,
  tiene_adjunto boolean not null default false,
  revisada boolean not null default false,
  synced_at timestamptz not null default now(),
  primary key (org_id, id)
);
alter table public.arca_comunicaciones enable row level security;
create policy arca_com_select on public.arca_comunicaciones for select to authenticated using (public.is_org_member(org_id));

create or replace function public.arca_com_save(p_org uuid, p_rows jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.is_org_member(p_org) then raise exception 'Sin acceso' using errcode = '42501'; end if;
  insert into public.arca_comunicaciones (org_id, id, fecha_publicacion, fecha_vencimiento, sistema, sistema_desc, estado, estado_desc, asunto, prioridad, tiene_adjunto, synced_at)
  select p_org, x.id, x."fechaPublicacion", x."fechaVencimiento", x.sistema, x."sistemaDesc", x.estado, x."estadoDesc", left(coalesce(x.asunto,''), 500), x.prioridad, coalesce(x."tieneAdjunto", false), now()
  from jsonb_to_recordset(p_rows) as x(id bigint, "fechaPublicacion" timestamptz, "fechaVencimiento" timestamptz, sistema text, "sistemaDesc" text, estado int, "estadoDesc" text, asunto text, prioridad int, "tieneAdjunto" boolean)
  where x.id is not null
  on conflict (org_id, id) do update set estado = excluded.estado, estado_desc = excluded.estado_desc, fecha_vencimiento = excluded.fecha_vencimiento, synced_at = now();
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.arca_com_mark(p_org uuid, p_id bigint, p_revisada boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_member(p_org) then raise exception 'Sin acceso' using errcode = '42501'; end if;
  update public.arca_comunicaciones set revisada = p_revisada where org_id = p_org and id = p_id;
end $$;
revoke all on function public.arca_com_save(uuid, jsonb) from public, anon;
revoke all on function public.arca_com_mark(uuid, bigint, boolean) from public, anon;
grant execute on function public.arca_com_save(uuid, jsonb) to authenticated;
grant execute on function public.arca_com_mark(uuid, bigint, boolean) to authenticated;

-- Las que ya figuran "Leída" en ARCA quedan como vistas (el aviso es solo para las no leídas)
create or replace function public.arca_com_save(p_org uuid, p_rows jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.is_org_member(p_org) then raise exception 'Sin acceso' using errcode = '42501'; end if;
  insert into public.arca_comunicaciones (org_id, id, fecha_publicacion, fecha_vencimiento, sistema, sistema_desc, estado, estado_desc, asunto, prioridad, tiene_adjunto, revisada, synced_at)
  select p_org, x.id, x."fechaPublicacion", x."fechaVencimiento", x.sistema, x."sistemaDesc", x.estado, x."estadoDesc", left(coalesce(x.asunto,''), 500), x.prioridad, coalesce(x."tieneAdjunto", false),
    coalesce(x."estadoDesc", '') ilike '%le_da%', now()
  from jsonb_to_recordset(p_rows) as x(id bigint, "fechaPublicacion" timestamptz, "fechaVencimiento" timestamptz, sistema text, "sistemaDesc" text, estado int, "estadoDesc" text, asunto text, prioridad int, "tieneAdjunto" boolean)
  where x.id is not null
  on conflict (org_id, id) do update set estado = excluded.estado, estado_desc = excluded.estado_desc, fecha_vencimiento = excluded.fecha_vencimiento,
    revisada = public.arca_comunicaciones.revisada or excluded.revisada, synced_at = now();
  get diagnostics n = row_count;
  return n;
end $$;

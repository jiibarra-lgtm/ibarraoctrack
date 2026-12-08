-- Datos leídos de los portales de ARCA con la sesión del usuario (Cuentas Tributarias, VEPs, Mis Facilidades, SIRCREB, etc.).
-- Una "foto" por servicio y sección: cada carga reemplaza la anterior de esa sección (la base no crece).
create table if not exists public.arca_portal (
  org_id uuid not null references public.organizations(id) on delete cascade,
  source text not null,          -- ctacte_deudas, ctacte_ddjj_pend, ctacte_venc, veps, facilidades, sircreb, ...
  rows jsonb not null,           -- filas tal cual las muestra ARCA (array de objetos)
  summary jsonb,                 -- totales que muestra ARCA en la pantalla
  fetched_at timestamptz not null default now(),
  primary key (org_id, source)
);
alter table public.arca_portal enable row level security;
drop policy if exists arca_portal_read on public.arca_portal;
create policy arca_portal_read on public.arca_portal for select to authenticated using (public.is_org_member(org_id));

create or replace function public.arca_portal_ingest(p_token text, p_source text, p_rows jsonb, p_summary jsonb default null) returns int
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select org_id into v_org from public.load_tokens where token = p_token and purpose = 'arca_portal' and expires_at > now() and used_count < 60;
  if v_org is null then raise exception 'Clave inválida o vencida' using errcode = '28000'; end if;
  if p_source !~ '^[a-z0-9_]{2,40}$' then raise exception 'Fuente inválida'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 3000 or octet_length(p_rows::text) > 2000000 then raise exception 'Datos inválidos'; end if;
  update public.load_tokens set used_count = used_count + 1 where token = p_token;
  insert into public.arca_portal (org_id, source, rows, summary, fetched_at) values (v_org, p_source, p_rows, p_summary, now())
  on conflict (org_id, source) do update set rows = excluded.rows, summary = excluded.summary, fetched_at = now();
  return jsonb_array_length(p_rows);
end $$;
revoke all on function public.arca_portal_ingest(text, text, jsonb, jsonb) from public;
grant execute on function public.arca_portal_ingest(text, text, jsonb, jsonb) to anon, authenticated;

-- Detalle del pliego de cada licitación BAC (datos generales, fechas, garantías y renglones),
-- leído del portal buenosairescompras.gob.ar desde el Chrome del usuario (sesión de proveedor).
alter table public.bac_publications
  add column if not exists detail jsonb,
  add column if not exists items jsonb,
  add column if not exists detail_at timestamptz;

-- Qué procesos falta leer (abiertos o sin fecha, sin detalle o con detalle de hace más de 3 días)
create or replace function public.bac_detail_todo(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select org_id into v_org from public.load_tokens where token = p_token and purpose = 'bac_detail' and expires_at > now() and used_count < 800;
  if v_org is null then raise exception 'Clave inválida o vencida' using errcode = '28000'; end if;
  return coalesce((select jsonb_agg(process_number order by opening_date nulls last) from public.bac_publications
    where org_id = v_org and source = 'bac' and (opening_date is null or opening_date >= current_date)
      and (detail_at is null or detail_at < now() - interval '3 days')), '[]'::jsonb);
end $$;

create or replace function public.bac_detail_ingest(p_token text, p_process text, p_detail jsonb, p_items jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_n int;
begin
  select org_id into v_org from public.load_tokens where token = p_token and purpose = 'bac_detail' and expires_at > now() and used_count < 800;
  if v_org is null then raise exception 'Clave inválida o vencida' using errcode = '28000'; end if;
  if p_process !~ '^[0-9]{1,5}-[0-9]{1,6}-[A-Z]{2,4}[0-9]{2}$' then raise exception 'Proceso inválido'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 2000 or octet_length(p_items::text) > 1500000
     or jsonb_typeof(p_detail) <> 'object' or octet_length(p_detail::text) > 100000 then raise exception 'Datos inválidos'; end if;
  update public.load_tokens set used_count = used_count + 1 where token = p_token;
  update public.bac_publications set detail = p_detail, items = p_items, detail_at = now()
   where org_id = v_org and source = 'bac' and process_number = p_process;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.bac_detail_todo(text) from public;
revoke all on function public.bac_detail_ingest(text, text, jsonb, jsonb) from public;
grant execute on function public.bac_detail_todo(text) to anon, authenticated;
grant execute on function public.bac_detail_ingest(text, text, jsonb, jsonb) to anon, authenticated;

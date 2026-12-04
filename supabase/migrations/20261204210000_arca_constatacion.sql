-- Constatación de comprobantes (ARCA WSCDC): resultado por comprobante
alter table public.arca_vouchers
  add column if not exists cdc_result text check (cdc_result in ('A','R','O','sin_cae','error')),
  add column if not exists cdc_message text,
  add column if not exists cdc_checked_at timestamptz;

create index if not exists arca_vouchers_cdc_pending on public.arca_vouchers (org_id, cdc_checked_at nulls first, issue_date desc);

-- Pendientes de constatar (nunca constatados, o con error de conexión hace más de 1 hora)
create or replace function public.arca_cdc_pending(p_org uuid, p_limit int default 60)
returns table (id uuid, direction text, issue_date date, voucher_type int, point_of_sale int, number bigint, cae text, doc_type text, doc_number text, total numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_org_role(p_org, array['admin','finanzas']::public.app_role[]) then raise exception 'Sin permisos' using errcode = '42501'; end if;
  return query
  select v.id, v.direction::text, v.issue_date, v.voucher_type::int, v.point_of_sale::int, v.number::bigint, v.cae::text, v.doc_type::text, v.doc_number::text, v.total
  from public.arca_vouchers v
  where v.org_id = p_org and (v.cdc_checked_at is null or (v.cdc_result = 'error' and v.cdc_checked_at < now() - interval '1 hour'))
  order by (v.cdc_checked_at is not null), v.issue_date desc
  limit least(greatest(p_limit, 1), 300);
end $$;

create or replace function public.arca_cdc_save(p_org uuid, p_rows jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.has_org_role(p_org, array['admin','finanzas']::public.app_role[]) then raise exception 'Sin permisos' using errcode = '42501'; end if;
  update public.arca_vouchers v set cdc_result = x.result, cdc_message = left(x.message, 500), cdc_checked_at = now()
  from jsonb_to_recordset(p_rows) as x(id uuid, result text, message text)
  where v.id = x.id and v.org_id = p_org and x.result in ('A','R','O','sin_cae','error');
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.arca_cdc_pending(uuid, int) from public, anon;
revoke all on function public.arca_cdc_save(uuid, jsonb) from public, anon;
grant execute on function public.arca_cdc_pending(uuid, int) to authenticated;
grant execute on function public.arca_cdc_save(uuid, jsonb) to authenticated;

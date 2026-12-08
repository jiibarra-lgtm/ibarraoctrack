-- Transferencias sin sentido (el aviso del banco no dice si entra o sale y el saldo no alcanzó para resolverlo):
-- si ese mismo CUIT ya tiene 2 o más transferencias confirmadas como salida y ninguna como entrada, se marca salida.
-- Queda con direction_source = 'historial' para distinguirlo y se puede corregir a mano (bank_set_direction).
create or replace function public.bank_direction_from_history(p_org uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not public.has_org_role(p_org, array['admin','finanzas']::public.app_role[]) then raise exception 'Sin permisos' using errcode = '42501'; end if;
  with h as (
    select substring(detail from 'TRANSFERENCIA (\d{11})') cuit,
      count(*) filter (where direction = 'out') n_out, count(*) filter (where direction = 'in') n_in
    from public.bank_movements
    where org_id = p_org and kind = 'transferencia' and direction is not null and coalesce(direction_source, '') <> 'historial'
    group by 1)
  update public.bank_movements b set direction = 'out', direction_source = 'historial'
    from h
   where b.org_id = p_org and b.kind = 'transferencia' and b.direction is null and b.mov_date <= current_date - 2
     and h.cuit = substring(b.detail from 'TRANSFERENCIA (\d{11})') and h.n_out >= 2 and h.n_in = 0;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.bank_direction_from_history(uuid) from public, anon;
grant execute on function public.bank_direction_from_history(uuid) to authenticated;

do $$
declare d text;
begin
  d := pg_get_functiondef('public.bg_call(text,text,jsonb)'::regprocedure);
  if position('bank_direction_from_history' in d) > 0 then return; end if;
  d := replace(d, $x$    when 'bank_match_gcba' then$x$, $x$    when 'bank_direction_from_history' then v := to_jsonb(public.bank_direction_from_history(v_org));
    when 'bank_match_gcba' then$x$);
  execute d;
end $$;

alter table public.bank_movements drop constraint if exists bank_movements_direction_source_check;
alter table public.bank_movements add constraint bank_movements_direction_source_check check (direction_source = any (array['tipo','regla','saldo','usuario','historial']));

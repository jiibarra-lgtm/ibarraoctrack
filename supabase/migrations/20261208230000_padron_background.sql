-- Padrón de proveedores en segundo plano: qué CUIT revisar (nunca revisados, o hace más de 30 días; con error, después de 1 día)
create or replace function public.supplier_padron_todo(p_org uuid, p_max integer default 25)
returns table (cuit text, name text) language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_org_member(p_org) then raise exception 'Sin permisos' using errcode = '42501'; end if;
  return query
    select r.cuit::text, max(r.name)::text from public.supplier_risks r
      left join public.supplier_padron p on p.org_id = p_org and p.cuit = r.cuit
     where r.org_id = p_org
       and (p.cuit is null or p.checked_at < now() - case when p.error is not null then interval '1 day' else interval '30 days' end)
     group by r.cuit order by max(r.last_date) desc nulls last limit p_max;
end $$;
revoke all on function public.supplier_padron_todo(uuid, integer) from public, anon;
grant execute on function public.supplier_padron_todo(uuid, integer) to authenticated;

do $$
declare d text;
begin
  d := pg_get_functiondef('public.bg_call(text,text,jsonb)'::regprocedure);
  if position('supplier_padron_todo' in d) > 0 then return; end if;
  d := replace(d, $x$    when 'bank_match_gcba' then$x$, $x$    when 'supplier_padron_todo' then v := coalesce((select jsonb_agg(to_jsonb(x)) from public.supplier_padron_todo(v_org, coalesce((p_args->>'p_max')::int, 25)) x), '[]'::jsonb);
    when 'supplier_padron_save' then v := to_jsonb(public.supplier_padron_save(v_org, p_args->'p_rows'));
    when 'bank_match_gcba' then$x$);
  execute d;
end $$;

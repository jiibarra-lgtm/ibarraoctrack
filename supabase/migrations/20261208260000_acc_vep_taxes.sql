-- Pagos por VEP: según lo que ARCA registra en Cuentas Tributarias (mismo importe, ±5 días).
-- IVA → baja el IVA débito (2.1.03); Ganancias → anticipos/pagos a cuenta (1.1.13); autónomos y Bienes Personales → retiros del titular (3.1.02);
-- VEP de la propia CUIT sin dato de ARCA → impuestos a pagar (2.1.04); VEP de otra CUIT → a revisar (9.9.01). Antes iban todos a Proveedores.
create or replace function public.acc_vep_account(p_org uuid, p_date date, p_amount numeric, p_detail text) returns text
language sql stable security definer set search_path = '' as $$
  with pg as (
    select x->>'Impuesto' as imp from public.arca_portal p, jsonb_array_elements(p.rows) x
     where p.org_id = p_org and p.source = 'ctacte_pagos'
       and abs(replace(replace(replace(x->>'Importe', '$ ', ''), '.', ''), ',', '.')::numeric - p_amount) < 1
       and to_date(x->>'Fecha Operación', 'DD/MM/YYYY') between p_date - 5 and p_date + 5
     limit 1)
  select case
    when (select imp from pg) like '30 %' then '2.1.03'
    when (select imp from pg) like '11 %' then '1.1.13'
    when (select imp from pg) ~ '^(308|180) ' then '3.1.02'
    when (select imp from pg) is not null then '2.1.04'
    when p_detail like '%' || coalesce((select replace(c.cuit, '-', '') from public.arca_connection c where c.org_id = p_org limit 1), '~') || '%' then '2.1.04'
    else '9.9.01' end;
$$;

do $$
declare d text;
begin
  d := pg_get_functiondef('public.acc_generate(uuid,date,date)'::regprocedure);
  if position('acc_vep_account' in d) > 0 then return; end if;
  d := replace(d, $x$      when r.rkind = 'otro' then '9.9.01'
$x$, $x$      when r.rkind = 'otro' then '9.9.01'
      when r.rkind is null and r.direction = 'out' and r.detail ilike 'PAGO VEP%' then public.acc_vep_account(p_org, r.mov_date, r.amount, r.detail)
$x$);
  d := replace(d, $x$  for r in
    select b.*, rc.kind as rkind$x$, $x$  insert into public.acc_accounts (org_id, code, name, type, imputable, active)
  select p_org, '1.1.13', 'Anticipos y pagos a cuenta de Ganancias', a.type, true, true from public.acc_accounts a where a.org_id = p_org and a.code = '1.1.08'
  on conflict do nothing;
  for r in
    select b.*, rc.kind as rkind$x$);
  execute d;
end $$;

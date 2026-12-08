-- Control de IVA contra ARCA: lo que el contador declaró (Libro IVA + F2051 leídos del Portal IVA) vs los comprobantes de ARCA.
create or replace view public.arca_iva_no_computado with (security_invoker = true) as
with l as (
  select p.org_id, substring(p.source from 14) as periodo, x->>'cuit' as cuit, (x->>'t')::int as t, (x->>'pv')::int as pv, (x->>'n')::bigint as n
  from public.arca_portal p, jsonb_array_elements(p.rows) x where p.source like 'liva_compras_%'),
per as (select org_id, min(periodo) as desde, max(periodo) as hasta from l group by org_id)
select v.org_id, v.id as arca_voucher_id, v.issue_date, v.voucher_type, v.point_of_sale, v.number, v.doc_number as cuit, v.name,
  round((case when v.credit_note then -1 else 1 end) * v.vat * coalesce(nullif(v.exchange_rate, 0), 1), 2) as iva,
  round((case when v.credit_note then -1 else 1 end) * v.total * coalesce(nullif(v.exchange_rate, 0), 1), 2) as total
from public.arca_vouchers v join per on per.org_id = v.org_id
where v.direction = 'recibido' and v.vat <> 0
  and to_char(v.issue_date, 'YYYYMM') between per.desde and per.hasta
  and not exists (select 1 from l where l.org_id = v.org_id and l.cuit = v.doc_number and l.t = v.voucher_type and l.pv = v.point_of_sale and l.n = v.number);

create or replace view public.arca_iva_control with (security_invoker = true) as
with d as (
  select p.org_id, r->>'periodo' as periodo,
    (r->'dj'->'debitoCreditoFiscal'->>'totalDebitoFiscal')::numeric - (r->'dj'->'debitoCreditoFiscal'->>'totalCreditoFiscal')::numeric as saldo_ddjj,
    (r->'dj'->'determinacionImpuesto'->>'totalRetPercepPagosCuenta')::numeric as ret_perc,
    (r->'dj'->'determinacionImpuesto'->>'saldoImpuestoAfipC7_13')::numeric as a_pagar
  from public.arca_portal p, jsonb_array_elements(p.rows) r where p.source = 'iva_ddjj'),
v as (
  select org_id, to_char(issue_date, 'YYYYMM') as periodo,
    sum(case when direction = 'emitido' then 1 else -1 end * case when credit_note then -1 else 1 end * vat * coalesce(nullif(exchange_rate, 0), 1)) as saldo_arca
  from public.arca_vouchers group by 1, 2),
nc as (select org_id, to_char(issue_date, 'YYYYMM') as periodo, count(*) as n, sum(iva) as iva from public.arca_iva_no_computado group by 1, 2),
pg as (
  select p.org_id, left(x->>'Período Fiscal', 6) as periodo, sum(replace(replace(replace(x->>'Importe', '$ ', ''), '.', ''), ',', '.')::numeric) as pagado
  from public.arca_portal p, jsonb_array_elements(p.rows) x where p.source = 'ctacte_pagos' and x->>'Impuesto' like '30 %' group by 1, 2)
select d.org_id, d.periodo, round(d.saldo_ddjj, 2) as saldo_declarado, round(v.saldo_arca, 2) as saldo_comprobantes,
  round(d.ret_perc, 2) as retenciones_percepciones, round(d.a_pagar, 2) as a_pagar_declarado, round(pg.pagado, 2) as pagado,
  coalesce(nc.n, 0) as facturas_no_computadas, round(coalesce(nc.iva, 0), 2) as iva_no_computado
from d left join v on v.org_id = d.org_id and v.periodo = d.periodo
left join nc on nc.org_id = d.org_id and nc.periodo = d.periodo
left join pg on pg.org_id = d.org_id and pg.periodo = d.periodo;

grant select on public.arca_iva_no_computado, public.arca_iva_control to authenticated;

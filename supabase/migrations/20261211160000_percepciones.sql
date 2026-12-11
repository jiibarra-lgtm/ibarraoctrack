-- Percepciones sufridas: de ARCA (Mis Retenciones: IVA y Ganancias) pegadas a cada factura de compra; lo que queda de "otros tributos"
-- de la factura sin identificar suele ser IIBB (CABA/provincias) o impuestos internos.
create or replace view public.arca_percepciones with (security_invoker = true) as
select p.org_id, p.fecha, p.agente_cuit, p.impuesto, p.regimen, p.importe, p.comprobante, p.desc_comprobante,
  case p.impuesto when 767 then 'IVA' when 217 then 'Ganancias' else p.impuesto::text end as tributo,
  v.id as arca_voucher_id, v.name as proveedor,
  case when v.id is not null then 'factura' when p.desc_comprobante ilike 'OTRO%' then 'banco_tarjeta' else 'sin_factura' end as origen
from public.arca_retenciones p
left join lateral (
  select x.id, x.name from public.arca_vouchers x
   where x.org_id = p.org_id and x.direction = 'recibido' and x.doc_number = p.agente_cuit
     and (right(p.comprobante, 8)::bigint = x.number or right(p.comprobante, 12)::bigint = x.number)
     and position(lpad(x.point_of_sale::text, 4, '0') in p.comprobante) > 0
     and x.issue_date between coalesce(p.fecha_comprobante, p.fecha) - 5 and coalesce(p.fecha_comprobante, p.fecha) + 5
   limit 1) v on true
where p.tipo = 'PERCEPCION' and p.comprobante ~ '^[0-9]+$';

-- Por factura de compra: otros tributos de la factura vs lo identificado en ARCA
create or replace view public.arca_factura_tributos with (security_invoker = true) as
select v.org_id, v.id as arca_voucher_id, v.issue_date, v.voucher_type, v.point_of_sale, v.number, v.doc_number as cuit, v.name,
  round(coalesce(v.other_taxes, 0) * coalesce(nullif(v.exchange_rate, 0), 1), 2) as otros_tributos,
  round(coalesce(sum(p.importe) filter (where p.tributo = 'IVA'), 0), 2) as perc_iva,
  round(coalesce(sum(p.importe) filter (where p.tributo = 'Ganancias'), 0), 2) as perc_ganancias,
  round(greatest(coalesce(v.other_taxes, 0) * coalesce(nullif(v.exchange_rate, 0), 1) - coalesce(sum(p.importe), 0), 0), 2) as sin_identificar
from public.arca_vouchers v
left join public.arca_percepciones p on p.arca_voucher_id = v.id
where v.direction = 'recibido' and (coalesce(v.other_taxes, 0) <> 0 or p.arca_voucher_id is not null)
group by v.org_id, v.id;

-- Resumen mensual (lo que el contador tiene que descontar)
create or replace view public.arca_percepciones_mensual with (security_invoker = true) as
with f as (select org_id, to_char(issue_date, 'YYYYMM') as periodo, sum(perc_iva) as iva_fact, sum(perc_ganancias) as gan_fact, sum(sin_identificar) as sin_ident, count(*) filter (where sin_identificar > 0) as n_sin_ident
           from public.arca_factura_tributos group by 1, 2),
b as (select org_id, to_char(fecha, 'YYYYMM') as periodo, sum(importe) filter (where tributo = 'IVA') as iva_banco, sum(importe) filter (where tributo = 'Ganancias') as gan_banco
      from public.arca_percepciones where arca_voucher_id is null group by 1, 2),
d as (select p.org_id, r->>'periodo' as periodo, (r->'dj'->'determinacionImpuesto'->>'totalRetPercepPagosCuenta')::numeric as iva_ddjj
      from public.arca_portal p, jsonb_array_elements(p.rows) r where p.source = 'iva_ddjj')
select coalesce(f.org_id, b.org_id) as org_id, coalesce(f.periodo, b.periodo) as periodo,
  round(coalesce(f.iva_fact, 0), 2) as perc_iva_facturas, round(coalesce(b.iva_banco, 0), 2) as perc_iva_bancos,
  round(coalesce(f.gan_fact, 0) + coalesce(b.gan_banco, 0), 2) as perc_ganancias,
  round(coalesce(f.sin_ident, 0), 2) as otros_sin_identificar, coalesce(f.n_sin_ident, 0) as facturas_sin_identificar,
  d.iva_ddjj as perc_iva_declaradas
from f full join b on b.org_id = f.org_id and b.periodo = f.periodo
left join d on d.org_id = coalesce(f.org_id, b.org_id) and d.periodo = coalesce(f.periodo, b.periodo);

grant select on public.arca_percepciones, public.arca_factura_tributos, public.arca_percepciones_mensual to authenticated;

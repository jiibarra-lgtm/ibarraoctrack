-- Tributos por factura según el Libro IVA del contador (percepción IVA, IIBB, municipales, impuestos internos, otros) junto a lo de ARCA
create or replace view public.arca_liva_tributos with (security_invoker = true) as
select p.org_id, substring(p.source from 11) as periodo, x->>'cuit' as cuit, (x->>'t')::int as t, (x->>'pv')::int as pv, (x->>'n')::bigint as n,
  (x->>'perc_iva')::numeric as perc_iva, (x->>'perc_iibb')::numeric as perc_iibb, (x->>'perc_munic')::numeric as perc_munic, (x->>'internos')::numeric as internos,
  coalesce((x->>'otros')::numeric, 0) + coalesce((x->>'perc_nac')::numeric, 0) + coalesce((x->>'no_categ')::numeric, 0) as otros
from public.arca_portal p, jsonb_array_elements(p.rows) x where p.source like 'liva_trib_%';

create or replace view public.arca_factura_tributos with (security_invoker = true) as
select v.org_id, v.id as arca_voucher_id, v.issue_date, v.voucher_type, v.point_of_sale, v.number, v.doc_number as cuit, v.name,
  round(coalesce(v.other_taxes, 0) * coalesce(nullif(v.exchange_rate, 0), 1), 2) as otros_tributos,
  round(coalesce(sum(p.importe) filter (where p.tributo = 'IVA'), 0), 2) as perc_iva,
  round(coalesce(sum(p.importe) filter (where p.tributo = 'Ganancias'), 0), 2) as perc_ganancias,
  round(greatest(coalesce(v.other_taxes, 0) * coalesce(nullif(v.exchange_rate, 0), 1) - coalesce(sum(p.importe), 0), 0), 2) as sin_identificar,
  max(l.perc_iibb) as libro_iibb, max(l.internos) as libro_internos, max(l.perc_iva) as libro_perc_iva, max(l.otros) as libro_otros, max(l.perc_munic) as libro_munic
from public.arca_vouchers v
left join public.arca_percepciones p on p.arca_voucher_id = v.id
left join public.arca_liva_tributos l on l.org_id = v.org_id and l.cuit = v.doc_number and l.t = v.voucher_type and l.pv = v.point_of_sale and l.n = v.number
where v.direction = 'recibido' and (coalesce(v.other_taxes, 0) <> 0 or p.arca_voucher_id is not null)
group by v.org_id, v.id;
grant select on public.arca_liva_tributos, public.arca_factura_tributos to authenticated;

-- Tablero de licitaciones: todo sumado por día (pesos), para las tarjetas con "vs período anterior"
create or replace function public.biz_daily(p_org uuid, p_from date, p_to date)
returns table (d date, awarded numeric, orders integer, sales_net numeric, sales_costed numeric, est_cost numeric, est_profit numeric,
               delivered numeric, deliveries integer, invoiced numeric, collected numeric, purchases numeric, customers integer)
language sql stable security invoker set search_path = '' as $$
  with days as (select g::date d from generate_series(p_from, p_to, interval '1 day') g),
  po as (
    select p.issue_date d, p.total_amount, p.customer_id, pr.sales_net, pr.direct_cost_estimated, pr.operating_profit_estimated
      from public.purchase_orders p left join public.po_profitability pr on pr.purchase_order_id = p.id
     where p.org_id = p_org and p.currency = 'ARS' and p.status not in ('anulada', 'borrador') and p.issue_date between p_from and p_to
  ),
  dl as (
    select coalesce(dv.actual_date, dv.planned_date) d, dv.id, sum(di.quantity * i.unit_price) v
      from public.deliveries dv join public.delivery_items di on di.delivery_id = dv.id join public.purchase_order_items i on i.id = di.purchase_order_item_id
     where dv.org_id = p_org and dv.status in ('entregada', 'recibida_provisional', 'conformada') and coalesce(dv.actual_date, dv.planned_date) between p_from and p_to
     group by 1, 2
  ),
  inv as (select issue_date d, total_amount v from public.invoice_balances where org_id = p_org and currency = 'ARS' and status = 'emitida' and issue_date between p_from and p_to),
  col as (select payment_date d, coalesce(amount_received, 0) + coalesce(withholdings, 0) v from public.collections where org_id = p_org and coalesce(status, '') <> 'anulada' and payment_date between p_from and p_to),
  pur as (select invoice_date d, total_amount v from public.purchases where org_id = p_org and currency = 'ARS' and status = 'confirmada' and invoice_date between p_from and p_to)
  select days.d,
    coalesce((select sum(total_amount) from po where po.d = days.d), 0),
    (select count(*)::int from po where po.d = days.d),
    coalesce((select sum(sales_net) from po where po.d = days.d), 0),
    coalesce((select sum(sales_net) from po where po.d = days.d and operating_profit_estimated is not null), 0),
    coalesce((select sum(direct_cost_estimated) from po where po.d = days.d and operating_profit_estimated is not null), 0),
    coalesce((select sum(operating_profit_estimated) from po where po.d = days.d), 0),
    coalesce((select sum(v) from dl where dl.d = days.d), 0),
    (select count(*)::int from dl where dl.d = days.d),
    coalesce((select sum(v) from inv where inv.d = days.d), 0),
    coalesce((select sum(v) from col where col.d = days.d), 0),
    coalesce((select sum(v) from pur where pur.d = days.d), 0),
    (select count(distinct customer_id)::int from po where po.d = days.d)
  from days order by days.d;
$$;
revoke all on function public.biz_daily(uuid, date, date) from public, anon;
grant execute on function public.biz_daily(uuid, date, date) to authenticated;

create or replace function public.biz_top_products(p_org uuid, p_from date, p_to date, p_limit int default 8)
returns table (name text, code text, amount numeric, qty numeric, orders integer)
language sql stable security invoker set search_path = '' as $$
  select coalesce(max(pr.description), min(i.description_original)) name, coalesce(i.bac_code, left(i.description_original, 60)) code,
         sum(i.total_amount) amount, sum(i.quantity) qty, count(distinct i.purchase_order_id)::int orders
    from public.purchase_order_items i
    join public.purchase_orders p on p.id = i.purchase_order_id
    left join public.products pr on pr.id = i.product_id
   where p.org_id = p_org and p.currency = 'ARS' and p.status not in ('anulada', 'borrador') and p.issue_date between p_from and p_to
   group by 2 order by 3 desc limit p_limit;
$$;
revoke all on function public.biz_top_products(uuid, date, date, int) from public, anon;
grant execute on function public.biz_top_products(uuid, date, date, int) to authenticated;

-- Checker de facturas de compras ML: vincular la factura con SU compra (no por parecido) y no perder las que llegan.
-- Antes: se bajaba el PDF de ML, se guardaba como factura de proveedor y después se buscaba la compra por importe/fecha/nombre.
-- Si el PDF no se podía leer, si ARCA todavía no la tenía o el parecido no alcanzaba, la compra quedaba "sin factura".
alter table public.ml_orders add column if not exists invoice_doc jsonb;
comment on column public.ml_orders.invoice_doc is 'Factura que mandó el vendedor (por ML o mensaje): pack, archivo, letra y qué pasó al cargarla';

create or replace view public.ml_orders_overview with (security_invoker = true) as
select o.id, o.org_id, o.kind, o.ml_id, o.title, o.extra_items, o.quantity, o.unit_price, o.total_amount, o.counterpart, o.shipping, o.eta, o.status,
  o.ordered_at, o.shipped_at, o.delivered_at, o.invoice_available, o.purchase_order_id, o.po_item_id, o.link_source, o.link_score, o.no_link, o.notes,
  o.created_at, o.updated_at, o.api_ids, o.fees, o.api_synced_at, o.api_items, o.merged_into, o.invoice_fetched_at, o.invoice_checked_at,
  o.invoice_id, o.invoice_link, o.invoice_none,
  coalesce(po.bac_number, po.display_number) as po_number, po.customer_name as po_customer,
  i.line_number as po_line, i.description_original as po_item_description, i.quantity as po_item_quantity, i.unit_price as po_item_unit_price,
  case when o.unit_price is not null then o.unit_price
       when o.total_amount is not null and o.quantity > 0 then round(o.total_amount / o.quantity, 2) end as unit_value,
  si.letter as inv_letter, si.point_of_sale as inv_pos, si.number as inv_number, si.total as inv_total,
  si.supplier_name as inv_supplier, si.issue_date as inv_date, si.source as inv_source,
  o.invoice_doc
from public.ml_orders o
left join public.purchase_orders_overview po on po.id = o.purchase_order_id
left join public.purchase_order_items i on i.id = o.po_item_id
left join public.supplier_invoices si on si.id = o.invoice_id
where o.merged_into is null;
grant select on public.ml_orders_overview to authenticated;

-- Guarda la factura que bajó de ML para ESTA compra y la vincula directo (por número de comprobante).
create or replace function public.ml_order_invoice(p_org uuid, p_order uuid, p_inv jsonb, p_doc jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_r text; v_id uuid; v_pv int; v_num bigint; v_total numeric;
begin
  if p_inv is not null then
    v_r := public.store_supplier_invoice(p_org, p_inv, 'mercadolibre');
    perform public.supplier_invoice_match_arca(p_org);
    v_pv := case when p_inv->>'point_of_sale' ~ '^\d{1,5}$' then (p_inv->>'point_of_sale')::int end;
    v_num := case when p_inv->>'number' ~ '^\d{1,9}$' then (p_inv->>'number')::bigint end;
    v_total := case when p_inv->>'total' ~ '^-?\d{1,15}(\.\d+)?$' then (p_inv->>'total')::numeric end;
    select s.id into v_id from public.supplier_invoices s
     where s.org_id = p_org and not s.hidden
       and ((s.mail_id = p_inv->>'mail_id')
            or (v_num is not null and s.point_of_sale = v_pv and s.number = v_num
                and (s.supplier_cuit = nullif(p_inv->>'issuer_cuit', '') or (v_total is not null and abs(coalesce(s.total, 0) - v_total) <= 2))))
       and not exists (select 1 from public.ml_orders m where m.invoice_id = s.id and m.id <> p_order)
     order by (s.mail_id = p_inv->>'mail_id') desc nulls last limit 1;
  else
    v_r := 'sin_leer';
  end if;
  update public.ml_orders set
    invoice_id = coalesce(invoice_id, v_id),
    invoice_link = case when invoice_id is null and v_id is not null then 'auto' else invoice_link end,
    invoice_doc = coalesce(p_doc, '{}'::jsonb) || jsonb_build_object('result', v_r, 'at', now()),
    invoice_fetched_at = now()
  where org_id = p_org and id = p_order;
  return coalesce(v_r, 'ok');
end $$;
revoke all on function public.ml_order_invoice(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;

-- ml_stock: nueva acción 'order_invoice'
do $mig$
declare d text;
begin
  select pg_get_functiondef('public.ml_stock'::regproc) into d;
  if position('order_invoice' in d) > 0 then return; end if;
  d := replace(d, $x$'invoice_done', 'store_invoice')$x$, $x$'invoice_done', 'store_invoice', 'order_invoice')$x$);
  d := replace(d, $x$  elsif p_action = 'store_invoice' then$x$, $x$  elsif p_action = 'order_invoice' then
    return jsonb_build_object('result', public.ml_order_invoice(v_org, (p_data->>'order_id')::uuid, p_data->'invoice', p_data->'doc'));
  elsif p_action = 'store_invoice' then$x$);
  execute d;
end $mig$;

-- Las facturas que el bot de mensajes ya detectó (subidas a ML o mandadas por mensaje) quedan anotadas en su compra
create or replace function public.ml_orders_doc_from_msgs(p_org uuid)
returns void language sql security definer set search_path = '' as $$
  update public.ml_orders o set invoice_doc = l.invoice || jsonb_build_object('result', 'detectada_por_mensajes', 'at', l.updated_at)
    from public.ml_msg_log l
   where o.org_id = p_org and l.org_id = p_org and o.kind = 'compra' and o.invoice_doc is null
     and l.kind = 'compra_factura' and l.invoice is not null and l.ref = any(o.api_ids);
$$;
revoke all on function public.ml_orders_doc_from_msgs(uuid) from public, anon, authenticated;

create or replace function public.ml_link_invoices_now(p_org uuid)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_org_role(p_org, array['admin', 'finanzas', 'compras']::public.app_role[]) then return 0; end if;
  perform public.ml_orders_doc_from_msgs(p_org);
  return public.ml_link_invoices(p_org);
end $$;

-- Volver a buscar la factura de las compras de los últimos 45 días que quedaron sin vincular (ahora se vinculan directo)
update public.ml_orders set invoice_fetched_at = null, invoice_checked_at = null
 where kind = 'compra' and invoice_id is null and not invoice_none and status <> 'cancelada'
   and coalesce(ordered_at, created_at) > now() - interval '45 days';
select public.ml_orders_doc_from_msgs(org_id) from public.ml_connection;

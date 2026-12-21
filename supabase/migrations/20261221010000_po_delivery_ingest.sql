-- Lugar y plazo de entrega de las órdenes, leídos de la tabla "Detalle de entrega" del documento contractual en BAC
-- desde el navegador del usuario, con una clave temporal (purpose 'bac_po'). Sólo completa lo que falta.
create or replace function public.po_delivery_ingest(p_token text, p_bac text, p_data jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_po uuid; r jsonb; v_n int := 0; v_k int;
begin
  select org_id into v_org from public.load_tokens where token = p_token and purpose = 'bac_po' and expires_at > now() and used_count < 800;
  if v_org is null then raise exception 'Clave inválida o vencida' using errcode = '28000'; end if;
  if p_bac !~ '^[0-9]{1,5}-[0-9]{1,7}-OC[0-9]{2}$' or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 200000 then
    raise exception 'Datos inválidos';
  end if;
  update public.load_tokens set used_count = used_count + 1 where token = p_token;
  select id into v_po from public.purchase_orders where org_id = v_org and bac_number = p_bac;
  if v_po is null then return 0; end if;
  update public.purchase_orders set
    delivery_place = coalesce(delivery_place, nullif(left(p_data->>'place', 500), '')),
    delivery_term_text = coalesce(delivery_term_text, nullif(left(p_data->>'term', 200), '')),
    delivery_term_days = coalesce(delivery_term_days, case when p_data->>'term_days' ~ '^\d{1,3}$' then (p_data->>'term_days')::int end),
    perfected_date = coalesce(perfected_date, case when p_data->>'perfected' ~ '^\d{4}-\d{2}-\d{2}$' then (p_data->>'perfected')::date end),
    updated_at = now()
  where id = v_po;
  for r in select * from jsonb_array_elements(coalesce(p_data->'items', '[]'::jsonb)) loop
    update public.purchase_order_items set
      delivery_address = coalesce(delivery_address, nullif(left(r->>'address', 300), '')),
      delivery_phone = coalesce(delivery_phone, nullif(left(r->>'phone', 60), '')),
      delivery_term = coalesce(delivery_term, nullif(left(r->>'term', 200), '')),
      delivery_notes = coalesce(delivery_notes, nullif(left(r->>'notes', 500), ''))
    where purchase_order_id = v_po and line_number::text = r->>'line';
    get diagnostics v_k = row_count; v_n := v_n + v_k;
  end loop;
  return v_n;
end $$;
revoke all on function public.po_delivery_ingest(text, text, jsonb) from public;
grant execute on function public.po_delivery_ingest(text, text, jsonb) to anon, authenticated;

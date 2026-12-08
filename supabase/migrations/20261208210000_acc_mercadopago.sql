-- Contabilidad: cobros de Mercado Pago (cancela deudores; neto a la cuenta MP 1.1.12; comisión, imp. al cheque e IIBB según el cargo que informa MP)
do $$
declare d text; snip text;
begin
  d := pg_get_functiondef('public.acc_generate(uuid,date,date)'::regprocedure);
  if position('''mercadopago''' in d) > 0 then return; end if;
  snip := $s$
  insert into public.acc_accounts (org_id, code, name, type, imputable, active)
  select p_org, '1.1.12', 'Mercado Pago', a.type, true, true from public.acc_accounts a where a.org_id = p_org and a.code = '1.1.11'
  on conflict do nothing;
  for r in
    select p.mp_id, p.date_approved, p.date_created, p.gross, p.fee, p.net, p.description, p.counterpart,
      coalesce((select sum((c->>'amount')::numeric) from jsonb_array_elements(p.raw->'charges') c where c->>'type' = 'tax' and c->>'name' ~ 'debitos_creditos'), 0) as t_cheque,
      coalesce((select sum((c->>'amount')::numeric) from jsonb_array_elements(p.raw->'charges') c where c->>'type' = 'tax' and c->>'name' ~ '(sirtac|caba|iibb|sircupa|buenos_aires)'), 0) as t_iibb,
      p.taxes
    from public.mp_payments p
    where p.org_id = p_org and p.direction = 'in' and p.status = 'approved'
      and (coalesce(p.date_approved, p.date_created) at time zone 'America/Argentina/Buenos_Aires')::date between p_from and p_to
  loop
    v_a := round(r.gross, 2);
    v_oth := round(r.taxes - r.t_cheque - r.t_iibb, 2);
    perform public.acc_post(p_org, (coalesce(r.date_approved, r.date_created) at time zone 'America/Argentina/Buenos_Aires')::date,
      'Mercado Pago: cobro ' || coalesce(r.counterpart, r.description, r.mp_id::text), 'mercadopago', r.mp_id::text,
      jsonb_build_array(
        jsonb_build_array('1.1.12', greatest(round(r.net, 2), 0), greatest(-round(r.net, 2), 0)),
        jsonb_build_array('5.2.01', round(r.fee, 2), 0),
        jsonb_build_array('5.2.02', round(r.t_cheque, 2), 0),
        jsonb_build_array('1.1.07', round(r.t_iibb, 2), 0),
        jsonb_build_array('1.1.10', v_oth, 0),
        jsonb_build_array('1.1.03', 0, v_a)));
  end loop;

  select count(*) into v_n$s$;
  d := replace(d, E'\n  select count(*) into v_n', snip);
  execute d;
end $$;

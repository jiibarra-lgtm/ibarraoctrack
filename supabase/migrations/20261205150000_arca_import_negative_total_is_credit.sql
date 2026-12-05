-- Mis Comprobantes: un comprobante que ARCA informa con total negativo se guarda como crédito (resta)
do $$
declare d text;
begin
  d := pg_get_functiondef('public.import_arca_vouchers(uuid,text,jsonb,text)'::regprocedure);
  d := replace(d, '(v_r->>''voucher_type'')::int in (3, 8, 13, 53, 203, 208, 213)', '((v_r->>''voucher_type'')::int in (3, 8, 13, 53, 203, 208, 213) or coalesce((v_r->>''negative'')::boolean, false))');
  execute d;
end $$;

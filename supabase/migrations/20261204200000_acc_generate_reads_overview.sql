-- acc_generate: los asientos de ventas y compras salen de arca_vouchers_overview (sin facturas de proveedores duplicadas como emitidas)
do $$
declare d text;
begin
  d := pg_get_functiondef('public.acc_generate(uuid,date,date)'::regprocedure);
  d := replace(d, 'from public.arca_vouchers where org_id = p_org and issue_date', 'from public.arca_vouchers_overview where org_id = p_org and issue_date');
  execute d;
end $$;

-- Mis Retenciones (ARCA): retenciones y percepciones reales, cargadas desde la página de ARCA con una clave de un solo uso
create table if not exists public.arca_retenciones (
  org_id uuid not null references public.organizations(id) on delete cascade,
  impuesto int not null, regimen int, agente_cuit text not null, tipo text not null, fecha date not null,
  certificado text not null, importe numeric(16,2) not null, comprobante text, cod_comprobante int, desc_comprobante text,
  fecha_comprobante date, fecha_ingreso timestamptz, loaded_at timestamptz not null default now(),
  primary key (org_id, impuesto, agente_cuit, certificado, tipo, fecha)
);
create index if not exists arca_ret_fecha on public.arca_retenciones (org_id, fecha);
alter table public.arca_retenciones enable row level security;
create policy arca_ret_select on public.arca_retenciones for select to authenticated using (public.is_org_member(org_id));

create table if not exists public.load_tokens (
  token text primary key, org_id uuid not null references public.organizations(id) on delete cascade,
  purpose text not null, expires_at timestamptz not null, used_count int not null default 0
);
alter table public.load_tokens enable row level security;

create or replace function public.arca_ret_ingest(p_token text, p_rows jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; n int;
begin
  select org_id into v_org from public.load_tokens where token = p_token and purpose = 'arca_ret' and expires_at > now() and used_count < 20;
  if v_org is null then raise exception 'Clave inválida o vencida' using errcode = '28000'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then raise exception 'Datos inválidos'; end if;
  update public.load_tokens set used_count = used_count + 1 where token = p_token;
  insert into public.arca_retenciones (org_id, impuesto, regimen, agente_cuit, tipo, fecha, certificado, importe, comprobante, cod_comprobante, desc_comprobante, fecha_comprobante, fecha_ingreso)
  select v_org, (x->>'impuestoRetenido')::int, (x->>'codigoRegimen')::int, x->>'cuitAgenteRetencion', x->>'descripcionOperacion', (x->>'fechaRetencion')::date,
    coalesce(x->>'numeroCertificado', ''), (x->>'importeRetenido')::numeric, x->>'numeroComprobante', (x->>'codigoComprobante')::int, x->>'descripcionComprobante',
    (x->>'fechaComprobante')::date, (x->>'fechaIngreso')::timestamptz
  from jsonb_array_elements(p_rows) x
  where x->>'impuestoRetenido' is not null and x->>'fechaRetencion' is not null and x->>'importeRetenido' is not null
  on conflict (org_id, impuesto, agente_cuit, certificado, tipo, fecha) do update set importe = excluded.importe, regimen = excluded.regimen, comprobante = excluded.comprobante, loaded_at = now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.arca_ret_ingest(text, jsonb) from public;
grant execute on function public.arca_ret_ingest(text, jsonb) to anon, authenticated;

-- La vista mensual de retenciones usa las de ARCA cuando ya están; si no, la estimación
do $$
declare d text;
begin
  if to_regclass('public.tax_withholdings_estimated') is null then
    d := pg_get_viewdef('public.tax_withholdings_monthly'::regclass);
    execute 'create or replace view public.tax_withholdings_estimated with (security_invoker = true) as ' || d;
  end if;
end $$;
create or replace view public.tax_withholdings_monthly with (security_invoker = true) as
with a as (
  select org_id, to_char(fecha, 'YYYY-MM') as month,
    sum(importe) filter (where impuesto = 217) as gan,
    sum(importe) filter (where impuesto = 767 and tipo = 'RETENCION') as iva
  from public.arca_retenciones group by 1, 2
)
select coalesce(e.org_id, a.org_id) as org_id, coalesce(e.month, a.month) as month,
  coalesce(e.ret_iibb, 0) as ret_iibb,
  case when a.gan is not null then a.gan else coalesce(e.ret_ganancias, 0) end as ret_ganancias,
  coalesce(e.ret_iva, 0) + coalesce(a.iva, 0) as ret_iva,
  coalesce(e.ret_suss, 0) as ret_suss, coalesce(e.ret_otras, 0) as ret_otras, coalesce(e.sircreb, 0) as sircreb,
  coalesce(e.percepciones, 0) as percepciones, coalesce(e.imp_cheque, 0) as imp_cheque, coalesce(e.imp_cheque_cred, 0) as imp_cheque_cred,
  coalesce(e.creditos, 0) as creditos,
  case when a.gan is not null then 'arca' else 'estimada' end as ganancias_origen
from public.tax_withholdings_estimated e
full join a on a.org_id = e.org_id and a.month = e.month;

-- Contabilidad: ajuste mensual para que las retenciones de Ganancias queden iguales a ARCA
do $$
declare d text; snip text;
begin
  d := pg_get_functiondef('public.acc_generate(uuid,date,date)'::regprocedure);
  if position('ajuste_ret_gan' in d) > 0 then return; end if;
  snip := $s$
  -- Ajuste: retenciones/percepciones de Ganancias según ARCA (Mis Retenciones) contra lo estimado en los cobros
  for r in
    select x.month, x.real_g, coalesce(y.est_g, 0) as est_g from (
      select to_char(fecha, 'YYYY-MM') as month, sum(importe) as real_g from public.arca_retenciones
      where org_id = p_org and impuesto = 217 and fecha between p_from and p_to group by 1) x
    left join (
      select to_char(b.mov_date, 'YYYY-MM') as month, sum(m.ret_ganancias) as est_g from public.bank_matches m join public.bank_movements b on b.id = m.bank_movement_id
      where b.org_id = p_org and b.mov_date between p_from and p_to group by 1) y on y.month = x.month
  loop
    v_a := round(r.real_g - r.est_g, 2);
    if v_a <> 0 then
      perform public.acc_post(p_org, (to_date(r.month || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date,
        'Ajuste retenciones de Ganancias según ARCA ' || r.month, 'ajuste_ret_gan', r.month,
        case when v_a > 0 then jsonb_build_array(jsonb_build_array('1.1.08', v_a, 0), jsonb_build_array('1.1.03', 0, v_a))
             else jsonb_build_array(jsonb_build_array('1.1.03', -v_a, 0), jsonb_build_array('1.1.08', 0, -v_a)) end);
    end if;
  end loop;

  select count(*) into v_n$s$;
  d := replace(d, E'\n  select count(*) into v_n', snip);
  execute d;
end $$;

-- Cuenta corriente con proveedores: facturas de ARCA (recibidas) contra pagos vistos en el banco (transferencias al CUIT del proveedor)
create or replace view public.supplier_ledger with (security_invoker = true) as
select v.org_id, v.doc_number as cuit, v.issue_date as fecha, 'factura'::text as tipo,
  (case when v.credit_note then 'NC ' else '' end) || coalesce(v.letter, '') || ' ' || lpad(v.point_of_sale::text, 5, '0') || '-' || lpad(v.number::text, 8, '0') as detalle,
  case when v.credit_note then 0 else round(abs(v.total) * coalesce(nullif(v.exchange_rate, 0), 1), 2) end as debe,
  case when v.credit_note then round(abs(v.total) * coalesce(nullif(v.exchange_rate, 0), 1), 2) else 0 end as haber,
  v.name as nombre, v.id::text as ref
from public.arca_vouchers_overview v
where v.direction = 'recibido' and v.doc_number is not null and v.doc_number <> ''
union all
select b.org_id, b.counterpart_cuit, b.mov_date, 'pago', 'Banco: ' || coalesce(b.counterpart_name, b.detail), 0, b.amount, b.counterpart_name, b.id::text
from public.bank_movements b
where b.direction = 'out' and b.counterpart_cuit is not null and b.counterpart_cuit <> '' and b.amount > 0;

create or replace view public.supplier_balances with (security_invoker = true) as
select org_id, cuit,
  (array_agg(nombre order by (tipo = 'factura') desc, fecha desc) filter (where nombre is not null))[1] as nombre,
  round(sum(debe), 2) as facturado, round(sum(haber) filter (where tipo = 'factura'), 2) as notas_credito,
  round(sum(haber) filter (where tipo = 'pago'), 2) as pagado, round(sum(debe) - sum(haber), 2) as saldo,
  max(fecha) filter (where tipo = 'factura') as ultima_factura, max(fecha) filter (where tipo = 'pago') as ultimo_pago,
  count(*) filter (where tipo = 'factura') as facturas, count(*) filter (where tipo = 'pago') as pagos
from public.supplier_ledger
group by org_id, cuit;

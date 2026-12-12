-- Mensajes automáticos de Mercado Libre: pedido de factura A en compras y mensajes en ventas.
create table if not exists public.ml_msg_log (
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null,              -- compra_factura | venta_mensaje | venta_fuera_horario
  ref text not null,               -- pack u orden
  state text not null default 'pendiente',  -- compra_factura: pendiente, pedida, recordada, recibida, no_es_a, error · ventas: enviado, error
  title text,                      -- producto
  counterpart text,                -- vendedor o comprador
  counterpart_id text,
  amount numeric,
  sent int not null default 0,     -- mensajes enviados
  last_sent_at timestamptz,
  invoice jsonb,                   -- {letter, source, file_id, filename}
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, kind, ref)
);
alter table public.ml_msg_log enable row level security;
drop policy if exists ml_msg_log_read on public.ml_msg_log;
create policy ml_msg_log_read on public.ml_msg_log for select to authenticated using (public.is_org_member(org_id));

alter table public.ml_settings add column if not exists msg_prefs jsonb not null default '{}'::jsonb;

-- que la sincronización de ML pueda leer y escribir la tabla nueva
do $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.proname = 'ml_pro' and p.pronamespace = 'public'::regnamespace;
  if position('''ml_msg_log''' in d) > 0 then return; end if;
  d := replace(d, $x$'ml_visits_daily'];$x$, $x$'ml_visits_daily','ml_msg_log'];$x$);
  execute d;
end $$;

-- liviano: se borran solos a los 120 días
create or replace function public.ml_msg_log_prune() returns void language sql security definer set search_path = '' as $$
  delete from public.ml_msg_log where updated_at < now() - interval '120 days';
$$;

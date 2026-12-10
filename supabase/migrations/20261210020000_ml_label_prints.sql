-- Etiquetas de ML impresas desde la app (para la impresión automática: no repetir ni perder ninguna)
create table if not exists public.ml_label_prints (
  org_id uuid not null references public.organizations(id) on delete cascade,
  shipment_id bigint not null,
  order_id bigint,
  downloaded_at timestamptz not null default now(),
  printed_at timestamptz,
  primary key (org_id, shipment_id)
);
alter table public.ml_label_prints enable row level security;
drop policy if exists ml_label_prints_rw on public.ml_label_prints;
create policy ml_label_prints_rw on public.ml_label_prints for all to authenticated
  using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));
-- liviano: se borran solas las de más de 60 días
create or replace function public.ml_label_prints_prune() returns void language sql security definer set search_path = '' as $$
  delete from public.ml_label_prints where downloaded_at < now() - interval '60 days';
$$;

-- Remitos a medio hacer (se siguen en cualquier dispositivo) y remitos programados para un día
create table if not exists public.remito_drafts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  title text not null default '' check (length(title) <= 300),
  scheduled_for date,
  payload jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists remito_drafts_org_idx on public.remito_drafts (org_id, scheduled_for nulls last, updated_at desc);
alter table public.remito_drafts enable row level security;
create policy remito_drafts_select on public.remito_drafts for select to authenticated using (public.is_org_member(org_id));
create policy remito_drafts_write on public.remito_drafts for all to authenticated
  using (public.has_org_role(org_id, array['admin','compras','finanzas','logistica']::public.app_role[]))
  with check (public.has_org_role(org_id, array['admin','compras','finanzas','logistica']::public.app_role[]));

-- Publicaciones de ML: precio que paga el comprador (con promoción), promoción activa y detalle de la comisión.
alter table public.ml_items
  add column if not exists sale_price numeric,       -- lo que paga hoy el comprador (con la promo, si hay)
  add column if not exists regular_price numeric,    -- precio de lista (tachado cuando hay promo)
  add column if not exists promo jsonb,              -- {type, name, status, finish, seller_pct, meli_pct} de la promo activa
  add column if not exists promos_available int,     -- promociones a las que se puede sumar
  add column if not exists fee_pct numeric,          -- comisión % de ML sobre el precio de venta
  add column if not exists fee_fixed numeric;        -- costo fijo por unidad (publicaciones baratas)

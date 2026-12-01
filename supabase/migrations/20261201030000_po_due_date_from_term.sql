-- Vencimiento de entrega = fecha de perfeccionamiento + plazo (hábiles: saltea sábados y domingos)
create or replace function public.add_business_days(p_from date, p_days int)
returns date language plpgsql immutable set search_path = '' as $$
declare d date := p_from; n int := 0;
begin
  if p_days is null or p_from is null then return null; end if;
  while n < p_days loop
    d := d + 1;
    if extract(isodow from d) < 6 then n := n + 1; end if;
  end loop;
  return d;
end $$;

create or replace function public.po_set_due_date()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.due_date is null and new.perfected_date is not null and new.delivery_term_days is not null then
    new.due_date := case when coalesce(new.delivery_term_text, '') ilike '%corrid%' then new.perfected_date + new.delivery_term_days
                         else public.add_business_days(new.perfected_date, new.delivery_term_days) end;
  end if;
  return new;
end $$;
drop trigger if exists po_set_due_date on public.purchase_orders;
create trigger po_set_due_date before insert or update of perfected_date, delivery_term_days, delivery_term_text on public.purchase_orders
for each row execute function public.po_set_due_date();

update public.purchase_orders set due_date = case when coalesce(delivery_term_text, '') ilike '%corrid%' then perfected_date + delivery_term_days
  else public.add_business_days(perfected_date, delivery_term_days) end
where due_date is null and perfected_date is not null and delivery_term_days is not null;

-- Keep fridge inventory correct when an owner edits the quantity of a linked sale.
-- The current sales editor changes quantity/name/price, not the linked product.
-- This adds append-only adjustment movements and preserves the original sale movement.

create or replace function public.track_fridge_sale_quantity_updates()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item_id uuid;
  v_period date;
  v_adjustment_quantity integer;
begin
  if new.quantity = old.quantity then
    return new;
  end if;

  -- Prefer the item and month actually recorded for the original sale.
  select item_id, period_month
    into v_item_id, v_period
  from public.fridge_stock_movements
  where source_table = 'sales'
    and source_id = old.id
    and movement_type = 'sale'
  limit 1;

  -- Fallback supports sales that existed before their product was linked to inventory.
  if v_item_id is null and old.product_id is not null then
    select id into v_item_id
    from public.fridge_inventory_items
    where product_id = old.product_id
    limit 1;
    v_period := date_trunc(
      'month',
      old.created_at at time zone 'Africa/Cairo'
    )::date;
  end if;

  if v_item_id is not null then
    v_adjustment_quantity := abs(new.quantity - old.quantity);

    insert into public.fridge_stock_movements
      (item_id, movement_type, quantity, period_month, source_table, source_id, created_by, notes)
    values
      (
        v_item_id,
        case when new.quantity > old.quantity then 'sale' else 'sale_return' end,
        v_adjustment_quantity,
        coalesce(v_period, date_trunc('month', new.created_at at time zone 'Africa/Cairo')::date),
        'sales_adjustment',
        gen_random_uuid(),
        new.created_by,
        'تسوية فرق كمية عملية بيع معدلة'
      );
  end if;

  return new;
end;
$$;

drop trigger if exists fridge_track_sale_updates on public.sales;
create trigger fridge_track_sale_updates
after update of quantity on public.sales
for each row execute function public.track_fridge_sale_quantity_updates();

revoke all on function public.track_fridge_sale_quantity_updates() from public;

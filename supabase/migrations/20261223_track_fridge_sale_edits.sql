-- Keep fridge inventory correct when an owner edits a linked sale quantity or product.
-- This creates append-only adjustment movements; the original sale movement is preserved.

create or replace function public.track_fridge_sale_updates()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_item_id uuid;
  v_new_item_id uuid;
  v_old_period date;
  v_new_period date;
  v_adjustment_quantity integer;
begin
  if new.product_id is not distinct from old.product_id
     and new.quantity = old.quantity then
    return new;
  end if;

  -- Prefer the item and month that were actually recorded for the original sale.
  select item_id, period_month
    into v_old_item_id, v_old_period
  from public.fridge_stock_movements
  where source_table = 'sales'
    and source_id = old.id
    and movement_type = 'sale'
  limit 1;

  -- Fallback supports sales that existed before their product was linked to inventory.
  if v_old_item_id is null and old.product_id is not null then
    select id into v_old_item_id
    from public.fridge_inventory_items
    where product_id = old.product_id
    limit 1;
    v_old_period := date_trunc(
      'month',
      old.created_at at time zone 'Africa/Cairo'
    )::date;
  end if;

  if new.product_id is not null then
    select id into v_new_item_id
    from public.fridge_inventory_items
    where product_id = new.product_id
    limit 1;
  end if;

  v_new_period := date_trunc(
    'month',
    new.created_at at time zone 'Africa/Cairo'
  )::date;

  if v_old_item_id is not distinct from v_new_item_id then
    -- Same linked item: record only the quantity difference.
    if v_new_item_id is not null and new.quantity <> old.quantity then
      v_adjustment_quantity := abs(new.quantity - old.quantity);

      insert into public.fridge_stock_movements
        (item_id, movement_type, quantity, period_month, source_table, source_id, created_by, notes)
      values
        (
          v_new_item_id,
          case when new.quantity > old.quantity then 'sale' else 'sale_return' end,
          v_adjustment_quantity,
          coalesce(v_old_period, v_new_period),
          'sales_adjustment',
          gen_random_uuid(),
          new.created_by,
          'تسوية فرق كمية عملية بيع معدلة'
        );
    end if;
  else
    -- Product changed: restore the old linked quantity and deduct the new one.
    if v_old_item_id is not null then
      insert into public.fridge_stock_movements
        (item_id, movement_type, quantity, period_month, source_table, source_id, created_by, notes)
      values
        (
          v_old_item_id,
          'sale_return',
          old.quantity,
          coalesce(v_old_period, v_new_period),
          'sales_adjustment_return',
          gen_random_uuid(),
          old.created_by,
          'إرجاع الصنف السابق بعد تعديل عملية البيع'
        );
    end if;

    if v_new_item_id is not null then
      insert into public.fridge_stock_movements
        (item_id, movement_type, quantity, period_month, source_table, source_id, created_by, notes)
      values
        (
          v_new_item_id,
          'sale',
          new.quantity,
          v_new_period,
          'sales_adjustment_sale',
          gen_random_uuid(),
          new.created_by,
          'خصم الصنف الجديد بعد تعديل عملية البيع'
        );
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists fridge_track_sale_updates on public.sales;
create trigger fridge_track_sale_updates
after update of quantity, product_id on public.sales
for each row execute function public.track_fridge_sale_updates();

revoke all on function public.track_fridge_sale_updates() from public;

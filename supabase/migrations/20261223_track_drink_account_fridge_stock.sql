-- Track menu-linked independent drink account orders in the fridge ledger.
-- Orders entered manually without a menu item remain unlinked and do not affect stock.

alter table public.drink_account_orders
  add column if not exists menu_item_id uuid
  references public.bebo_menu(id) on delete set null;

-- Account sales and returns are displayed separately from room-session orders.
alter table public.fridge_stock_movements
  drop constraint if exists fridge_stock_movements_movement_type_check;

alter table public.fridge_stock_movements
  add constraint fridge_stock_movements_movement_type_check
  check (movement_type in (
    'opening',
    'addition',
    'sale',
    'room_sale',
    'sale_return',
    'room_return',
    'account_sale',
    'account_return'
  ));

-- Negative expected stock is valid: it makes over-selling visible instead of
-- silently clipping the expected balance to zero.
alter table public.fridge_stocktake_items
  drop constraint if exists fridge_stocktake_items_expected_quantity_check;

create or replace function public.track_fridge_drink_account_orders()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item_id uuid;
  v_period date;
begin
  if tg_op = 'INSERT' then
    if new.menu_item_id is not null then
      select id
        into v_item_id
      from public.fridge_inventory_items
      where menu_item_id = new.menu_item_id
        and is_active = true
      limit 1;

      if v_item_id is not null then
        v_period := date_trunc(
          'month',
          new.created_at at time zone 'Africa/Cairo'
        )::date;

        insert into public.fridge_stock_movements
          (item_id, movement_type, quantity, period_month, source_table, source_id, created_by)
        values
          (v_item_id, 'account_sale', new.quantity, v_period,
           'drink_account_orders', new.id, new.created_by)
        on conflict do nothing;
      end if;
    end if;

    return new;
  end if;

  -- Owner-deleted linked orders restore the same quantity to the ledger.
  select item_id, period_month
    into v_item_id, v_period
  from public.fridge_stock_movements
  where source_table = 'drink_account_orders'
    and source_id = old.id
    and movement_type = 'account_sale'
  limit 1;

  if v_item_id is not null then
    insert into public.fridge_stock_movements
      (item_id, movement_type, quantity, period_month, source_table, source_id, created_by, notes)
    values
      (v_item_id, 'account_return', old.quantity, v_period,
       'drink_account_orders_deleted', old.id, old.created_by,
       'عكس طلب حساب مشروبات محذوف')
    on conflict do nothing;
  end if;

  return old;
end;
$$;

drop trigger if exists fridge_track_drink_account_orders on public.drink_account_orders;
create trigger fridge_track_drink_account_orders
after insert or delete on public.drink_account_orders
for each row execute function public.track_fridge_drink_account_orders();

revoke all on function public.track_fridge_drink_account_orders() from public;

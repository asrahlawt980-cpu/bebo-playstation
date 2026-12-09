-- BeBo fridge inventory ledger
create extension if not exists pgcrypto;

create table if not exists public.fridge_inventory_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  product_id uuid references public.products(id) on delete set null,
  menu_item_id uuid references public.bebo_menu(id) on delete set null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists fridge_inventory_product_unique
  on public.fridge_inventory_items(product_id) where product_id is not null;
create unique index if not exists fridge_inventory_menu_unique
  on public.fridge_inventory_items(menu_item_id) where menu_item_id is not null;

create table if not exists public.fridge_stock_movements (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.fridge_inventory_items(id) on delete restrict,
  movement_type text not null check (movement_type in ('opening','addition','sale','room_sale','sale_return','room_return')),
  quantity integer not null check (quantity > 0),
  period_month date not null,
  source_table text,
  source_id uuid,
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create unique index if not exists fridge_stock_source_unique
  on public.fridge_stock_movements(source_table,source_id)
  where source_table is not null and source_id is not null;
create unique index if not exists fridge_one_opening_per_item_month
  on public.fridge_stock_movements(item_id,period_month)
  where movement_type = 'opening';
create index if not exists fridge_stock_movements_month_idx
  on public.fridge_stock_movements(period_month,item_id,created_at);

create table if not exists public.fridge_stocktakes (
  id uuid primary key default gen_random_uuid(),
  period_month date not null unique,
  counted_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

create table if not exists public.fridge_stocktake_items (
  id uuid primary key default gen_random_uuid(),
  stocktake_id uuid not null references public.fridge_stocktakes(id) on delete cascade,
  item_id uuid not null references public.fridge_inventory_items(id) on delete restrict,
  expected_quantity integer not null check (expected_quantity >= 0),
  actual_quantity integer not null check (actual_quantity >= 0),
  unique(stocktake_id,item_id)
);

alter table public.fridge_inventory_items enable row level security;
alter table public.fridge_stock_movements enable row level security;
alter table public.fridge_stocktakes enable row level security;
alter table public.fridge_stocktake_items enable row level security;

drop policy if exists "Authenticated read fridge items" on public.fridge_inventory_items;
create policy "Authenticated read fridge items" on public.fridge_inventory_items
for select to authenticated using (true);
drop policy if exists "Managers manage fridge items" on public.fridge_inventory_items;
create policy "Managers manage fridge items" on public.fridge_inventory_items
for all to authenticated
using (exists (select 1 from public.profiles p where p.id=auth.uid() and p.role in ('owner','admin')))
with check (exists (select 1 from public.profiles p where p.id=auth.uid() and p.role in ('owner','admin')));

drop policy if exists "Authenticated read fridge movements" on public.fridge_stock_movements;
create policy "Authenticated read fridge movements" on public.fridge_stock_movements
for select to authenticated using (true);
drop policy if exists "Staff add manual fridge movements" on public.fridge_stock_movements;
create policy "Staff add manual fridge movements" on public.fridge_stock_movements
for insert to authenticated
with check (
  movement_type in ('opening','addition')
  and source_table is null and source_id is null
  and created_by = auth.uid()
);

drop policy if exists "Authenticated read fridge stocktakes" on public.fridge_stocktakes;
create policy "Authenticated read fridge stocktakes" on public.fridge_stocktakes
for select to authenticated using (true);
drop policy if exists "Staff create fridge stocktakes" on public.fridge_stocktakes;
create policy "Staff create fridge stocktakes" on public.fridge_stocktakes
for insert to authenticated with check (created_by = auth.uid());
drop policy if exists "Staff update fridge stocktakes" on public.fridge_stocktakes;
create policy "Staff update fridge stocktakes" on public.fridge_stocktakes
for update to authenticated using (true) with check (created_by = auth.uid());

drop policy if exists "Authenticated read fridge stocktake items" on public.fridge_stocktake_items;
create policy "Authenticated read fridge stocktake items" on public.fridge_stocktake_items
for select to authenticated using (true);
drop policy if exists "Staff manage fridge stocktake items" on public.fridge_stocktake_items;
create policy "Staff manage fridge stocktake items" on public.fridge_stocktake_items
for all to authenticated using (true) with check (true);

grant select, insert, update, delete on public.fridge_inventory_items to authenticated;
grant select, insert on public.fridge_stock_movements to authenticated;
grant select, insert, update on public.fridge_stocktakes to authenticated;
grant select, insert, update on public.fridge_stocktake_items to authenticated;

create or replace function public.track_fridge_sales()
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
    if new.product_id is not null then
      select id into v_item_id
      from public.fridge_inventory_items
      where product_id = new.product_id and is_active = true
      limit 1;
      if v_item_id is not null then
        v_period := date_trunc('month', new.created_at at time zone 'Africa/Cairo')::date;
        insert into public.fridge_stock_movements
          (item_id,movement_type,quantity,period_month,source_table,source_id,created_by)
        values
          (v_item_id,'sale',new.quantity,v_period,'sales',new.id,new.created_by)
        on conflict do nothing;
      end if;
    end if;
    return new;
  else
    select item_id,period_month into v_item_id,v_period
    from public.fridge_stock_movements
    where source_table='sales' and source_id=old.id and movement_type='sale'
    limit 1;
    if v_item_id is not null then
      insert into public.fridge_stock_movements
        (item_id,movement_type,quantity,period_month,source_table,source_id,created_by,notes)
      values
        (v_item_id,'sale_return',old.quantity,v_period,'sales_deleted',old.id,old.created_by,'عكس بيع محذوف')
      on conflict do nothing;
    end if;
    return old;
  end if;
end;
$$;

create or replace function public.track_fridge_room_orders()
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
      select id into v_item_id
      from public.fridge_inventory_items
      where menu_item_id = new.menu_item_id and is_active = true
      limit 1;
      if v_item_id is not null then
        v_period := date_trunc('month', new.created_at at time zone 'Africa/Cairo')::date;
        insert into public.fridge_stock_movements
          (item_id,movement_type,quantity,period_month,source_table,source_id,created_by)
        values
          (v_item_id,'room_sale',new.quantity,v_period,'session_orders',new.id,new.created_by)
        on conflict do nothing;
      end if;
    end if;
    return new;
  else
    select item_id,period_month into v_item_id,v_period
    from public.fridge_stock_movements
    where source_table='session_orders' and source_id=old.id and movement_type='room_sale'
    limit 1;
    if v_item_id is not null then
      insert into public.fridge_stock_movements
        (item_id,movement_type,quantity,period_month,source_table,source_id,created_by,notes)
      values
        (v_item_id,'room_return',old.quantity,v_period,'session_orders_deleted',old.id,old.created_by,'عكس طلب روم محذوف')
      on conflict do nothing;
    end if;
    return old;
  end if;
end;
$$;

drop trigger if exists fridge_track_sales on public.sales;
create trigger fridge_track_sales
after insert or delete on public.sales
for each row execute function public.track_fridge_sales();

drop trigger if exists fridge_track_room_orders on public.session_orders;
create trigger fridge_track_room_orders
after insert or delete on public.session_orders
for each row execute function public.track_fridge_room_orders();

-- Backfill existing sales and room orders when an item is first linked to the fridge.
create or replace function public.backfill_fridge_item_movements()
returns trigger
language plpgsql
security definer
set search_path = public
as $backfill$
begin
  if new.product_id is not null then
    insert into public.fridge_stock_movements
      (item_id,movement_type,quantity,period_month,source_table,source_id,created_by)
    select new.id,'sale',s.quantity,
      date_trunc('month',s.created_at at time zone 'Africa/Cairo')::date,
      'sales',s.id,s.created_by
    from public.sales s
    where s.product_id=new.product_id
    on conflict do nothing;
  end if;
  if new.menu_item_id is not null then
    insert into public.fridge_stock_movements
      (item_id,movement_type,quantity,period_month,source_table,source_id,created_by)
    select new.id,'room_sale',o.quantity,
      date_trunc('month',o.created_at at time zone 'Africa/Cairo')::date,
      'session_orders',o.id,o.created_by
    from public.session_orders o
    where o.menu_item_id=new.menu_item_id
    on conflict do nothing;
  end if;
  return new;
end;
$backfill$;

drop trigger if exists fridge_backfill_item on public.fridge_inventory_items;
create trigger fridge_backfill_item
after insert on public.fridge_inventory_items
for each row execute function public.backfill_fridge_item_movements();

revoke all on function public.track_fridge_sales() from public;
revoke all on function public.track_fridge_room_orders() from public;
revoke all on function public.backfill_fridge_item_movements() from public;

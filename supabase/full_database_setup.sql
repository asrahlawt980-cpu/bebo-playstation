-- BeBo PlayStation: unified database setup / repair
-- Run this complete file once in Supabase SQL Editor.
-- Idempotent setup: creates missing tables, columns, policies and triggers;
-- existing devices, sessions, sales and orders are preserved.


-- =====================================================
-- Included from supabase/devices_setup.sql
-- =====================================================

-- BeBo PlayStation: device inventory
create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  hourly_rate numeric(10,2) not null default 80 check (hourly_rate > 0),
  status text not null default 'available' check (status in ('available','busy','maintenance')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.devices enable row level security;

drop policy if exists "Authenticated users can view devices" on public.devices;
create policy "Authenticated users can view devices"
on public.devices for select to authenticated
using (true);

drop policy if exists "Authenticated users can add devices" on public.devices;
create policy "Authenticated users can add devices"
on public.devices for insert to authenticated
with check (true);

drop policy if exists "Authenticated users can update devices" on public.devices;
create policy "Authenticated users can update devices"
on public.devices for update to authenticated
using (true) with check (true);

insert into public.devices (name, hourly_rate, status)
values
  ('PS1',80,'available'),
  ('PS2',80,'available'),
  ('PS3',80,'available'),
  ('PS4',80,'available'),
  ('PS5',80,'available'),
  ('PS6',80,'available'),
  ('1VIB',80,'available'),
  ('2VIB',80,'available')
on conflict (name) do nothing;

grant select, insert, update on public.devices to authenticated;



-- =====================================================
-- Included from supabase/room_orders_and_menu.sql
-- =====================================================

create extension if not exists pgcrypto;

create table if not exists public.bebo_menu (
  id uuid primary key default gen_random_uuid(),
  category_ar text not null,
  name_ar text not null,
  price numeric(10,2) not null check (price >= 0),
  constraint bebo_menu_category_name_unique unique(category_ar,name_ar),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.bebo_menu (category_ar,name_ar,price) values
('مشروبات ساخنة','قهوة',25),
('مشروبات ساخنة','قهوة فرنساوي',30),
('مشروبات ساخنة','قهوة بالبندق',35),
('مشروبات ساخنة','هوت شوكليت',25),
('مشروبات ساخنة','هوت شوكليت باللبن',35),
('مشروبات ساخنة','نسكافيه',25),
('مشروبات ساخنة','نسكافيه باللبن',30),
('مشروبات ساخنة','شاي',15),
('مشروبات ساخنة','شاي باللبن',20),
('مشروبات ساخنة','شاي أخضر',20),
('مشروبات ساخنة','ينسون',20),
('مشروبات ساخنة','نعناع',20),
('مشروبات ساخنة','كركديه',20),
('مشروبات ساخنة','كابتشينو',30),
('مشروبات ساخنة','زنجبيل',25),
('مشروبات ساخنة','زنجبيل باللبن',35),
('مشروبات ساخنة','خلطة أعشاب',25),
('مشروبات ساخنة','قرفة',25),
('مشروبات ساخنة','قرفة باللبن',30),
('عصائر طازجة','موز',25),
('عصائر طازجة','موز باللبن',35),
('عصائر طازجة','جوافة',25),
('عصائر طازجة','جوافة باللبن',35),
('عصائر طازجة','برتقال',25),
('عصائر طازجة','ليمون بالنعناع',25),
('عصائر طازجة','مانجو',30),
('عصائر طازجة','فراولة باللبن',30),
('ميلك شيك','ميلك شيك فانيليا',50),
('ميلك شيك','ميلك شيك شوكولاتة',50),
('ميلك شيك','ميلك شيك فراولة',50),
('ميلك شيك','ميلك شيك مانجو',50),
('ميلك شيك','ميلك شيك أوريو',50),
('مشروبات غازية','بيبسي / كوكاكولا',25),
('مشروبات غازية','في كولا',25),
('مشروبات غازية','ميرندا تفاح / برتقال',25),
('مشروبات غازية','ستينج',25),
('مشروبات غازية','فيروز',25),
('مشروبات غازية','فيوري',30),
('مشروبات غازية','باريل',30),
('مشروبات غازية','ريد بول',70),
('سناكس','سناكس كرانشي',15),
('شيشة','سلوم',15),
('شيشة','كاس',15),
('شيشة','شيشة فواكه',60),
('شيشة','شيشة فواكه بريميوم',75)
on conflict (category_ar,name_ar) do update set price=excluded.price;

create table if not exists public.device_sessions (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices(id) on delete restrict,
  device_name text not null,
  hourly_rate numeric(10,2) not null,
  session_mode text not null check (session_mode in ('open','timed')),
  started_at timestamptz not null default now(),
  planned_end_at timestamptz,
  ended_at timestamptz,
  play_charge numeric(10,2) not null default 0,
  drinks_charge numeric(10,2) not null default 0,
  total_charge numeric(10,2) not null default 0,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create unique index if not exists one_open_session_per_device
on public.device_sessions(device_id) where ended_at is null;

create table if not exists public.session_orders (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.device_sessions(id) on delete cascade,
  menu_item_id uuid references public.bebo_menu(id) on delete set null,
  item_name_ar text not null,
  unit_price numeric(10,2) not null,
  quantity integer not null default 1 check (quantity > 0),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.bebo_menu enable row level security;
alter table public.device_sessions enable row level security;
alter table public.session_orders enable row level security;

drop policy if exists "Authenticated read menu" on public.bebo_menu;
create policy "Authenticated read menu" on public.bebo_menu
for select to authenticated using (true);

drop policy if exists "Admins manage menu" on public.bebo_menu;
create policy "Admins manage menu" on public.bebo_menu
for all to authenticated
using (exists (select 1 from public.profiles p where p.id=auth.uid() and p.role in ('owner','admin')))
with check (exists (select 1 from public.profiles p where p.id=auth.uid() and p.role in ('owner','admin')));

drop policy if exists "Staff read sessions" on public.device_sessions;
create policy "Staff read sessions" on public.device_sessions
for select to authenticated using (true);

drop policy if exists "Staff create sessions" on public.device_sessions;
create policy "Staff create sessions" on public.device_sessions
for insert to authenticated with check (created_by=auth.uid());

drop policy if exists "Staff close sessions" on public.device_sessions;
create policy "Staff close sessions" on public.device_sessions
for update to authenticated using (ended_at is null) with check (true);

drop policy if exists "Staff read session orders" on public.session_orders;
create policy "Staff read session orders" on public.session_orders
for select to authenticated using (true);

drop policy if exists "Staff add session orders" on public.session_orders;
create policy "Staff add session orders" on public.session_orders
for insert to authenticated with check (created_by=auth.uid());

drop policy if exists "Staff remove session orders" on public.session_orders;
create policy "Staff remove session orders" on public.session_orders
for delete to authenticated using (true);

grant select, insert, update, delete on public.bebo_menu to authenticated;
grant select, insert, update on public.device_sessions to authenticated;
grant select, insert, delete on public.session_orders to authenticated;

drop policy if exists "Staff delete open sessions" on public.device_sessions;
create policy "Staff delete open sessions" on public.device_sessions
for delete to authenticated using (ended_at is null);
grant delete on public.device_sessions to authenticated;

alter table public.device_sessions
  add column if not exists drinks_charge numeric(10,2) not null default 0,
  add column if not exists total_charge numeric(10,2) not null default 0;

-- حذف الصنف نهائيًا من المنيو الحالي مع الاحتفاظ بأي طلبات قديمة محفوظة بالفواتير
 delete from public.bebo_menu where name_ar = 'رضعة شادية';



-- =====================================================
-- Included from supabase/device_sessions_upgrade.sql
-- =====================================================

alter table public.devices
  add column if not exists session_started_at timestamptz,
  add column if not exists session_mode text,
  add column if not exists session_end_at timestamptz;

alter table public.devices
  drop constraint if exists devices_session_mode_check;

alter table public.devices
  add constraint devices_session_mode_check
  check (session_mode is null or session_mode in ('open','timed'));

grant select, update on public.devices to authenticated;



-- =====================================================
-- Included from supabase/fridge_inventory_setup.sql
-- =====================================================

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


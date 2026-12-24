-- Tighten and de-duplicate RLS policies without changing intended staff/manager/owner capabilities.
-- Use init-plan-friendly auth.uid() calls so Postgres evaluates the user id once per statement.

alter policy "Staff create sessions" on public.device_sessions
  with check (created_by = (select auth.uid()));

alter policy "Staff open drink accounts" on public.drink_accounts
  with check (created_by = (select auth.uid()) and closed_at is null);

alter policy "Staff add manual fridge movements" on public.fridge_stock_movements
  with check (
    movement_type = any (array['opening'::text, 'addition'::text])
    and source_table is null
    and source_id is null
    and created_by = (select auth.uid())
  );

alter policy "Staff add session orders" on public.session_orders
  with check (created_by = (select auth.uid()));

-- The active-staff policy already provides the intended expense access.
-- Remove older broad policies that also admitted inactive authenticated profiles.
drop policy if exists "Authenticated users can add expenses" on public.expenses;
drop policy if exists "Authenticated users can view expenses" on public.expenses;

-- Keep read access separate from manager write access.
drop policy if exists "Admins manage menu" on public.bebo_menu;
create policy "Managers insert menu"
  on public.bebo_menu for insert to authenticated
  with check (public.is_manager());
create policy "Managers update menu"
  on public.bebo_menu for update to authenticated
  using (public.is_manager()) with check (public.is_manager());
create policy "Managers delete menu"
  on public.bebo_menu for delete to authenticated
  using (public.is_manager());

drop policy if exists "Managers manage fridge items" on public.fridge_inventory_items;
create policy "Managers insert fridge items"
  on public.fridge_inventory_items for insert to authenticated
  with check (public.is_manager());
create policy "Managers update fridge items"
  on public.fridge_inventory_items for update to authenticated
  using (public.is_manager()) with check (public.is_manager());
create policy "Managers delete fridge items"
  on public.fridge_inventory_items for delete to authenticated
  using (public.is_manager());

drop policy if exists "Managers manage products" on public.products;
create policy "Managers insert products"
  on public.products for insert to authenticated
  with check (public.is_manager());
create policy "Managers update products"
  on public.products for update to authenticated
  using (public.is_manager()) with check (public.is_manager());
create policy "Managers delete products"
  on public.products for delete to authenticated
  using (public.is_manager());

-- Owner-only profile management remains owner-only; active managers can read profiles through the existing read policy.
drop policy if exists "Owner manages profiles" on public.profiles;
create policy "Owner insert profiles"
  on public.profiles for insert to authenticated
  with check (public.current_user_role() = 'owner');
create policy "Owner update profiles"
  on public.profiles for update to authenticated
  using (public.current_user_role() = 'owner')
  with check (public.current_user_role() = 'owner');
create policy "Owner delete profiles"
  on public.profiles for delete to authenticated
  using (public.current_user_role() = 'owner');
drop policy if exists "Staff can read own profile" on public.profiles;

-- Physical stocktake writes remain exclusive to the owner. Read permission is separate.
drop policy if exists "Owner manage fridge stocktake items" on public.fridge_stocktake_items;
create policy "Owner insert fridge stocktake items"
  on public.fridge_stocktake_items for insert to authenticated
  with check (public.current_user_role() = 'owner');
create policy "Owner update fridge stocktake items"
  on public.fridge_stocktake_items for update to authenticated
  using (public.current_user_role() = 'owner')
  with check (public.current_user_role() = 'owner');
create policy "Owner delete fridge stocktake items"
  on public.fridge_stocktake_items for delete to authenticated
  using (public.current_user_role() = 'owner');
drop policy if exists "Authenticated view fridge stocktake items" on public.fridge_stocktake_items;

-- This duplicate read policy has the same predicate as the retained policy.
drop policy if exists "Authenticated view fridge stocktakes" on public.fridge_stocktakes;

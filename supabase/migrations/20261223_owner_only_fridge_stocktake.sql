-- BeBo PlayStation: physical fridge stocktake is owner-managed.
drop policy if exists "Staff create fridge stocktakes" on public.fridge_stocktakes;
drop policy if exists "Staff update fridge stocktakes" on public.fridge_stocktakes;
drop policy if exists "Owner create fridge stocktakes" on public.fridge_stocktakes;
drop policy if exists "Owner update fridge stocktakes" on public.fridge_stocktakes;
drop policy if exists "Authenticated view fridge stocktakes" on public.fridge_stocktakes;

create policy "Authenticated view fridge stocktakes"
on public.fridge_stocktakes
for select to authenticated
using (true);

create policy "Owner create fridge stocktakes"
on public.fridge_stocktakes
for insert to authenticated
with check (public.current_user_role() = 'owner');

create policy "Owner update fridge stocktakes"
on public.fridge_stocktakes
for update to authenticated
using (public.current_user_role() = 'owner')
with check (public.current_user_role() = 'owner');

drop policy if exists "Staff manage fridge stocktake items" on public.fridge_stocktake_items;
drop policy if exists "Owner manage fridge stocktake items" on public.fridge_stocktake_items;
drop policy if exists "Authenticated view fridge stocktake items" on public.fridge_stocktake_items;

create policy "Authenticated view fridge stocktake items"
on public.fridge_stocktake_items
for select to authenticated
using (true);

create policy "Owner manage fridge stocktake items"
on public.fridge_stocktake_items
for all to authenticated
using (public.current_user_role() = 'owner')
with check (public.current_user_role() = 'owner');

grant select on public.fridge_stocktakes, public.fridge_stocktake_items to authenticated;
grant insert, update on public.fridge_stocktakes, public.fridge_stocktake_items to authenticated;

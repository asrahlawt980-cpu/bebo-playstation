-- BeBo PlayStation: only the owner can delete room orders.
-- Apply this migration in Supabase SQL Editor.
drop policy if exists "Staff remove session orders" on public.session_orders;
drop policy if exists "Owner remove session orders" on public.session_orders;

create policy "Owner remove session orders"
on public.session_orders
for delete
to authenticated
using (public.current_user_role() = 'owner');

grant delete on public.session_orders to authenticated;

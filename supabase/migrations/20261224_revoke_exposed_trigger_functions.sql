-- Public SECURITY DEFINER helpers used only by triggers must not be exposed as RPCs.
-- Trigger execution continues to work without granting callers direct EXECUTE.

revoke all on function public.backfill_fridge_item_movements()
  from public, anon, authenticated;
revoke all on function public.check_open_work_day()
  from public, anon, authenticated;
revoke all on function public.log_bebo_activity()
  from public, anon, authenticated;
revoke all on function public.track_fridge_drink_account_orders()
  from public, anon, authenticated;
revoke all on function public.track_fridge_room_orders()
  from public, anon, authenticated;
revoke all on function public.track_fridge_sale_quantity_updates()
  from public, anon, authenticated;
revoke all on function public.track_fridge_sales()
  from public, anon, authenticated;

-- These role helpers are intentionally used by authenticated RLS policies.
-- Keep them available only to signed-in API users, never to anon/PUBLIC.
revoke all on function public.current_user_role()
  from public, anon;
grant execute on function public.current_user_role()
  to authenticated;

revoke all on function public.is_manager()
  from public, anon;
grant execute on function public.is_manager()
  to authenticated;

revoke all on function public.is_staff()
  from public, anon;
grant execute on function public.is_staff()
  to authenticated;

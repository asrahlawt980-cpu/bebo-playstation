-- Restrict employee updates on device sessions to fields used by room controls and invoicing.
-- Row-level policy still limits updates to sessions that are currently open.
drop policy if exists "Staff close sessions" on public.device_sessions;
create policy "Staff update open sessions"
on public.device_sessions
for update
to authenticated
using (ended_at is null)
with check (true);

-- Remove broad table-level UPDATE grants, then grant only the columns the app updates.
revoke update on public.device_sessions from anon, authenticated, public;

grant update (
  session_mode,
  planned_end_at,
  ended_at,
  play_charge,
  drinks_charge,
  total_charge,
  discount_amount,
  discount_reason,
  paused_at,
  paused_duration_seconds,
  planned_duration_minutes
) on public.device_sessions to authenticated;

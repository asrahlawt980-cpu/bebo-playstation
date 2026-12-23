-- Limit authenticated device updates to the fields used by the application.
-- Employees are allowed to manage hourly rate and availability, and room controls
-- need to update the active-session fields. Device identity and timestamps stay protected.
revoke update on public.devices from anon, authenticated, public;

grant update (
  hourly_rate,
  status,
  session_started_at,
  session_mode,
  session_end_at
) on public.devices to authenticated;

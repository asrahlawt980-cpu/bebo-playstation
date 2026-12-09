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

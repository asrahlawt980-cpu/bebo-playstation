-- Persist pause state and selected total duration for active room sessions.
alter table public.device_sessions
  add column if not exists paused_at timestamptz,
  add column if not exists paused_duration_seconds integer not null default 0,
  add column if not exists planned_duration_minutes integer;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.device_sessions'::regclass
      and conname = 'device_sessions_paused_duration_nonnegative'
  ) then
    alter table public.device_sessions
      add constraint device_sessions_paused_duration_nonnegative
      check (paused_duration_seconds >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.device_sessions'::regclass
      and conname = 'device_sessions_planned_duration_range'
  ) then
    alter table public.device_sessions
      add constraint device_sessions_planned_duration_range
      check (planned_duration_minutes is null or planned_duration_minutes between 1 and 1440);
  end if;
end $$;

-- Backfill the original duration for currently active timed sessions.
update public.device_sessions
set planned_duration_minutes = greatest(
  1,
  least(1440, ceil(extract(epoch from (planned_end_at - started_at)) / 60)::integer)
)
where ended_at is null
  and session_mode = 'timed'
  and planned_end_at is not null
  and planned_duration_minutes is null;

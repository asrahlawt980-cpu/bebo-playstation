-- Keep the legacy web start-session RPC, but require an active application profile.
-- This protects older web clients while the desktop client uses the offline-aware RPC.
create or replace function public.start_device_session(
  p_device_id uuid,
  p_mode text,
  p_minutes integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device public.devices%rowtype;
  v_session public.device_sessions%rowtype;
  v_started timestamptz := clock_timestamp();
  v_ends timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if not exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and is_active = true
  ) then
    raise exception 'Account is inactive or unavailable';
  end if;

  if p_mode not in ('open', 'timed') then
    raise exception 'Invalid session mode';
  end if;

  if p_mode = 'timed' and
     (p_minutes is null or p_minutes < 1 or p_minutes > 1440) then
    raise exception 'Invalid duration';
  end if;

  if p_mode = 'timed' then
    v_ends := v_started + make_interval(mins => p_minutes);
  end if;

  select * into v_device
  from public.devices
  where id = p_device_id
  for update;

  if not found then
    raise exception 'Device not found';
  end if;

  if v_device.status <> 'available' then
    raise exception 'الجهاز غير متاح';
  end if;

  update public.devices
  set status = 'busy',
      session_started_at = v_started,
      session_mode = p_mode,
      session_end_at = v_ends
  where id = p_device_id
  returning * into v_device;

  insert into public.device_sessions (
    device_id, device_name, hourly_rate, session_mode,
    started_at, planned_end_at, planned_duration_minutes,
    paused_at, paused_duration_seconds, created_by
  )
  values (
    v_device.id, v_device.name, v_device.hourly_rate, p_mode,
    v_started, v_ends,
    case when p_mode = 'timed' then p_minutes else null end,
    null, 0, auth.uid()
  )
  returning * into v_session;

  return jsonb_build_object(
    'session', to_jsonb(v_session),
    'device', to_jsonb(v_device)
  );
end;
$$;

revoke all on function public.start_device_session(uuid, text, integer)
from public, anon;
grant execute on function public.start_device_session(uuid, text, integer)
to authenticated;

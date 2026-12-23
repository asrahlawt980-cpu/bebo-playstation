-- Idempotent, timestamp-preserving start for room sessions created while the
-- cashier desktop is offline. The ordinary online start_device_session RPC is
-- unchanged; this function is used only when replaying a local queued action.
--
-- A receipt and both business writes commit in one PostgreSQL transaction.
-- Retrying the same operation_id returns the original response without opening
-- a second session.

create table if not exists public.desktop_sync_receipts (
  operation_id uuid primary key,
  actor_user_id uuid not null references auth.users(id) on delete cascade,
  action_type text not null,
  response jsonb,
  created_at timestamptz not null default clock_timestamp()
);

alter table public.desktop_sync_receipts enable row level security;
revoke all on public.desktop_sync_receipts from anon, authenticated, public;

create or replace function public.start_device_session_offline(
  p_operation_id uuid,
  p_device_id uuid,
  p_session_id uuid,
  p_mode text,
  p_minutes integer default null,
  p_started_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_existing_actor uuid;
  v_response jsonb;
  v_device public.devices%rowtype;
  v_session public.device_sessions%rowtype;
  v_started timestamptz := p_started_at;
  v_ends timestamptz;
begin
  if v_actor is null then
    raise exception 'Authentication required';
  end if;

  if not exists (
    select 1 from public.profiles
    where id = v_actor and is_active = true
  ) then
    raise exception 'Account is inactive or unavailable';
  end if;

  if p_operation_id is null or p_device_id is null or p_session_id is null then
    raise exception 'Offline operation identifiers are required';
  end if;

  -- Reserve the idempotency key. A concurrent retry waits on the unique key,
  -- then reads the response written by the first successful transaction.
  insert into public.desktop_sync_receipts(operation_id, actor_user_id, action_type)
  values (p_operation_id, v_actor, 'start_device_session')
  on conflict (operation_id) do nothing;

  select actor_user_id, response
    into v_existing_actor, v_response
    from public.desktop_sync_receipts
   where operation_id = p_operation_id
   for update;

  if v_existing_actor is distinct from v_actor then
    raise exception 'Offline operation belongs to another account';
  end if;

  if v_response is not null then
    return v_response;
  end if;

  if p_mode not in ('open', 'timed') then
    raise exception 'Invalid session mode';
  end if;

  if p_mode = 'timed' and (p_minutes is null or p_minutes < 1 or p_minutes > 1440) then
    raise exception 'Duration must be between 1 and 1440 minutes';
  end if;

  if v_started is null then
    raise exception 'Original local session start time is required';
  end if;

  if v_started > clock_timestamp() + interval '1 minute' then
    raise exception 'Local session start time cannot be in the future';
  end if;

  if p_mode = 'timed' then
    v_ends := v_started + make_interval(mins => p_minutes);
  else
    v_ends := null;
  end if;

  select *
    into v_device
    from public.devices
   where id = p_device_id
   for update;

  if not found then
    raise exception 'Device not found';
  end if;

  if v_device.status <> 'available' then
    raise exception 'الجهاز غير متاح';
  end if;

  if exists (select 1 from public.device_sessions where id = p_session_id) then
    raise exception 'Session identifier already exists';
  end if;

  update public.devices
     set status = 'busy',
         session_started_at = v_started,
         session_mode = p_mode,
         session_end_at = v_ends
   where id = p_device_id
   returning * into v_device;

  insert into public.device_sessions (
    id, device_id, device_name, hourly_rate, session_mode,
    started_at, planned_end_at, planned_duration_minutes,
    paused_at, paused_duration_seconds, created_by
  ) values (
    p_session_id, v_device.id, v_device.name, v_device.hourly_rate, p_mode,
    v_started, v_ends, case when p_mode = 'timed' then p_minutes else null end,
    null, 0, v_actor
  )
  returning * into v_session;

  v_response := jsonb_build_object(
    'session', to_jsonb(v_session),
    'device', to_jsonb(v_device)
  );

  update public.desktop_sync_receipts
     set response = v_response
   where operation_id = p_operation_id;

  return v_response;
end;
$$;

revoke all on function public.start_device_session_offline(uuid, uuid, uuid, text, integer, timestamptz)
  from public, anon;
grant execute on function public.start_device_session_offline(uuid, uuid, uuid, text, integer, timestamptz)
  to authenticated;

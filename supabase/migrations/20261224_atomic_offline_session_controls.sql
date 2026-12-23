-- Apply room pause/resume/duration changes atomically to both the session
-- and its device, with an idempotency receipt for offline desktop replay.

create or replace function private.update_device_session_offline(
  p_operation_id uuid,
  p_session_id uuid,
  p_device_id uuid,
  p_session_patch jsonb,
  p_device_patch jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_receipt private.desktop_sync_receipts%rowtype;
  v_device public.devices%rowtype;
  v_session public.device_sessions%rowtype;
  v_response jsonb;
  v_bad integer;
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
  if p_operation_id is null or p_session_id is null or p_device_id is null
     or jsonb_typeof(p_session_patch) <> 'object'
     or jsonb_typeof(p_device_patch) <> 'object' then
    raise exception 'Invalid offline session update';
  end if;

  select count(*) into v_bad
  from jsonb_object_keys(p_session_patch) as k(key)
  where k.key not in ('paused_at','paused_duration_seconds','session_mode','planned_duration_minutes','planned_end_at');
  if v_bad > 0 then
    raise exception 'Offline session update contains unsupported fields';
  end if;

  select count(*) into v_bad
  from jsonb_object_keys(p_device_patch) as k(key)
  where k.key not in ('session_mode','session_end_at');
  if v_bad > 0 then
    raise exception 'Offline device update contains unsupported fields';
  end if;

  if p_session_patch = '{}'::jsonb or p_device_patch = '{}'::jsonb then
    raise exception 'Both session and device updates are required';
  end if;

  if p_session_patch ? 'session_mode'
     and p_session_patch->>'session_mode' not in ('open','timed') then
    raise exception 'Invalid session mode';
  end if;
  if p_session_patch ? 'paused_duration_seconds'
     and (p_session_patch->>'paused_duration_seconds')::integer < 0 then
    raise exception 'Paused duration cannot be negative';
  end if;
  if p_session_patch ? 'planned_duration_minutes'
     and p_session_patch->>'planned_duration_minutes' is not null
     and (p_session_patch->>'planned_duration_minutes')::integer not between 1 and 1440 then
    raise exception 'Planned duration must be between 1 and 1440 minutes';
  end if;
  if p_session_patch ? 'session_mode'
     and p_device_patch ? 'session_mode'
     and p_session_patch->>'session_mode' is distinct from p_device_patch->>'session_mode' then
    raise exception 'Session and device modes must match';
  end if;

  insert into private.desktop_sync_receipts(operation_id, actor_user_id, action_type)
  values (p_operation_id, v_actor, 'update_device_session')
  on conflict (operation_id) do nothing;

  select * into v_receipt
  from private.desktop_sync_receipts
  where operation_id = p_operation_id
  for update;

  if not found or v_receipt.actor_user_id <> v_actor
     or v_receipt.action_type <> 'update_device_session' then
    raise exception 'Offline operation identifier is invalid or belongs to another action';
  end if;
  if v_receipt.completed_at is not null then
    return v_receipt.response;
  end if;

  select * into v_device
  from public.devices where id = p_device_id for update;
  if not found then raise exception 'Device not found'; end if;

  select * into v_session
  from public.device_sessions
  where id = p_session_id and device_id = p_device_id
  for update;
  if not found then raise exception 'Session not found for this device'; end if;
  if v_session.ended_at is not null then raise exception 'Closed sessions cannot be changed'; end if;
  if v_device.status <> 'busy'
     or v_device.session_started_at is distinct from v_session.started_at then
    raise exception 'Device is no longer running this session';
  end if;

  update public.device_sessions
  set paused_at = case when p_session_patch ? 'paused_at'
        then nullif(p_session_patch->>'paused_at','')::timestamptz else paused_at end,
      paused_duration_seconds = case when p_session_patch ? 'paused_duration_seconds'
        then (p_session_patch->>'paused_duration_seconds')::integer else paused_duration_seconds end,
      session_mode = case when p_session_patch ? 'session_mode'
        then p_session_patch->>'session_mode' else session_mode end,
      planned_duration_minutes = case when p_session_patch ? 'planned_duration_minutes'
        then nullif(p_session_patch->>'planned_duration_minutes','')::integer else planned_duration_minutes end,
      planned_end_at = case when p_session_patch ? 'planned_end_at'
        then nullif(p_session_patch->>'planned_end_at','')::timestamptz else planned_end_at end
  where id = p_session_id
  returning * into v_session;

  update public.devices
  set session_mode = case when p_device_patch ? 'session_mode'
        then p_device_patch->>'session_mode' else session_mode end,
      session_end_at = case when p_device_patch ? 'session_end_at'
        then nullif(p_device_patch->>'session_end_at','')::timestamptz else session_end_at end
  where id = p_device_id
  returning * into v_device;

  v_response := jsonb_build_object('session',to_jsonb(v_session),'device',to_jsonb(v_device));
  update private.desktop_sync_receipts
  set response = v_response, completed_at = clock_timestamp()
  where operation_id = p_operation_id;
  return v_response;
end;
$$;

revoke all on function private.update_device_session_offline(uuid,uuid,uuid,jsonb,jsonb)
from public, anon, authenticated;
grant execute on function private.update_device_session_offline(uuid,uuid,uuid,jsonb,jsonb)
to authenticated;

create or replace function public.update_device_session_offline(
  p_operation_id uuid,
  p_session_id uuid,
  p_device_id uuid,
  p_session_patch jsonb,
  p_device_patch jsonb
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.update_device_session_offline(
    p_operation_id,p_session_id,p_device_id,p_session_patch,p_device_patch
  );
$$;

revoke all on function public.update_device_session_offline(uuid,uuid,uuid,jsonb,jsonb)
from public, anon;
grant execute on function public.update_device_session_offline(uuid,uuid,uuid,jsonb,jsonb)
to authenticated;

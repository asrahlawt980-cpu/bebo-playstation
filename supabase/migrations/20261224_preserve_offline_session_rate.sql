-- Preserve the exact device rate observed by the cashier when an offline
-- session began, even if an administrator changed the remote device price
-- before the desktop reconnects.

create or replace function private.start_device_session_offline(
  p_operation_id uuid,
  p_device_id uuid,
  p_session_id uuid,
  p_mode text,
  p_minutes integer,
  p_started_at timestamptz,
  p_hourly_rate numeric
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
  v_started timestamptz := p_started_at;
  v_ends timestamptz;
  v_response jsonb;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  if not exists (
    select 1 from public.profiles where id = v_actor and is_active = true
  ) then raise exception 'Account is inactive or unavailable'; end if;
  if p_operation_id is null or p_device_id is null or p_session_id is null then
    raise exception 'Offline operation identifiers are required';
  end if;
  if p_mode not in ('open','timed') then raise exception 'Invalid session mode'; end if;
  if p_mode = 'timed' and (p_minutes is null or p_minutes < 1 or p_minutes > 1440) then
    raise exception 'Duration must be between 1 and 1440 minutes';
  end if;
  if p_hourly_rate is null or p_hourly_rate <= 0 then
    raise exception 'The original hourly rate is required';
  end if;
  if v_started is null
     or v_started > clock_timestamp() + interval '1 minute'
     or v_started < clock_timestamp() - interval '7 days' then
    raise exception 'Original local session start time is missing or outside the allowed sync window';
  end if;
  if p_mode = 'timed' then v_ends := v_started + make_interval(mins => p_minutes); end if;

  insert into private.desktop_sync_receipts(operation_id,actor_user_id,action_type)
  values (p_operation_id,v_actor,'start_device_session')
  on conflict (operation_id) do nothing;

  select * into v_receipt from private.desktop_sync_receipts
  where operation_id=p_operation_id for update;
  if not found or v_receipt.actor_user_id <> v_actor
     or v_receipt.action_type <> 'start_device_session' then
    raise exception 'Offline operation identifier is invalid or belongs to another action';
  end if;
  if v_receipt.completed_at is not null then return v_receipt.response; end if;

  select * into v_device from public.devices where id=p_device_id for update;
  if not found then raise exception 'Device not found'; end if;
  if v_device.status <> 'available' then raise exception 'الجهاز غير متاح'; end if;
  if exists(select 1 from public.device_sessions where device_id=p_device_id and ended_at is null) then
    raise exception 'An open session already exists for this device';
  end if;
  if exists(select 1 from public.device_sessions where id=p_session_id) then
    raise exception 'Session identifier already exists';
  end if;

  update public.devices
  set status='busy',session_started_at=v_started,session_mode=p_mode,session_end_at=v_ends
  where id=p_device_id returning * into v_device;

  insert into public.device_sessions (
    id,device_id,device_name,hourly_rate,session_mode,
    started_at,planned_end_at,planned_duration_minutes,
    paused_at,paused_duration_seconds,created_by
  ) values (
    p_session_id,v_device.id,v_device.name,p_hourly_rate,p_mode,
    v_started,v_ends,case when p_mode='timed' then p_minutes else null end,
    null,0,v_actor
  ) returning * into v_session;

  v_response:=jsonb_build_object('session',to_jsonb(v_session),'device',to_jsonb(v_device));
  update private.desktop_sync_receipts
  set response=v_response,completed_at=clock_timestamp()
  where operation_id=p_operation_id;
  return v_response;
end;
$$;

revoke all on function private.start_device_session_offline(uuid,uuid,uuid,text,integer,timestamptz,numeric)
from public,anon,authenticated;
grant execute on function private.start_device_session_offline(uuid,uuid,uuid,text,integer,timestamptz,numeric)
to authenticated;

create or replace function public.start_device_session_offline(
  p_operation_id uuid,
  p_device_id uuid,
  p_session_id uuid,
  p_mode text,
  p_minutes integer,
  p_started_at timestamptz,
  p_hourly_rate numeric
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.start_device_session_offline(
    p_operation_id,p_device_id,p_session_id,p_mode,p_minutes,p_started_at,p_hourly_rate
  );
$$;

revoke all on function public.start_device_session_offline(uuid,uuid,uuid,text,integer,timestamptz,numeric)
from public,anon;
grant execute on function public.start_device_session_offline(uuid,uuid,uuid,text,integer,timestamptz,numeric)
to authenticated;

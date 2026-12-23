-- Atomic, idempotent offline room-session close.
create or replace function private.close_device_session_offline(
  p_operation_id uuid,
  p_session_id uuid,
  p_device_id uuid,
  p_ended_at timestamptz,
  p_play_charge numeric,
  p_drinks_charge numeric,
  p_discount_amount numeric default 0,
  p_discount_reason text default null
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
  v_total numeric;
  v_net numeric;
  v_response jsonb;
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
  if p_operation_id is null or p_session_id is null or p_device_id is null or p_ended_at is null then
    raise exception 'Offline close identifiers and end time are required';
  end if;
  if p_play_charge is null or p_drinks_charge is null
     or p_play_charge < 0 or p_drinks_charge < 0
     or coalesce(p_discount_amount,0) < 0 then
    raise exception 'Invalid invoice amounts';
  end if;
  v_total := round(p_play_charge + p_drinks_charge, 2);
  if coalesce(p_discount_amount,0) > v_total then
    raise exception 'Discount exceeds invoice total';
  end if;
  v_net := round(v_total - coalesce(p_discount_amount,0), 2);

  insert into private.desktop_sync_receipts(operation_id, actor_user_id, action_type)
  values (p_operation_id, v_actor, 'close_device_session')
  on conflict (operation_id) do nothing;

  select * into v_receipt
  from private.desktop_sync_receipts
  where operation_id = p_operation_id
  for update;

  if not found or v_receipt.actor_user_id <> v_actor
     or v_receipt.action_type <> 'close_device_session' then
    raise exception 'Offline operation identifier is invalid or belongs to another action';
  end if;
  if v_receipt.completed_at is not null then
    return v_receipt.response;
  end if;

  select * into v_device from public.devices
  where id = p_device_id for update;
  if not found then
    raise exception 'Device not found';
  end if;

  select * into v_session from public.device_sessions
  where id = p_session_id and device_id = p_device_id for update;
  if not found then
    raise exception 'Session not found for this device';
  end if;

  if v_session.ended_at is not null then
    raise exception 'Session was already closed by another operation';
  end if;
  if p_ended_at < v_session.started_at or p_ended_at > clock_timestamp() + interval '1 minute' then
    raise exception 'Invalid offline session end time';
  end if;
  if v_device.status <> 'busy' or v_device.session_started_at is distinct from v_session.started_at then
    raise exception 'Device is no longer running this session';
  end if;

  update public.device_sessions
  set ended_at = p_ended_at,
      play_charge = p_play_charge,
      drinks_charge = p_drinks_charge,
      total_charge = v_net,
      discount_amount = coalesce(p_discount_amount,0),
      discount_reason = nullif(trim(p_discount_reason),'')
  where id = p_session_id
  returning * into v_session;

  update public.devices
  set status = 'available',
      session_started_at = null,
      session_mode = null,
      session_end_at = null
  where id = p_device_id
  returning * into v_device;

  v_response := jsonb_build_object(
    'session', to_jsonb(v_session),
    'device', to_jsonb(v_device)
  );
  update private.desktop_sync_receipts
  set response = v_response, completed_at = clock_timestamp()
  where operation_id = p_operation_id;

  return v_response;
end;
$$;

revoke all on function private.close_device_session_offline(uuid,uuid,uuid,timestamptz,numeric,numeric,numeric,text)
from public, anon, authenticated;
grant execute on function private.close_device_session_offline(uuid,uuid,uuid,timestamptz,numeric,numeric,numeric,text)
to authenticated;

create or replace function public.close_device_session_offline(
  p_operation_id uuid,
  p_session_id uuid,
  p_device_id uuid,
  p_ended_at timestamptz,
  p_play_charge numeric,
  p_drinks_charge numeric,
  p_discount_amount numeric default 0,
  p_discount_reason text default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.close_device_session_offline(
    p_operation_id, p_session_id, p_device_id, p_ended_at,
    p_play_charge, p_drinks_charge, p_discount_amount, p_discount_reason
  );
$$;

revoke all on function public.close_device_session_offline(uuid,uuid,uuid,timestamptz,numeric,numeric,numeric,text)
from public, anon;
grant execute on function public.close_device_session_offline(uuid,uuid,uuid,timestamptz,numeric,numeric,numeric,text)
to authenticated;

-- Offline desktop sync support.
-- Business rows remain protected by their existing RLS policies and grants.
-- Idempotency metadata is isolated in the non-exposed private schema.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table if not exists private.desktop_sync_receipts (
  operation_id uuid primary key,
  actor_user_id uuid not null references auth.users(id) on delete cascade,
  action_type text not null,
  response jsonb,
  completed_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);

alter table private.desktop_sync_receipts enable row level security;
revoke all on table private.desktop_sync_receipts from public, anon, authenticated;
grant select, insert, update on table private.desktop_sync_receipts to authenticated;

drop policy if exists "Desktop sync actors read own receipts" on private.desktop_sync_receipts;
create policy "Desktop sync actors read own receipts"
on private.desktop_sync_receipts for select to authenticated
using (actor_user_id = (select auth.uid()));

drop policy if exists "Desktop sync actors create own receipts" on private.desktop_sync_receipts;
create policy "Desktop sync actors create own receipts"
on private.desktop_sync_receipts for insert to authenticated
with check (actor_user_id = (select auth.uid()));

drop policy if exists "Desktop sync actors complete own receipts" on private.desktop_sync_receipts;
create policy "Desktop sync actors complete own receipts"
on private.desktop_sync_receipts for update to authenticated
using (actor_user_id = (select auth.uid()))
with check (actor_user_id = (select auth.uid()));

-- Idempotent start is performed in one database transaction. The private
-- SECURITY DEFINER implementation is not exposed through the Data API;
-- the public wrapper below is SECURITY INVOKER and only delegates to it.
create or replace function private.start_device_session_offline(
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

  if p_mode not in ('open', 'timed') then
    raise exception 'Invalid session mode';
  end if;

  if p_mode = 'timed' and (p_minutes is null or p_minutes < 1 or p_minutes > 1440) then
    raise exception 'Duration must be between 1 and 1440 minutes';
  end if;

  if v_started is null
     or v_started > clock_timestamp() + interval '1 minute'
     or v_started < clock_timestamp() - interval '7 days' then
    raise exception 'Original local session start time is missing or outside the allowed sync window';
  end if;

  if p_mode = 'timed' then
    v_ends := v_started + make_interval(mins => p_minutes);
  end if;

  insert into private.desktop_sync_receipts(operation_id, actor_user_id, action_type)
  values (p_operation_id, v_actor, 'start_device_session')
  on conflict (operation_id) do nothing;

  select * into v_receipt
  from private.desktop_sync_receipts
  where operation_id = p_operation_id
  for update;

  if not found or v_receipt.actor_user_id <> v_actor
     or v_receipt.action_type <> 'start_device_session' then
    raise exception 'Offline operation identifier is invalid or belongs to another action';
  end if;

  if v_receipt.completed_at is not null then
    return v_receipt.response;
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

  if exists (
    select 1 from public.device_sessions
    where device_id = p_device_id and ended_at is null
  ) then
    raise exception 'An open session already exists for this device';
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

  update private.desktop_sync_receipts
  set response = v_response, completed_at = clock_timestamp()
  where operation_id = p_operation_id;

  return v_response;
end;
$$;

revoke all on function private.start_device_session_offline(uuid, uuid, uuid, text, integer, timestamptz)
from public, anon, authenticated;
grant execute on function private.start_device_session_offline(uuid, uuid, uuid, text, integer, timestamptz)
to authenticated;

create or replace function public.start_device_session_offline(
  p_operation_id uuid,
  p_device_id uuid,
  p_session_id uuid,
  p_mode text,
  p_minutes integer default null,
  p_started_at timestamptz default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.start_device_session_offline(
    p_operation_id, p_device_id, p_session_id, p_mode, p_minutes, p_started_at
  );
$$;

revoke all on function public.start_device_session_offline(uuid, uuid, uuid, text, integer, timestamptz)
from public, anon;
grant execute on function public.start_device_session_offline(uuid, uuid, uuid, text, integer, timestamptz)
to authenticated;

-- Replay a single row-level write through the caller's ordinary database
-- grants and RLS policies. The operation receipt and business write commit
-- atomically, making client retries safe after a lost response.
create or replace function public.apply_desktop_change(
  p_operation_id uuid,
  p_table text,
  p_operation text,
  p_payload jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_action text;
  v_receipt private.desktop_sync_receipts%rowtype;
  v_id uuid;
  v_columns text;
  v_select_columns text;
  v_assignments text;
  v_bad_keys integer;
  v_result jsonb;
  v_rows integer;
  v_allowed_tables text[] := array[
    'devices','device_sessions','session_orders','sales','expenses',
    'products','bebo_menu','fridge_inventory_items','fridge_stocktakes',
    'fridge_stocktake_items','fridge_stock_movements','drink_accounts',
    'drink_account_orders'
  ];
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

  if p_operation_id is null
     or p_table is null
     or not (p_table = any(v_allowed_tables))
     or p_operation is null
     or p_operation not in ('insert','update','delete')
     or (p_table = 'device_sessions' and p_operation in ('insert','delete'))
     or p_payload is null
     or jsonb_typeof(p_payload) <> 'object'
     or nullif(p_payload->>'id','') is null then
    raise exception 'Invalid desktop sync operation';
  end if;

  v_id := (p_payload->>'id')::uuid;
  v_action := 'row:' || p_table || ':' || p_operation;

  insert into private.desktop_sync_receipts(operation_id, actor_user_id, action_type)
  values (p_operation_id, v_actor, v_action)
  on conflict (operation_id) do nothing;

  select * into v_receipt
  from private.desktop_sync_receipts
  where operation_id = p_operation_id
  for update;

  if not found or v_receipt.actor_user_id <> v_actor
     or v_receipt.action_type <> v_action then
    raise exception 'Desktop sync operation identifier is invalid or belongs to another action';
  end if;

  if v_receipt.completed_at is not null then
    return coalesce(v_receipt.response, jsonb_build_object('applied', true, 'duplicate', true));
  end if;

  if p_operation = 'insert' then
    select count(*) into v_bad_keys
    from jsonb_object_keys(p_payload) as k(key)
    where not exists (
      select 1
      from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name = p_table
        and c.column_name = k.key
        and c.is_generated = 'NEVER'
        and c.is_identity <> 'ALWAYS'
        and has_column_privilege(current_user, format('public.%I', p_table), c.column_name, 'INSERT')
    );
    if v_bad_keys > 0 then
      raise exception 'Insert payload contains unknown, generated, or unauthorized columns';
    end if;

    select
      string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position),
      string_agg(format('src.%I', c.column_name), ', ' order by c.ordinal_position)
    into v_columns, v_select_columns
    from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = p_table
      and c.column_name in (select jsonb_object_keys(p_payload))
      and c.is_generated = 'NEVER'
      and c.is_identity <> 'ALWAYS';

    if v_columns is null or position('id' in v_columns) = 0 then
      raise exception 'Insert payload must include an explicit id';
    end if;

    execute format(
      'insert into public.%I as target (%s) select %s from jsonb_populate_record(null::public.%I, $1) as src on conflict (id) do nothing returning to_jsonb(target)',
      p_table, v_columns, v_select_columns, p_table
    )
    into v_result
    using p_payload;

    if v_result is null then
      execute format('select to_jsonb(t) from public.%I as t where t.id = $1', p_table)
      into v_result
      using v_id;
      if v_result is null then
        raise exception 'Insert was not visible after conflict; sync was not acknowledged';
      end if;
    end if;

  elsif p_operation = 'update' then
    select count(*) into v_bad_keys
    from jsonb_object_keys(p_payload) as k(key)
    where k.key <> 'id'
      and not exists (
        select 1
        from information_schema.columns c
        where c.table_schema = 'public'
          and c.table_name = p_table
          and c.column_name = k.key
          and c.is_generated = 'NEVER'
          and has_column_privilege(current_user, format('public.%I', p_table), c.column_name, 'UPDATE')
      );
    if v_bad_keys > 0 then
      raise exception 'Update payload contains unknown, generated, or unauthorized columns';
    end if;

    select string_agg(format('%I = src.%I', c.column_name, c.column_name), ', ' order by c.ordinal_position)
    into v_assignments
    from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = p_table
      and c.column_name in (select jsonb_object_keys(p_payload))
      and c.column_name <> 'id'
      and c.is_generated = 'NEVER';

    if v_assignments is null then
      raise exception 'Update payload contains no mutable columns';
    end if;

    execute format(
      'update public.%I as target set %s from jsonb_populate_record(null::public.%I, $1) as src where target.id = src.id returning to_jsonb(target)',
      p_table, v_assignments, p_table
    )
    into v_result
    using p_payload;

    if v_result is null then
      raise exception 'Update target was not found or was not allowed by RLS';
    end if;

  else
    execute format('delete from public.%I as target where target.id = $1 returning to_jsonb(target)', p_table)
    into v_result
    using v_id;
    -- Deleting an already-absent row is an idempotent success.
    v_result := coalesce(v_result, jsonb_build_object('deleted', false, 'id', v_id));
  end if;

  update private.desktop_sync_receipts
  set response = v_result, completed_at = clock_timestamp()
  where operation_id = p_operation_id;

  return jsonb_build_object('applied', true, 'result', v_result);
end;
$$;

revoke all on function public.apply_desktop_change(uuid, text, text, jsonb)
from public, anon;
grant execute on function public.apply_desktop_change(uuid, text, text, jsonb)
to authenticated;

-- Receipt rows are keyed by the caller UUID so that every queue item can be
-- retried safely but cannot be replayed by a different account.

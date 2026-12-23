-- Require device-session writes to use their dedicated atomic RPCs.
-- This prevents generic offline updates from closing a session without releasing its device.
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
     or p_table = 'device_sessions'
     or p_payload is null
     or jsonb_typeof(p_payload) <> 'object'
     or nullif(p_payload->>'id','') is null then
    raise exception 'Invalid desktop sync operation';
  end if;

  v_id := (p_payload->>'id')::uuid;

  -- All delete actions in the desktop client are owner-only. Without this
  -- explicit check, DELETE under RLS can affect zero visible rows and look
  -- like a successful idempotent delete to a non-owner.
  if p_operation = 'delete'
     and public.current_user_role() is distinct from 'owner' then
    raise exception 'Only the owner can delete business records';
  end if;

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

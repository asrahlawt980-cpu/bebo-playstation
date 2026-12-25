-- Follow-up rules for cashier shifts:
-- * Do not include Mohamed El-Hallaq's separate account in shift totals or pending balances.
-- * Keep that separate account usable even when no cashier shift is open.
-- * Logout flow in the clients closes an open shift only after all rooms are closed and cash is counted.

create index if not exists cashier_shifts_opened_by_idx
  on public.cashier_shifts (opened_by);
create index if not exists cashier_shifts_closed_by_idx
  on public.cashier_shifts (closed_by);

create or replace function private.close_cashier_shift(
  p_shift_id uuid,
  p_counted_cash numeric,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_username text;
  v_shift public.cashier_shifts%rowtype;
  v_closed_at timestamptz := clock_timestamp();
  v_active_rooms integer := 0;
  v_room_revenue numeric(14,2) := 0;
  v_sales_revenue numeric(14,2) := 0;
  v_sales_cash numeric(14,2) := 0;
  v_sales_card numeric(14,2) := 0;
  v_sales_instapay numeric(14,2) := 0;
  v_drink_revenue numeric(14,2) := 0;
  v_expenses_total numeric(14,2) := 0;
  v_expenses_cash numeric(14,2) := 0;
  v_total_revenue numeric(14,2) := 0;
  v_net_revenue numeric(14,2) := 0;
  v_expected_cash numeric(14,2) := 0;
  v_cash_difference numeric(14,2) := 0;
  v_pending_accounts numeric(14,2) := 0;
begin
  if v_user_id is null or not (select public.is_staff()) then
    raise exception 'غير مسموح بقفل الوردية بهذا الحساب.' using errcode = '42501';
  end if;
  if p_counted_cash is null or p_counted_cash < 0 then
    raise exception 'اكتب المبلغ الفعلي الموجود في الخزنة.';
  end if;

  select * into v_shift from public.cashier_shifts
  where id = p_shift_id and status = 'open' for update;
  if not found then raise exception 'الوردية دي مش مفتوحة أو تم قفلها بالفعل.'; end if;

  select count(*)::integer into v_active_rooms
  from public.device_sessions where ended_at is null;
  if v_active_rooms > 0 then
    raise exception 'لازم تقفل كل جلسات الرومات المفتوحة قبل قفل الوردية.';
  end if;

  select p.username into v_username
  from public.profiles p where p.id = v_user_id and p.is_active = true;
  if coalesce(v_username, '') = '' then
    raise exception 'تعذر تحديد اسم المستخدم الذي يقفل الوردية.';
  end if;

  select coalesce(sum(ds.total_charge), 0)::numeric(14,2)
  into v_room_revenue
  from public.device_sessions ds
  where ds.ended_at >= v_shift.opened_at and ds.ended_at <= v_closed_at;

  select
    coalesce(sum(coalesce(s.total_amount, s.unit_price * s.quantity, 0)), 0)::numeric(14,2),
    coalesce(sum(coalesce(s.total_amount, s.unit_price * s.quantity, 0)) filter (where s.payment_method = 'cash'), 0)::numeric(14,2),
    coalesce(sum(coalesce(s.total_amount, s.unit_price * s.quantity, 0)) filter (where s.payment_method = 'card'), 0)::numeric(14,2),
    coalesce(sum(coalesce(s.total_amount, s.unit_price * s.quantity, 0)) filter (where s.payment_method = 'instapay'), 0)::numeric(14,2)
  into v_sales_revenue, v_sales_cash, v_sales_card, v_sales_instapay
  from public.sales s
  where s.created_at >= v_shift.opened_at and s.created_at <= v_closed_at;

  select coalesce(sum(o.unit_price * o.quantity), 0)::numeric(14,2)
  into v_drink_revenue
  from public.drink_accounts a
  join public.drink_account_orders o on o.account_id = a.id
  where a.account_type <> 'mohamed'
    and a.closed_at >= v_shift.opened_at
    and a.closed_at <= v_closed_at;

  select
    coalesce(sum(e.amount), 0)::numeric(14,2),
    coalesce(sum(e.amount) filter (where e.payment_method = 'cash'), 0)::numeric(14,2)
  into v_expenses_total, v_expenses_cash
  from public.expenses e
  where e.created_at >= v_shift.opened_at and e.created_at <= v_closed_at;

  select coalesce(sum(o.unit_price * o.quantity), 0)::numeric(14,2)
  into v_pending_accounts
  from public.drink_accounts a
  join public.drink_account_orders o on o.account_id = a.id
  where a.account_type <> 'mohamed' and a.closed_at is null;

  v_total_revenue := v_room_revenue + v_sales_revenue + v_drink_revenue;
  v_net_revenue := v_total_revenue - v_expenses_total;
  v_expected_cash := v_shift.opening_cash + v_room_revenue + v_sales_cash + v_drink_revenue - v_expenses_cash;
  v_cash_difference := round(p_counted_cash, 2) - v_expected_cash;

  update public.cashier_shifts set
    status = 'closed', closed_at = v_closed_at, closed_by = v_user_id, closed_by_username = v_username,
    counted_cash = round(p_counted_cash, 2), room_revenue = v_room_revenue,
    sales_revenue = v_sales_revenue, sales_cash_revenue = v_sales_cash,
    sales_card_revenue = v_sales_card, sales_instapay_revenue = v_sales_instapay,
    drink_account_revenue = v_drink_revenue, expenses_total = v_expenses_total,
    expenses_cash = v_expenses_cash, total_revenue = v_total_revenue, net_revenue = v_net_revenue,
    expected_cash = v_expected_cash, cash_difference = v_cash_difference,
    pending_drink_accounts_total = v_pending_accounts,
    notes = nullif(btrim(coalesce(p_notes, '')), '')
  where id = p_shift_id returning * into v_shift;

  return jsonb_build_object('shift', to_jsonb(v_shift), 'report', jsonb_build_object(
    'room_revenue', v_room_revenue, 'sales_revenue', v_sales_revenue,
    'sales_cash_revenue', v_sales_cash, 'sales_card_revenue', v_sales_card,
    'sales_instapay_revenue', v_sales_instapay, 'drink_account_revenue', v_drink_revenue,
    'expenses_total', v_expenses_total, 'expenses_cash', v_expenses_cash,
    'total_revenue', v_total_revenue, 'net_revenue', v_net_revenue,
    'expected_cash', v_expected_cash, 'counted_cash', round(p_counted_cash, 2),
    'cash_difference', v_cash_difference, 'pending_drink_accounts_total', v_pending_accounts
  ));
end;
$$;

create or replace function private.require_open_cashier_shift()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account_type text;
begin
  if tg_table_name = 'drink_account_orders' then
    select a.account_type into v_account_type
    from public.drink_accounts a where a.id = new.account_id;
    if v_account_type = 'mohamed' then return new; end if;
  elsif tg_table_name = 'drink_accounts' and old.account_type = 'mohamed' then
    return new;
  end if;

  if auth.uid() is null or not (select public.is_staff()) then
    raise exception 'سجل الدخول بحساب موظف فعال أولاً.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.cashier_shifts s where s.status = 'open') then
    raise exception 'افتح الوردية من الصفحة الرئيسية قبل تسجيل أي عملية.';
  end if;
  return new;
end;
$$;

create or replace function private.prevent_closed_cashier_shift_edits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_at timestamptz;
  v_account_type text;
begin
  if tg_table_name = 'drink_account_orders' then
    select da.account_type, da.closed_at into v_account_type, v_event_at
    from public.drink_accounts da
    where da.id = (to_jsonb(old)->>'account_id')::uuid;
    if v_account_type = 'mohamed' then
      if tg_op = 'DELETE' then return old; else return new; end if;
    end if;
  elsif tg_table_name = 'session_orders' then
    select ds.ended_at into v_event_at
    from public.device_sessions ds where ds.id = (to_jsonb(old)->>'session_id')::uuid;
  elsif tg_table_name = 'device_sessions' then
    v_event_at := coalesce((to_jsonb(old)->>'ended_at')::timestamptz,
                           (to_jsonb(old)->>'created_at')::timestamptz);
  else
    v_event_at := (to_jsonb(old)->>'created_at')::timestamptz;
  end if;

  if v_event_at is not null and exists (
    select 1 from public.cashier_shifts s
    where s.status = 'closed' and v_event_at >= s.opened_at and v_event_at <= s.closed_at
  ) then
    raise exception 'العملية تابعة لوردية مقفولة ولا يمكن تعديلها أو حذفها.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

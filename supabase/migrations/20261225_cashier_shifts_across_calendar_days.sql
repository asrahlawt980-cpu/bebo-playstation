-- Single cashier shift that follows real opening/closing timestamps, not calendar dates.
create table if not exists public.cashier_shifts (
  id uuid primary key default gen_random_uuid(),
  opened_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  opened_by uuid not null references public.profiles(id),
  opened_by_username text not null,
  closed_by uuid references public.profiles(id),
  closed_by_username text,
  opening_cash numeric(14,2) not null default 0 check (opening_cash >= 0),
  counted_cash numeric(14,2),
  room_revenue numeric(14,2) not null default 0,
  sales_revenue numeric(14,2) not null default 0,
  sales_cash_revenue numeric(14,2) not null default 0,
  sales_card_revenue numeric(14,2) not null default 0,
  sales_instapay_revenue numeric(14,2) not null default 0,
  drink_account_revenue numeric(14,2) not null default 0,
  expenses_total numeric(14,2) not null default 0,
  expenses_cash numeric(14,2) not null default 0,
  total_revenue numeric(14,2) not null default 0,
  net_revenue numeric(14,2) not null default 0,
  expected_cash numeric(14,2) not null default 0,
  cash_difference numeric(14,2),
  pending_drink_accounts_total numeric(14,2) not null default 0,
  notes text,
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default clock_timestamp(),
  constraint cashier_shifts_closed_fields_check check (
    (status='open' and closed_at is null and closed_by is null and counted_cash is null)
    or (status='closed' and closed_at is not null and closed_by is not null and counted_cash is not null)
  )
);

create unique index if not exists cashier_shifts_only_one_open_idx
  on public.cashier_shifts ((status)) where status='open';
create index if not exists cashier_shifts_closed_at_idx
  on public.cashier_shifts (closed_at desc) where status='closed';

alter table public.cashier_shifts enable row level security;
revoke all on table public.cashier_shifts from anon, authenticated;
grant select on table public.cashier_shifts to authenticated;
drop policy if exists "Staff read cashier shifts" on public.cashier_shifts;
create policy "Staff read cashier shifts" on public.cashier_shifts
  for select to authenticated using ((select public.is_staff()));

create schema if not exists private;

create or replace function private.open_cashier_shift(p_opening_cash numeric)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  v_user_id uuid := auth.uid();
  v_username text;
  v_shift public.cashier_shifts%rowtype;
begin
  if v_user_id is null or not (select public.is_staff()) then
    raise exception 'غير مسموح بفتح الوردية بهذا الحساب.' using errcode='42501';
  end if;
  if p_opening_cash is null or p_opening_cash < 0 then raise exception 'رصيد بداية الوردية لازم يكون صفر أو أكبر.'; end if;
  select p.username into v_username from public.profiles p where p.id=v_user_id and p.is_active=true;
  if coalesce(v_username,'')='' then raise exception 'تعذر تحديد اسم المستخدم الذي فتح الوردية.'; end if;
  insert into public.cashier_shifts(opened_by,opened_by_username,opening_cash,status)
  values(v_user_id,v_username,round(p_opening_cash,2),'open') returning * into v_shift;
  return jsonb_build_object('shift',to_jsonb(v_shift));
exception when unique_violation then
  raise exception 'فيه وردية مفتوحة بالفعل. لازم تتقفل قبل فتح وردية جديدة.';
end;
$$;

create or replace function private.close_cashier_shift(p_shift_id uuid,p_counted_cash numeric,p_notes text default null)
returns jsonb language plpgsql security definer set search_path=''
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
    raise exception 'غير مسموح بقفل الوردية بهذا الحساب.' using errcode='42501';
  end if;
  if p_counted_cash is null or p_counted_cash < 0 then raise exception 'اكتب المبلغ الفعلي الموجود في الخزنة.'; end if;
  select * into v_shift from public.cashier_shifts where id=p_shift_id and status='open' for update;
  if not found then raise exception 'الوردية دي مش مفتوحة أو تم قفلها بالفعل.'; end if;
  select count(*)::integer into v_active_rooms from public.device_sessions where ended_at is null;
  if v_active_rooms > 0 then raise exception 'لازم تقفل كل جلسات الرومات المفتوحة قبل قفل الوردية.'; end if;
  select p.username into v_username from public.profiles p where p.id=v_user_id and p.is_active=true;
  if coalesce(v_username,'')='' then raise exception 'تعذر تحديد اسم المستخدم الذي يقفل الوردية.'; end if;

  select coalesce(sum(ds.total_charge),0)::numeric(14,2) into v_room_revenue
  from public.device_sessions ds where ds.ended_at>=v_shift.opened_at and ds.ended_at<=v_closed_at;

  select
    coalesce(sum(coalesce(s.total_amount,s.unit_price*s.quantity,0)),0)::numeric(14,2),
    coalesce(sum(coalesce(s.total_amount,s.unit_price*s.quantity,0)) filter(where s.payment_method='cash'),0)::numeric(14,2),
    coalesce(sum(coalesce(s.total_amount,s.unit_price*s.quantity,0)) filter(where s.payment_method='card'),0)::numeric(14,2),
    coalesce(sum(coalesce(s.total_amount,s.unit_price*s.quantity,0)) filter(where s.payment_method='instapay'),0)::numeric(14,2)
  into v_sales_revenue,v_sales_cash,v_sales_card,v_sales_instapay
  from public.sales s where s.created_at>=v_shift.opened_at and s.created_at<=v_closed_at;

  select coalesce(sum(o.unit_price*o.quantity),0)::numeric(14,2) into v_drink_revenue
  from public.drink_accounts a join public.drink_account_orders o on o.account_id=a.id
  where a.closed_at>=v_shift.opened_at and a.closed_at<=v_closed_at;

  select coalesce(sum(e.amount),0)::numeric(14,2),
         coalesce(sum(e.amount) filter(where e.payment_method='cash'),0)::numeric(14,2)
  into v_expenses_total,v_expenses_cash
  from public.expenses e where e.created_at>=v_shift.opened_at and e.created_at<=v_closed_at;

  select coalesce(sum(o.unit_price*o.quantity),0)::numeric(14,2) into v_pending_accounts
  from public.drink_accounts a join public.drink_account_orders o on o.account_id=a.id
  where a.closed_at is null;

  v_total_revenue:=v_room_revenue+v_sales_revenue+v_drink_revenue;
  v_net_revenue:=v_total_revenue-v_expenses_total;
  -- Room and standalone drink-account receipts follow the existing BeBo cash-box convention.
  v_expected_cash:=v_shift.opening_cash+v_room_revenue+v_sales_cash+v_drink_revenue-v_expenses_cash;
  v_cash_difference:=round(p_counted_cash,2)-v_expected_cash;

  update public.cashier_shifts set
    status='closed',closed_at=v_closed_at,closed_by=v_user_id,closed_by_username=v_username,
    counted_cash=round(p_counted_cash,2),room_revenue=v_room_revenue,
    sales_revenue=v_sales_revenue,sales_cash_revenue=v_sales_cash,
    sales_card_revenue=v_sales_card,sales_instapay_revenue=v_sales_instapay,
    drink_account_revenue=v_drink_revenue,expenses_total=v_expenses_total,
    expenses_cash=v_expenses_cash,total_revenue=v_total_revenue,net_revenue=v_net_revenue,
    expected_cash=v_expected_cash,cash_difference=v_cash_difference,
    pending_drink_accounts_total=v_pending_accounts,notes=nullif(btrim(coalesce(p_notes,'')),'')
  where id=p_shift_id returning * into v_shift;

  return jsonb_build_object('shift',to_jsonb(v_shift),'report',jsonb_build_object(
    'room_revenue',v_room_revenue,'sales_revenue',v_sales_revenue,
    'sales_cash_revenue',v_sales_cash,'sales_card_revenue',v_sales_card,
    'sales_instapay_revenue',v_sales_instapay,'drink_account_revenue',v_drink_revenue,
    'expenses_total',v_expenses_total,'expenses_cash',v_expenses_cash,
    'total_revenue',v_total_revenue,'net_revenue',v_net_revenue,
    'expected_cash',v_expected_cash,'counted_cash',round(p_counted_cash,2),
    'cash_difference',v_cash_difference,'pending_drink_accounts_total',v_pending_accounts
  ));
end;
$$;

create or replace function public.open_cashier_shift(p_opening_cash numeric default 0)
returns jsonb language sql security invoker set search_path=''
as $$ select private.open_cashier_shift(p_opening_cash); $$;
create or replace function public.close_cashier_shift(p_shift_id uuid,p_counted_cash numeric,p_notes text default null)
returns jsonb language sql security invoker set search_path=''
as $$ select private.close_cashier_shift(p_shift_id,p_counted_cash,p_notes); $$;

revoke all on function private.open_cashier_shift(numeric) from public,anon;
revoke all on function private.close_cashier_shift(uuid,numeric,text) from public,anon;
grant usage on schema private to authenticated;
grant execute on function private.open_cashier_shift(numeric) to authenticated;
grant execute on function private.close_cashier_shift(uuid,numeric,text) to authenticated;
revoke all on function public.open_cashier_shift(numeric) from public,anon;
revoke all on function public.close_cashier_shift(uuid,numeric,text) from public,anon;
grant execute on function public.open_cashier_shift(numeric) to authenticated;
grant execute on function public.close_cashier_shift(uuid,numeric,text) to authenticated;

create or replace function private.require_open_cashier_shift()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if auth.uid() is null or not (select public.is_staff()) then
    raise exception 'سجل الدخول بحساب موظف فعال أولاً.' using errcode='42501';
  end if;
  if not exists(select 1 from public.cashier_shifts s where s.status='open') then
    raise exception 'افتح الوردية من الصفحة الرئيسية قبل تسجيل أي عملية.';
  end if;
  return new;
end;
$$;

create or replace function private.prevent_closed_cashier_shift_edits()
returns trigger language plpgsql security definer set search_path=''
as $$
declare v_event_at timestamptz;
begin
  if tg_table_name='session_orders' then
    select ds.ended_at into v_event_at from public.device_sessions ds where ds.id=(to_jsonb(old)->>'session_id')::uuid;
  elsif tg_table_name='drink_account_orders' then
    select da.closed_at into v_event_at from public.drink_accounts da where da.id=(to_jsonb(old)->>'account_id')::uuid;
  elsif tg_table_name='device_sessions' then
    v_event_at:=coalesce((to_jsonb(old)->>'ended_at')::timestamptz,(to_jsonb(old)->>'created_at')::timestamptz);
  else
    v_event_at:=(to_jsonb(old)->>'created_at')::timestamptz;
  end if;
  if v_event_at is not null and exists(
    select 1 from public.cashier_shifts s
    where s.status='closed' and v_event_at>=s.opened_at and v_event_at<=s.closed_at
  ) then raise exception 'العملية تابعة لوردية مقفولة ولا يمكن تعديلها أو حذفها.'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function private.require_open_cashier_shift() from public,anon;
revoke all on function private.prevent_closed_cashier_shift_edits() from public,anon;

drop trigger if exists protect_sales_day on public.sales;
drop trigger if exists protect_expenses_day on public.expenses;

drop trigger if exists require_cashier_shift_sales on public.sales;
create trigger require_cashier_shift_sales before insert on public.sales
for each row execute function private.require_open_cashier_shift();
drop trigger if exists protect_closed_cashier_shift_sales on public.sales;
create trigger protect_closed_cashier_shift_sales before update or delete on public.sales
for each row execute function private.prevent_closed_cashier_shift_edits();

drop trigger if exists require_cashier_shift_expenses on public.expenses;
create trigger require_cashier_shift_expenses before insert on public.expenses
for each row execute function private.require_open_cashier_shift();
drop trigger if exists protect_closed_cashier_shift_expenses on public.expenses;
create trigger protect_closed_cashier_shift_expenses before update or delete on public.expenses
for each row execute function private.prevent_closed_cashier_shift_edits();

drop trigger if exists require_cashier_shift_device_sessions on public.device_sessions;
create trigger require_cashier_shift_device_sessions before insert on public.device_sessions
for each row execute function private.require_open_cashier_shift();
drop trigger if exists protect_closed_cashier_shift_device_sessions on public.device_sessions;
create trigger protect_closed_cashier_shift_device_sessions before update or delete on public.device_sessions
for each row execute function private.prevent_closed_cashier_shift_edits();

drop trigger if exists require_cashier_shift_session_orders on public.session_orders;
create trigger require_cashier_shift_session_orders before insert on public.session_orders
for each row execute function private.require_open_cashier_shift();
drop trigger if exists protect_closed_cashier_shift_session_orders on public.session_orders;
create trigger protect_closed_cashier_shift_session_orders before update or delete on public.session_orders
for each row execute function private.prevent_closed_cashier_shift_edits();

drop trigger if exists require_cashier_shift_drink_account_orders on public.drink_account_orders;
create trigger require_cashier_shift_drink_account_orders before insert on public.drink_account_orders
for each row execute function private.require_open_cashier_shift();
drop trigger if exists protect_closed_cashier_shift_drink_account_orders on public.drink_account_orders;
create trigger protect_closed_cashier_shift_drink_account_orders before update or delete on public.drink_account_orders
for each row execute function private.prevent_closed_cashier_shift_edits();

drop trigger if exists require_cashier_shift_drink_account_close on public.drink_accounts;
create trigger require_cashier_shift_drink_account_close
before update of closed_at on public.drink_accounts
for each row when(old.closed_at is null and new.closed_at is not null)
execute function private.require_open_cashier_shift();

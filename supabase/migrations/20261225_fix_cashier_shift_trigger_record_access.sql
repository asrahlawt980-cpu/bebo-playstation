-- Avoid evaluating OLD.account_type for unrelated trigger tables (sales/expenses).
-- Keep Mohamed's separate account outside cashier-shift requirements.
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
    from public.drink_accounts a
    where a.id = new.account_id;
    if v_account_type = 'mohamed' then
      return new;
    end if;
  elsif tg_table_name = 'drink_accounts' then
    -- This trigger is UPDATE OF closed_at, so OLD is a drink_accounts row here.
    if old.account_type = 'mohamed' then
      return new;
    end if;
  end if;

  if auth.uid() is null or not (select public.is_staff()) then
    raise exception 'سجل الدخول بحساب موظف فعال أولاً.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.cashier_shifts s where s.status = 'open'
  ) then
    raise exception 'افتح الوردية من الصفحة الرئيسية قبل تسجيل أي عملية.';
  end if;
  return new;
end;
$$;
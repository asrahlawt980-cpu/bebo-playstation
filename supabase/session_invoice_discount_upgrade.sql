-- BeBo PlayStation: discounts on closed room invoices
alter table public.device_sessions
  add column if not exists discount_amount numeric(10,2) not null default 0
    check (discount_amount >= 0),
  add column if not exists discount_reason text;

-- Keep invoice totals non-negative and ensure the discount does not exceed the gross amount.
alter table public.device_sessions
  drop constraint if exists device_sessions_discount_limit_check;

alter table public.device_sessions
  add constraint device_sessions_discount_limit_check
  check (discount_amount <= play_charge + drinks_charge);

grant select, update on public.device_sessions to authenticated;

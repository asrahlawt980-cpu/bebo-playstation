-- Independent drink accounts: Mohamed El-Hallaq and external orders
create table if not exists public.drink_accounts (
  id uuid primary key default gen_random_uuid(),
  account_type text not null check (account_type in ('mohamed','external')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  created_by uuid references auth.users(id)
);
create unique index if not exists drink_accounts_one_open_per_type
on public.drink_accounts(account_type) where closed_at is null;

create table if not exists public.drink_account_orders (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.drink_accounts(id) on delete cascade,
  item_name text not null,
  quantity integer not null default 1 check (quantity > 0),
  unit_price numeric(10,2) not null check (unit_price >= 0),
  note text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);
alter table public.drink_accounts enable row level security;
alter table public.drink_account_orders enable row level security;
grant select, insert on public.drink_accounts to authenticated;
grant update (closed_at) on public.drink_accounts to authenticated;
grant select, insert, delete on public.drink_account_orders to authenticated;
drop policy if exists "Authenticated read drink accounts" on public.drink_accounts;
create policy "Authenticated read drink accounts" on public.drink_accounts for select to authenticated using (true);
drop policy if exists "Staff open drink accounts" on public.drink_accounts;
create policy "Staff open drink accounts" on public.drink_accounts for insert to authenticated with check (created_by = auth.uid() and closed_at is null);
drop policy if exists "Staff close drink accounts" on public.drink_accounts;
create policy "Staff close drink accounts" on public.drink_accounts for update to authenticated using (closed_at is null) with check (closed_at is not null);
drop policy if exists "Authenticated read drink orders" on public.drink_account_orders;
create policy "Authenticated read drink orders" on public.drink_account_orders for select to authenticated using (true);
drop policy if exists "Staff add drink orders" on public.drink_account_orders;
create policy "Staff add drink orders" on public.drink_account_orders for insert to authenticated with check (exists (select 1 from public.drink_accounts a where a.id=account_id and a.closed_at is null));
drop policy if exists "Owner delete drink orders" on public.drink_account_orders;
create policy "Owner delete drink orders" on public.drink_account_orders for delete to authenticated using (public.current_user_role() = 'owner');

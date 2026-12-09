-- BeBo PlayStation: Expenses module
-- Run this script once in Supabase SQL Editor.

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category text not null default 'أخرى',
  amount numeric(12,2) not null check (amount > 0),
  payment_method text not null default 'cash'
    check (payment_method in ('cash','card','instapay')),
  notes text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create index if not exists expenses_created_at_idx
  on public.expenses (created_at desc);

alter table public.expenses enable row level security;

drop policy if exists "Authenticated users can view expenses" on public.expenses;
create policy "Authenticated users can view expenses"
  on public.expenses for select
  to authenticated
  using (true);

drop policy if exists "Authenticated users can add expenses" on public.expenses;
create policy "Authenticated users can add expenses"
  on public.expenses for insert
  to authenticated
  with check (created_by = auth.uid());

grant select, insert on public.expenses to authenticated;

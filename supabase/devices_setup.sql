-- BeBo PlayStation: device inventory
create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  hourly_rate numeric(10,2) not null default 80 check (hourly_rate > 0),
  status text not null default 'available' check (status in ('available','busy','maintenance')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.devices enable row level security;

drop policy if exists "Authenticated users can view devices" on public.devices;
create policy "Authenticated users can view devices"
on public.devices for select to authenticated
using (true);

drop policy if exists "Authenticated users can add devices" on public.devices;
create policy "Authenticated users can add devices"
on public.devices for insert to authenticated
with check (true);

drop policy if exists "Authenticated users can update devices" on public.devices;
create policy "Authenticated users can update devices"
on public.devices for update to authenticated
using (true) with check (true);

insert into public.devices (name, hourly_rate, status)
values
  ('PS1',80,'available'),
  ('PS2',80,'available'),
  ('PS3',80,'available'),
  ('PS4',80,'available'),
  ('PS5',80,'available'),
  ('1VIB',80,'available'),
  ('2VIB',80,'available')
on conflict (name) do nothing;

grant select, insert, update on public.devices to authenticated;

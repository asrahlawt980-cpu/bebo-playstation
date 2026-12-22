-- BeBo PlayStation: add PS6 without changing existing devices or sessions.
insert into public.devices (name, hourly_rate, status)
values ('PS6', 80, 'available')
on conflict (name) do nothing;

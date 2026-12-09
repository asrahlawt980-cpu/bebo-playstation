create extension if not exists pgcrypto;

create table if not exists public.bebo_menu (
  id uuid primary key default gen_random_uuid(),
  category_ar text not null,
  name_ar text not null,
  price numeric(10,2) not null check (price >= 0),
  constraint bebo_menu_category_name_unique unique(category_ar,name_ar),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.bebo_menu (category_ar,name_ar,price) values
('مشروبات ساخنة','قهوة',25),
('مشروبات ساخنة','قهوة فرنساوي',30),
('مشروبات ساخنة','قهوة بالبندق',35),
('مشروبات ساخنة','هوت شوكليت',25),
('مشروبات ساخنة','هوت شوكليت باللبن',35),
('مشروبات ساخنة','نسكافيه',25),
('مشروبات ساخنة','نسكافيه باللبن',30),
('مشروبات ساخنة','شاي',15),
('مشروبات ساخنة','شاي باللبن',20),
('مشروبات ساخنة','شاي أخضر',20),
('مشروبات ساخنة','ينسون',20),
('مشروبات ساخنة','نعناع',20),
('مشروبات ساخنة','كركديه',20),
('مشروبات ساخنة','كابتشينو',30),
('مشروبات ساخنة','زنجبيل',25),
('مشروبات ساخنة','زنجبيل باللبن',35),
('مشروبات ساخنة','خلطة أعشاب',25),
('مشروبات ساخنة','قرفة',25),
('مشروبات ساخنة','قرفة باللبن',30),
('عصائر طازجة','موز',25),
('عصائر طازجة','موز باللبن',35),
('عصائر طازجة','جوافة',25),
('عصائر طازجة','جوافة باللبن',35),
('عصائر طازجة','برتقال',25),
('عصائر طازجة','ليمون بالنعناع',25),
('عصائر طازجة','مانجو',30),
('عصائر طازجة','فراولة باللبن',30),
('ميلك شيك','ميلك شيك فانيليا',50),
('ميلك شيك','ميلك شيك شوكولاتة',50),
('ميلك شيك','ميلك شيك فراولة',50),
('ميلك شيك','ميلك شيك مانجو',50),
('ميلك شيك','ميلك شيك أوريو',50),
('مشروبات غازية','بيبسي / كوكاكولا',25),
('مشروبات غازية','في كولا',25),
('مشروبات غازية','ميرندا تفاح / برتقال',25),
('مشروبات غازية','ستينج',25),
('مشروبات غازية','فيروز',25),
('مشروبات غازية','فيوري',30),
('مشروبات غازية','باريل',30),
('مشروبات غازية','ريد بول',70),
('سناكس','سناكس كرانشي',15),
('شيشة','سلوم',15),
('شيشة','كاس',15),
('شيشة','شيشة فواكه',60),
('شيشة','شيشة فواكه بريميوم',75)
on conflict (category_ar,name_ar) do update set price=excluded.price;

create table if not exists public.device_sessions (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices(id) on delete restrict,
  device_name text not null,
  hourly_rate numeric(10,2) not null,
  session_mode text not null check (session_mode in ('open','timed')),
  started_at timestamptz not null default now(),
  planned_end_at timestamptz,
  ended_at timestamptz,
  play_charge numeric(10,2) not null default 0,
  drinks_charge numeric(10,2) not null default 0,
  total_charge numeric(10,2) not null default 0,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create unique index if not exists one_open_session_per_device
on public.device_sessions(device_id) where ended_at is null;

create table if not exists public.session_orders (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.device_sessions(id) on delete cascade,
  menu_item_id uuid references public.bebo_menu(id) on delete set null,
  item_name_ar text not null,
  unit_price numeric(10,2) not null,
  quantity integer not null default 1 check (quantity > 0),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.bebo_menu enable row level security;
alter table public.device_sessions enable row level security;
alter table public.session_orders enable row level security;

drop policy if exists "Authenticated read menu" on public.bebo_menu;
create policy "Authenticated read menu" on public.bebo_menu
for select to authenticated using (true);

drop policy if exists "Admins manage menu" on public.bebo_menu;
create policy "Admins manage menu" on public.bebo_menu
for all to authenticated
using (exists (select 1 from public.profiles p where p.id=auth.uid() and p.role in ('owner','admin')))
with check (exists (select 1 from public.profiles p where p.id=auth.uid() and p.role in ('owner','admin')));

drop policy if exists "Staff read sessions" on public.device_sessions;
create policy "Staff read sessions" on public.device_sessions
for select to authenticated using (true);

drop policy if exists "Staff create sessions" on public.device_sessions;
create policy "Staff create sessions" on public.device_sessions
for insert to authenticated with check (created_by=auth.uid());

drop policy if exists "Staff close sessions" on public.device_sessions;
create policy "Staff close sessions" on public.device_sessions
for update to authenticated using (ended_at is null) with check (true);

drop policy if exists "Staff read session orders" on public.session_orders;
create policy "Staff read session orders" on public.session_orders
for select to authenticated using (true);

drop policy if exists "Staff add session orders" on public.session_orders;
create policy "Staff add session orders" on public.session_orders
for insert to authenticated with check (created_by=auth.uid());

drop policy if exists "Staff remove session orders" on public.session_orders;
create policy "Staff remove session orders" on public.session_orders
for delete to authenticated using (true);

grant select, insert, update, delete on public.bebo_menu to authenticated;
grant select, insert, update on public.device_sessions to authenticated;
grant select, insert, delete on public.session_orders to authenticated;

drop policy if exists "Staff delete open sessions" on public.device_sessions;
create policy "Staff delete open sessions" on public.device_sessions
for delete to authenticated using (ended_at is null);
grant delete on public.device_sessions to authenticated;

alter table public.device_sessions
  add column if not exists drinks_charge numeric(10,2) not null default 0,
  add column if not exists total_charge numeric(10,2) not null default 0;

-- حذف الصنف نهائيًا من المنيو الحالي مع الاحتفاظ بأي طلبات قديمة محفوظة بالفواتير
 delete from public.bebo_menu where name_ar = 'رضعة شادية';

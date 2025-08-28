-- SQL for Supabase tables + RLS
create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  unit text default 'kg',
  height_cm numeric,
  goal_kg numeric,
  updated_at timestamptz default now()
);

create table if not exists weights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  kg numeric not null,
  note text,
  created_at timestamptz default now()
);

alter table profiles enable row level security;
alter table weights  enable row level security;

create policy if not exists "profiles_owner" on profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

create policy if not exists "weights_owner" on weights
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

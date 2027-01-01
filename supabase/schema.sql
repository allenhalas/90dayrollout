-- 90-Day Rollout — Supabase schema
-- Paste this whole file into Supabase > SQL Editor > New query, then Run.

create extension if not exists pgcrypto;

-- ---------- PROFILES ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  username text unique not null check (username ~ '^[a-zA-Z0-9_.-]{3,30}$'),
  is_admin boolean not null default false,
  comped boolean not null default false,          -- free access (beta testers, you)
  subscription_status text not null default 'none', -- none | active | trialing | past_due | canceled | ...
  plan text,                                      -- monthly | annual
  stripe_customer_id text,
  current_period_end timestamptz,
  timezone text default 'America/Chicago',
  crm_synced boolean not null default false,
  trial_ends_at timestamptz default (now() + interval '7 days'), -- 7-day free trial, no card
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles for select using (auth.uid() = id);

-- Users may update only harmless columns. Billing/admin columns are locked by the trigger below.
drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles for update using (auth.uid() = id);

create or replace function public.protect_profile_columns()
returns trigger language plpgsql as $$
begin
  -- Only logged-in app users are restricted; Netlify functions (service_role) and the SQL editor can change anything.
  if current_user not in ('authenticated', 'anon') then return new; end if;
  new.is_admin := old.is_admin;
  new.comped := old.comped;
  new.subscription_status := old.subscription_status;
  new.plan := old.plan;
  new.stripe_customer_id := old.stripe_customer_id;
  new.current_period_end := old.current_period_end;
  new.crm_synced := old.crm_synced;
  new.email := old.email;
  new.trial_ends_at := old.trial_ends_at;
  return new;
end $$;

drop trigger if exists protect_profile on public.profiles;
create trigger protect_profile before update on public.profiles
  for each row execute function public.protect_profile_columns();

-- Create a profile automatically when someone signs up.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare uname text;
begin
  uname := coalesce(nullif(new.raw_user_meta_data->>'username', ''), split_part(new.email, '@', 1));
  uname := regexp_replace(uname, '[^a-zA-Z0-9_.-]', '', 'g');
  if length(uname) < 3 then uname := uname || substr(md5(new.id::text), 1, 4); end if;
  if exists (select 1 from public.profiles where lower(username) = lower(uname)) then
    uname := left(uname, 25) || substr(md5(new.id::text), 1, 4);
  end if;
  insert into public.profiles (id, email, username, timezone)
  values (new.id, new.email, uname, coalesce(new.raw_user_meta_data->>'timezone', 'America/Chicago'));
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Username availability check usable before sign-up (doesn't reveal emails).
create or replace function public.username_available(name text)
returns boolean language sql security definer set search_path = public as $$
  select not exists (select 1 from public.profiles where lower(username) = lower(name));
$$;
grant execute on function public.username_available(text) to anon, authenticated;

-- ---------- PROJECTS ----------
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  release_type text default 'Single',
  release_date date not null,
  plan_start date not null,
  created_at timestamptz not null default now()
);
create index if not exists projects_user on public.projects(user_id);
alter table public.projects enable row level security;
drop policy if exists "own projects" on public.projects;
create policy "own projects" on public.projects for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------- TASKS ----------
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  due_date date not null,
  days_out int,
  key text,
  title text not null,
  category text default 'plan',
  description text,
  steps jsonb default '[]'::jsonb,
  evergreen boolean default false,
  rushed boolean default false,
  done boolean default false,
  done_at timestamptz,
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists tasks_project on public.tasks(project_id, due_date);
create index if not exists tasks_user_due on public.tasks(user_id, due_date);
alter table public.tasks enable row level security;
drop policy if exists "own tasks" on public.tasks;
create policy "own tasks" on public.tasks for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------- PUSH SUBSCRIPTIONS ----------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text unique not null,
  p256dh text not null,
  auth text not null,
  timezone text not null default 'America/Chicago',
  last_sent_date date,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
drop policy if exists "own push" on public.push_subscriptions;
create policy "own push" on public.push_subscriptions for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

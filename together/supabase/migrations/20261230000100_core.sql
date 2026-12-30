-- Core identity, household and preference tables.
-- Conventions: money is bigint cents; every household table carries household_id;
-- mutable tables carry version (optimistic concurrency), created_at, updated_at.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke execute on functions from public, anon;
alter default privileges in schema private revoke execute on functions from public;

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  timezone text not null default 'America/New_York',
  max_members int not null default 2 check (max_members between 1 and 10),
  -- Calculation settings
  minimum_reserve_cents bigint not null default 0 check (minimum_reserve_cents >= 0),
  emergency_reserve_cents bigint not null default 0 check (emergency_reserve_cents >= 0),
  reserve_card_balances boolean not null default true,
  auto_match_bills boolean not null default false,
  ai_enabled boolean not null default false,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  avatar_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  -- A person belongs to exactly one household; this is what RLS keys on.
  user_id uuid primary key references public.profiles(id) on delete cascade,
  color text not null default '#2563eb' check (color ~ '^#[0-9a-fA-F]{6}$'),
  position int not null default 1,
  joined_at timestamptz not null default now(),
  unique (household_id, user_id)
);

create table public.household_invitations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  email text not null check (email = lower(email) and email like '%_@_%'),
  token_hash text not null unique,
  invited_by uuid references public.profiles(id) on delete set null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.household_invitations (household_id);

-- Keyed by user, never by household: one partner's theme cannot affect the other's.
create table public.user_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  theme jsonb not null default '{"preset":"ocean","mode":"system","background":"plain","chart":"area"}',
  dashboard_layout jsonb not null default '[]',
  preferred_metrics jsonb not null default '[]',
  onboarding_step int not null default 0,
  onboarding_completed_at timestamptz,
  timezone text not null default 'America/New_York',
  quiet_start time not null default '21:30',
  quiet_end time not null default '07:00',
  daily_summary_at time not null default '08:00',
  weekly_report_day int not null default 0 check (weekly_report_day between 0 and 6),
  weekly_report_at time not null default '09:00',
  monthly_report_day int not null default 1 check (monthly_report_day between 1 and 28),
  monthly_report_at time not null default '09:00',
  bill_reminder_days int[] not null default '{7,3,1}',
  large_transaction_cents bigint not null default 50000 check (large_transaction_cents > 0),
  low_balance_cents bigint not null default 50000 check (low_balance_cents >= 0),
  hide_amounts boolean not null default true,
  updated_at timestamptz not null default now()
);

create table public.notification_preferences (
  user_id uuid not null references public.profiles(id) on delete cascade,
  category text not null,
  push boolean not null default true,
  in_app boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (user_id, category)
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  icon text not null default '🏷️',
  is_essential boolean not null default false,
  is_business boolean not null default false,
  sort int not null default 100,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (household_id, id)
);
create unique index categories_name_uq on public.categories (household_id, lower(name)) where deleted_at is null;

create table public.financial_institutions (
  id uuid primary key default gen_random_uuid(),
  plaid_institution_id text unique,
  name text not null,
  created_at timestamptz not null default now()
);

create table public.bank_connections (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  institution_id uuid references public.financial_institutions(id),
  institution_name text not null,
  provider text not null default 'plaid' check (provider = 'plaid'),
  environment text not null default 'sandbox' check (environment in ('sandbox','production')),
  status text not null default 'active' check (status in ('active','syncing','needs_reauth','error','disconnected')),
  error_code text,
  last_synced_at timestamptz,
  last_attempt_at timestamptz,
  sync_every_hours int not null default 12 check (sync_every_hours between 1 and 168),
  consented_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (household_id, id)
);

-- Server only: RLS is enabled with no policies and all client grants are revoked.
create table public.bank_connection_secrets (
  connection_id uuid primary key references public.bank_connections(id) on delete cascade,
  item_id text not null unique,
  access_token_encrypted text not null,
  sync_cursor text,
  sync_locked_until timestamptz,
  updated_at timestamptz not null default now()
);

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  owner_id uuid references public.profiles(id) on delete set null, -- null = joint
  connection_id uuid,
  connected_by uuid references public.profiles(id) on delete cascade,
  provider_account_id text unique,
  name text not null check (char_length(name) between 1 and 80),
  nickname text,
  institution_name text,
  mask text check (mask is null or char_length(mask) <= 4),
  type text not null check (type in ('checking','savings','cash','credit','investment','loan','other')),
  classification text not null default 'personal' check (classification in ('personal','joint','business')),
  -- Liabilities (credit, loan) store the amount owed as a positive number.
  current_balance_cents bigint not null default 0,
  available_balance_cents bigint,
  balance_as_of timestamptz not null default now(),
  source text not null default 'manual' check (source in ('manual','plaid')),
  shared_with_household boolean not null default true,
  include_in_household boolean not null default true,
  is_restricted boolean not null default false,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (household_id, id),
  foreign key (household_id, connection_id) references public.bank_connections(household_id, id) on delete set null (connection_id)
);
create index on public.accounts (household_id);
create index on public.accounts (connection_id);

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  amount_cents bigint not null check (amount_cents >= 0),
  frequency text not null check (frequency in ('once','weekly','biweekly','monthly','quarterly','annual','custom')),
  interval_count int not null default 1 check (interval_count between 1 and 365),
  interval_unit text not null default 'month' check (interval_unit in ('day','week','month')),
  anchor_date date not null,
  end_date date,
  category_id uuid,
  responsible_id uuid references public.profiles(id) on delete set null,
  account_id uuid,
  pays_account_id uuid, -- credit card or loan account this bill pays down
  autopay boolean not null default false,
  is_essential boolean not null default true,
  is_subscription boolean not null default false,
  is_business boolean not null default false,
  active boolean not null default true,
  reminder_days int[],
  notes text check (char_length(notes) <= 2000),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (household_id, id),
  foreign key (household_id, category_id) references public.categories(household_id, id) on delete set null (category_id),
  foreign key (household_id, account_id) references public.accounts(household_id, id) on delete set null (account_id),
  foreign key (household_id, pays_account_id) references public.accounts(household_id, id) on delete set null (pays_account_id)
);
create index on public.bills (household_id);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  bill_id uuid not null unique, -- the schedule and amount live on the bill, so costs are counted once
  status text not null default 'active' check (status in ('active','canceled','paused','review')),
  detected boolean not null default false,
  merchant_key text,
  canceled_at date,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (household_id, bill_id) references public.bills(household_id, id) on delete cascade
);
create unique index on public.subscriptions (household_id, merchant_key) where merchant_key is not null;

create table public.bill_occurrences (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  bill_id uuid not null,
  due_date date not null,
  amount_cents bigint not null check (amount_cents >= 0),
  status text not null default 'due' check (status in ('due','paid','skipped')),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bill_id, due_date),
  unique (household_id, id),
  foreign key (household_id, bill_id) references public.bills(household_id, id) on delete cascade
);
create index on public.bill_occurrences (household_id, due_date);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  account_id uuid,
  owner_id uuid references public.profiles(id) on delete set null,
  source text not null default 'manual' check (source in ('manual','plaid','csv')),
  provider_transaction_id text unique,
  provider_pending_id text,
  import_hash text,
  date date not null,
  status text not null default 'posted' check (status in ('pending','posted')),
  -- Positive = money in, negative = money out.
  amount_cents bigint not null,
  original_amount_cents bigint not null,
  merchant text not null check (char_length(merchant) between 1 and 200),
  description text,
  category_id uuid,
  kind text not null default 'expense' check (kind in ('expense','income','distribution','transfer','card_payment','refund','reimbursement')),
  income_type text check (income_type in ('salary','commission','distribution','bonus','side_business','rental','other')),
  classification text not null default 'personal' check (classification in ('personal','business')),
  notes text check (char_length(notes) <= 2000),
  tags text[] not null default '{}',
  receipt_path text,
  transfer_pair_id uuid references public.transactions(id) on delete set null,
  user_edited boolean not null default false,
  reconciled_at timestamptz,
  affects_balance boolean not null default false,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (household_id, id),
  foreign key (household_id, account_id) references public.accounts(household_id, id) on delete cascade,
  foreign key (household_id, category_id) references public.categories(household_id, id) on delete set null (category_id)
);
create index on public.transactions (household_id, date desc);
create index on public.transactions (account_id, date);
create index on public.transactions (category_id);
create unique index transactions_import_uq on public.transactions (account_id, import_hash) where import_hash is not null;

create table public.transaction_splits (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  transaction_id uuid not null,
  category_id uuid,
  amount_cents bigint not null check (amount_cents <> 0),
  note text,
  created_at timestamptz not null default now(),
  foreign key (household_id, transaction_id) references public.transactions(household_id, id) on delete cascade,
  foreign key (household_id, category_id) references public.categories(household_id, id) on delete set null (category_id)
);
create index on public.transaction_splits (transaction_id);

create table public.transaction_rules (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  match_type text not null default 'contains' check (match_type in ('contains','equals','starts_with')),
  pattern text not null check (char_length(pattern) between 2 and 100),
  category_id uuid,
  set_kind text check (set_kind in ('expense','income','distribution','transfer','card_payment','refund','reimbursement')),
  set_classification text check (set_classification in ('personal','business')),
  priority int not null default 100,
  active boolean not null default true,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (household_id, category_id) references public.categories(household_id, id) on delete set null (category_id)
);
create index on public.transaction_rules (household_id);

create table public.bill_payments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  occurrence_id uuid not null,
  transaction_id uuid,
  amount_cents bigint not null check (amount_cents >= 0),
  paid_on date not null,
  paid_by uuid default auth.uid() references public.profiles(id) on delete set null,
  method text not null default 'manual' check (method in ('manual','matched','auto')),
  undone_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (household_id, occurrence_id) references public.bill_occurrences(household_id, id) on delete cascade,
  foreign key (household_id, transaction_id) references public.transactions(household_id, id) on delete set null (transaction_id)
);
create index on public.bill_payments (household_id);
create unique index bill_payments_one_live on public.bill_payments (occurrence_id) where undone_at is null;
create unique index bill_payments_txn_once on public.bill_payments (transaction_id) where undone_at is null and transaction_id is not null;

create table public.budget_periods (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  created_at timestamptz not null default now(),
  unique (household_id, month),
  unique (household_id, id)
);
create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  period_id uuid not null,
  category_id uuid not null,
  owner_id uuid references public.profiles(id) on delete cascade, -- null = shared
  amount_cents bigint not null check (amount_cents >= 0),
  rollover boolean not null default false,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (household_id, period_id) references public.budget_periods(household_id, id) on delete cascade,
  foreign key (household_id, category_id) references public.categories(household_id, id) on delete cascade
);
create unique index budgets_uq on public.budgets (period_id, category_id, owner_id) nulls not distinct where deleted_at is null;
create index on public.budgets (household_id);

create table public.income_sources (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  owner_id uuid references public.profiles(id) on delete set null,
  name text not null check (char_length(name) between 1 and 80),
  income_type text not null default 'salary' check (income_type in ('salary','commission','distribution','bonus','side_business','rental','other')),
  frequency text not null default 'monthly' check (frequency in ('once','weekly','biweekly','monthly','quarterly','annual','custom')),
  interval_count int not null default 1 check (interval_count between 1 and 365),
  interval_unit text not null default 'month' check (interval_unit in ('day','week','month')),
  anchor_date date not null,
  end_date date,
  conservative_cents bigint not null check (conservative_cents >= 0),
  expected_cents bigint not null check (expected_cents >= conservative_cents),
  high_cents bigint not null check (high_cents >= expected_cents),
  is_variable boolean not null default false,
  active boolean not null default true,
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (household_id, id)
);
create index on public.income_sources (household_id);

-- One-off expectations, and per-date overrides of a recurring source.
create table public.expected_income (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  source_id uuid,
  owner_id uuid references public.profiles(id) on delete set null,
  name text not null check (char_length(name) between 1 and 80),
  income_type text not null default 'other' check (income_type in ('salary','commission','distribution','bonus','side_business','rental','other')),
  expected_date date not null,
  conservative_cents bigint not null check (conservative_cents >= 0),
  expected_cents bigint not null check (expected_cents >= conservative_cents),
  high_cents bigint not null check (high_cents >= expected_cents),
  status text not null default 'expected' check (status in ('expected','pending','received','canceled')),
  transaction_id uuid,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (household_id, source_id) references public.income_sources(household_id, id) on delete cascade,
  foreign key (household_id, transaction_id) references public.transactions(household_id, id) on delete set null (transaction_id)
);
create index on public.expected_income (household_id, expected_date);
create unique index on public.expected_income (source_id, expected_date) where source_id is not null and deleted_at is null;

create table public.financial_goals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  owner_id uuid references public.profiles(id) on delete set null,
  scope text not null default 'shared' check (scope in ('shared','personal')),
  name text not null check (char_length(name) between 1 and 80),
  description text check (char_length(description) <= 2000),
  icon text not null default '🎯',
  image_path text,
  category text not null default 'savings' check (category in ('savings','emergency','travel','home','vehicle','business','debt','education','other')),
  target_cents bigint not null check (target_cents > 0),
  start_date date not null default current_date,
  target_date date,
  priority int not null default 100,
  contribution_frequency text not null default 'monthly' check (contribution_frequency in ('weekly','biweekly','monthly')),
  linked_account_id uuid,
  is_informational boolean not null default false, -- overlapping goal: its dollars may also count elsewhere
  status text not null default 'active' check (status in ('active','completed','archived')),
  completed_at timestamptz,
  notes text check (char_length(notes) <= 2000),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (household_id, id),
  foreign key (household_id, linked_account_id) references public.accounts(household_id, id) on delete set null (linked_account_id)
);
create index on public.financial_goals (household_id);

create table public.goal_plans (
  goal_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  amount_cents bigint not null check (amount_cents >= 0), -- per contribution_frequency
  updated_at timestamptz not null default now(),
  primary key (goal_id, user_id),
  foreign key (household_id, goal_id) references public.financial_goals(household_id, id) on delete cascade
);

-- Append-only ledger. Corrections are new rows that point at the row they reverse.
create table public.goal_contributions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  goal_id uuid not null,
  user_id uuid references public.profiles(id) on delete set null,
  amount_cents bigint not null check (amount_cents <> 0),
  contributed_on date not null default current_date,
  account_id uuid,
  transaction_id uuid,
  reverses_id uuid unique references public.goal_contributions(id),
  note text check (char_length(note) <= 500),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (household_id, goal_id) references public.financial_goals(household_id, id) on delete cascade,
  foreign key (household_id, account_id) references public.accounts(household_id, id) on delete set null (account_id),
  foreign key (household_id, transaction_id) references public.transactions(household_id, id) on delete set null (transaction_id)
);
create index on public.goal_contributions (goal_id);
create index on public.goal_contributions (household_id);

-- Which account holds how many of a goal's dollars. Maintained by trigger from the ledger.
create table public.goal_allocations (
  household_id uuid not null references public.households(id) on delete cascade,
  goal_id uuid not null,
  account_id uuid not null,
  amount_cents bigint not null check (amount_cents >= 0),
  updated_at timestamptz not null default now(),
  primary key (goal_id, account_id),
  foreign key (household_id, goal_id) references public.financial_goals(household_id, id) on delete cascade,
  foreign key (household_id, account_id) references public.accounts(household_id, id) on delete cascade
);
create index on public.goal_allocations (account_id);

create table public.goal_milestones (
  goal_id uuid not null,
  household_id uuid not null references public.households(id) on delete cascade,
  milestone int not null check (milestone in (0,25,50,75,90,100)), -- 0 = first contribution
  reached_at timestamptz not null default now(),
  primary key (goal_id, milestone),
  foreign key (household_id, goal_id) references public.financial_goals(household_id, id) on delete cascade
);

create table public.goal_adjustments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  goal_id uuid not null,
  old_target_cents bigint, new_target_cents bigint,
  old_target_date date, new_target_date date,
  changed_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (household_id, goal_id) references public.financial_goals(household_id, id) on delete cascade
);
create index on public.goal_adjustments (goal_id);

create table public.income_allocation_rules (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  bucket text not null check (bucket in ('bills','savings','taxes','personal','goal','acquisition')),
  goal_id uuid,
  percent_bp int not null check (percent_bp between 1 and 10000),
  income_type text check (income_type in ('salary','commission','distribution','bonus','side_business','rental','other')),
  sort int not null default 100,
  active boolean not null default true,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (household_id, goal_id) references public.financial_goals(household_id, id) on delete cascade
);
create table public.income_allocations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  transaction_id uuid not null,
  bucket text not null,
  goal_id uuid,
  amount_cents bigint not null check (amount_cents >= 0),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (household_id, transaction_id) references public.transactions(household_id, id) on delete cascade,
  foreign key (household_id, goal_id) references public.financial_goals(household_id, id) on delete set null (goal_id)
);
create index on public.income_allocations (transaction_id);

create table public.assets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  owner_id uuid references public.profiles(id) on delete set null,
  name text not null check (char_length(name) between 1 and 80),
  type text not null default 'other' check (type in ('vehicle','property','investment','other')),
  value_cents bigint not null check (value_cents >= 0),
  valued_on date not null default current_date,
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (household_id, id)
);
create table public.asset_valuations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  asset_id uuid not null,
  value_cents bigint not null,
  valued_on date not null,
  created_at timestamptz not null default now(),
  foreign key (household_id, asset_id) references public.assets(household_id, id) on delete cascade
);

create table public.liabilities (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  owner_id uuid references public.profiles(id) on delete set null,
  name text not null check (char_length(name) between 1 and 80),
  type text not null default 'other' check (type in ('credit_card','vehicle_loan','personal_loan','mortgage','student_loan','other')),
  balance_cents bigint not null check (balance_cents >= 0),
  original_balance_cents bigint,
  apr_bp int not null default 0 check (apr_bp between 0 and 10000), -- basis points: 6.49% = 649
  minimum_payment_cents bigint not null default 0 check (minimum_payment_cents >= 0),
  extra_payment_cents bigint not null default 0 check (extra_payment_cents >= 0),
  payment_day int check (payment_day between 1 and 31),
  account_id uuid, -- when set, the account balance is used and this row is not counted a second time
  bill_id uuid,    -- when set, the bill carries the payment and it is not scheduled a second time
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (household_id, account_id) references public.accounts(household_id, id) on delete set null (account_id),
  foreign key (household_id, bill_id) references public.bills(household_id, id) on delete set null (bill_id)
);

create table public.net_worth_snapshots (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  snapshot_date date not null,
  cash_cents bigint not null, savings_cents bigint not null, investments_cents bigint not null,
  other_assets_cents bigint not null, liabilities_cents bigint not null, net_worth_cents bigint not null,
  runway_days int,
  created_at timestamptz not null default now(),
  unique (household_id, snapshot_date)
);

create table public.financial_reports (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  kind text not null check (kind in ('weekly','monthly','yearly')),
  period_start date not null,
  period_end date not null check (period_end >= period_start),
  data jsonb not null,
  created_at timestamptz not null default now(),
  unique (household_id, kind, period_start)
);

create table public.household_meeting_notes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  title text not null default 'Money meeting' check (char_length(title) <= 120),
  body text not null default '' check (char_length(body) <= 20000),
  action_items jsonb not null default '[]',
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  category text not null,
  title text not null,
  body text not null,
  private_body text not null, -- used for the push preview when the user hides amounts
  link text,
  dedupe_key text not null,
  in_app boolean not null default true,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index on public.notifications (user_id, created_at desc);

create table public.notification_deliveries (
  id uuid primary key default gen_random_uuid(), -- also the provider idempotency key
  notification_id uuid not null unique references public.notifications(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','skipped')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  provider_message_id text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.notification_deliveries (status, next_attempt_at);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  provider_subscription_id text not null unique,
  device_label text not null default 'Device',
  active boolean not null default true,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.scheduled_jobs (
  id uuid primary key default gen_random_uuid(),
  job text not null,
  run_key text not null,
  status text not null default 'running' check (status in ('running','done','failed')),
  detail jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (job, run_key)
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  table_name text not null,
  record_id text not null,
  record_label text,
  action text not null check (action in ('create','update','delete','restore')),
  changes jsonb not null default '{}',
  visible_to uuid references public.profiles(id) on delete cascade, -- set for unshared accounts
  created_at timestamptz not null default now()
);
create index on public.audit_logs (household_id, created_at desc);

create table public.sync_logs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  connection_id uuid references public.bank_connections(id) on delete cascade,
  trigger text not null check (trigger in ('initial','manual','webhook','scheduled')),
  status text not null check (status in ('success','error')),
  added int not null default 0, modified int not null default 0, removed int not null default 0,
  error_code text,
  created_at timestamptz not null default now()
);
create index on public.sync_logs (connection_id, created_at desc);

create table public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  count int not null default 1,
  primary key (key, window_start)
);

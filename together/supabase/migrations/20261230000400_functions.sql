-- ---------------------------------------------------------------- Notifications
-- One call = at most one notification per user per dedupe key, honouring that user's category switches.
create function private.notify(p_user uuid, p_category text, p_title text, p_body text, p_private text, p_link text, p_key text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare pref record; nid uuid; hid uuid;
begin
  select household_id into hid from public.household_members where user_id = p_user;
  if hid is null then return null; end if;
  select push, in_app into pref from public.notification_preferences where user_id = p_user and category = p_category;
  if found and not pref.push and not pref.in_app then return null; end if;
  insert into public.notifications (household_id, user_id, category, title, body, private_body, link, dedupe_key, in_app)
  values (hid, p_user, p_category, p_title, p_body, p_private, p_link, p_key, coalesce(pref.in_app, true))
  on conflict (user_id, dedupe_key) do nothing returning id into nid;
  if nid is not null and coalesce(pref.push, true) then
    insert into public.notification_deliveries (notification_id) values (nid);
  end if;
  return nid;
end $$;

create function public.svc_notify(p_user uuid, p_category text, p_title text, p_body text, p_private text, p_link text, p_key text)
returns uuid language sql security definer set search_path = '' as $$ select private.notify(p_user, p_category, p_title, p_body, p_private, p_link, p_key) $$;

create function private.actor_name() returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select display_name from public.profiles where id = auth.uid()), 'Someone') $$;

create function private.notify_partner() returns trigger language plpgsql security definer set search_path = '' as $$
declare m record; what text; verb text;
begin
  if new.actor_id is null or new.visible_to is not null then return null; end if;
  what := case new.table_name when 'bills' then 'bill' when 'financial_goals' then 'goal' when 'budgets' then 'budget' when 'accounts' then 'account'
    when 'income_sources' then 'income source' when 'assets' then 'asset' when 'liabilities' then 'debt' when 'households' then 'household settings' end;
  if what is null then return null; end if;
  -- An account balance moving because a transaction was logged is not news.
  if new.table_name = 'accounts' and new.action = 'update' and (new.changes - 'current_balance_cents' - 'available_balance_cents') = '{}'::jsonb then return null; end if;
  verb := case new.action when 'create' then 'added' when 'delete' then 'removed' when 'restore' then 'restored' else 'updated' end;
  for m in select user_id from public.household_members where household_id = new.household_id and user_id <> new.actor_id loop
    perform private.notify(m.user_id, 'partner_activity', 'Household update',
      private.actor_name() || ' ' || verb || ' the ' || what || coalesce(' "' || new.record_label || '"', ''),
      private.actor_name() || ' ' || verb || ' a ' || what, '/activity',
      'activity:' || new.table_name || ':' || new.record_id || ':' || new.action || ':' || to_char(now(), 'YYYYMMDDHH24'));
  end loop;
  return null;
end $$;
create trigger notify_partner after insert on public.audit_logs for each row execute function private.notify_partner();

-- ---------------------------------------------------------------- Goal ledger
create function private.refresh_goal(p_goal uuid) returns void language plpgsql security definer set search_path = '' as $$
declare g public.financial_goals; saved bigint; n int; ms int; m record; hit boolean;
begin
  select * into g from public.financial_goals where id = p_goal for update;
  select coalesce(sum(amount_cents), 0), count(*) into saved, n from public.goal_contributions where goal_id = p_goal;
  foreach ms in array array[0,25,50,75,90,100] loop
    hit := case when ms = 0 then n > 0 and saved > 0 else saved * 100 >= g.target_cents * ms end;
    if hit then
      insert into public.goal_milestones (goal_id, household_id, milestone) values (p_goal, g.household_id, ms) on conflict do nothing;
      if found then
        for m in select user_id from public.household_members where household_id = g.household_id loop
          perform private.notify(m.user_id, 'goal_milestones',
            case ms when 0 then 'First contribution 🎉' when 100 then 'Goal complete 🏆' else ms || '% there 🎉' end,
            g.icon || ' ' || g.name || ': ' || private.money(saved) || ' of ' || private.money(g.target_cents),
            g.icon || ' ' || g.name || case ms when 100 then ' is complete!' when 0 then ' has its first contribution' else ' reached ' || ms || '%' end,
            '/goals', 'milestone:' || p_goal || ':' || ms);
        end loop;
      end if;
    else
      delete from public.goal_milestones where goal_id = p_goal and milestone = ms;
    end if;
  end loop;
  if g.status = 'active' and saved >= g.target_cents then
    update public.financial_goals set status = 'completed', completed_at = now() where id = p_goal;
  elsif g.status = 'completed' and saved < g.target_cents then
    update public.financial_goals set status = 'active', completed_at = null where id = p_goal;
  end if;
end $$;

create function private.before_contribution() returns trigger language plpgsql security definer set search_path = '' as $$
declare g public.financial_goals; orig public.goal_contributions; saved bigint; bal bigint; used bigint;
begin
  select * into g from public.financial_goals where id = new.goal_id and household_id = new.household_id for update;
  if not found or g.deleted_at is not null then raise exception 'GOAL_NOT_FOUND'; end if;
  if g.status = 'archived' then raise exception 'GOAL_ARCHIVED'; end if;
  if new.reverses_id is not null then
    select * into orig from public.goal_contributions where id = new.reverses_id and goal_id = new.goal_id;
    if not found or orig.reverses_id is not null or new.amount_cents <> -orig.amount_cents then raise exception 'INVALID_REVERSAL'; end if;
    new.user_id := orig.user_id; new.account_id := orig.account_id;
  end if;
  select coalesce(sum(amount_cents), 0) into saved from public.goal_contributions where goal_id = new.goal_id;
  if saved + new.amount_cents < 0 then raise exception 'WITHDRAWAL_EXCEEDS_SAVED'; end if;
  -- The same dollar cannot back two goals: earmarks on an account may not exceed its balance.
  if new.account_id is not null and new.amount_cents > 0 and not g.is_informational then
    select current_balance_cents into bal from public.accounts where id = new.account_id for update;
    select coalesce(sum(ga.amount_cents), 0) into used from public.goal_allocations ga
      join public.financial_goals fg on fg.id = ga.goal_id
      where ga.account_id = new.account_id and not fg.is_informational and fg.deleted_at is null and fg.status <> 'archived';
    if used + new.amount_cents > bal then
      raise exception 'ALLOCATION_EXCEEDS_BALANCE' using detail = greatest(bal - used, 0)::text;
    end if;
  end if;
  return new;
end $$;
create trigger before_contribution before insert on public.goal_contributions for each row execute function private.before_contribution();

create function private.after_contribution() returns trigger language plpgsql security definer set search_path = '' as $$
declare g record; m record;
begin
  if new.account_id is not null then
    insert into public.goal_allocations (household_id, goal_id, account_id, amount_cents)
    values (new.household_id, new.goal_id, new.account_id, greatest(new.amount_cents, 0))
    on conflict (goal_id, account_id) do update
      set amount_cents = greatest(public.goal_allocations.amount_cents + new.amount_cents, 0), updated_at = now();
  end if;
  perform private.refresh_goal(new.goal_id);
  select name, icon into g from public.financial_goals where id = new.goal_id;
  for m in select user_id from public.household_members where household_id = new.household_id and user_id is distinct from new.created_by loop
    perform private.notify(m.user_id, 'savings_contributions', 'Goal contribution',
      private.actor_name() || case when new.amount_cents > 0 then ' added ' else ' took back ' end || private.money(abs(new.amount_cents))
        || case when new.amount_cents > 0 then ' to ' else ' from ' end || g.icon || ' ' || g.name,
      private.actor_name() || ' updated ' || g.icon || ' ' || g.name, '/goals', 'contribution:' || new.id);
  end loop;
  return null;
end $$;
create trigger after_contribution after insert on public.goal_contributions for each row execute function private.after_contribution();

create function private.goal_changed() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.target_cents is distinct from old.target_cents or new.target_date is distinct from old.target_date then
    insert into public.goal_adjustments (household_id, goal_id, old_target_cents, new_target_cents, old_target_date, new_target_date)
    values (new.household_id, new.id, old.target_cents, new.target_cents, old.target_date, new.target_date);
    if new.target_cents is distinct from old.target_cents then perform private.refresh_goal(new.id); end if;
  end if;
  return null;
end $$;
create trigger goal_changed after update of target_cents, target_date on public.financial_goals for each row execute function private.goal_changed();

create function private.asset_valued() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.value_cents is distinct from old.value_cents then
    insert into public.asset_valuations (household_id, asset_id, value_cents, valued_on) values (new.household_id, new.id, new.value_cents, new.valued_on);
  end if;
  return null;
end $$;
create trigger asset_valued after insert or update on public.assets for each row execute function private.asset_valued();

-- ---------------------------------------------------------------- User RPCs (security invoker: RLS applies)
create function public.mark_bill_paid(p_bill uuid, p_due date, p_amount bigint, p_paid_on date, p_transaction uuid default null, p_method text default 'manual')
returns uuid language plpgsql security invoker set search_path = '' as $$
declare occ uuid; pay uuid;
begin
  insert into public.bill_occurrences (bill_id, due_date, amount_cents, status) values (p_bill, p_due, p_amount, 'paid')
  on conflict (bill_id, due_date) do update set status = 'paid', amount_cents = excluded.amount_cents returning id into occ;
  if exists (select 1 from public.bill_payments where occurrence_id = occ and undone_at is null) then
    raise exception 'ALREADY_PAID';
  end if;
  insert into public.bill_payments (occurrence_id, transaction_id, amount_cents, paid_on, method)
  values (occ, p_transaction, p_amount, p_paid_on, p_method) returning id into pay;
  return pay;
end $$;

create function public.undo_bill_payment(p_occurrence uuid) returns void language plpgsql security invoker set search_path = '' as $$
begin
  update public.bill_payments set undone_at = now() where occurrence_id = p_occurrence and undone_at is null;
  update public.bill_occurrences set status = 'due' where id = p_occurrence;
end $$;

create function public.split_transaction(p_transaction uuid, p_splits jsonb) returns void language plpgsql security invoker set search_path = '' as $$
declare total bigint; amt bigint;
begin
  select amount_cents into amt from public.transactions where id = p_transaction for update;
  if not found then raise exception 'TRANSACTION_NOT_FOUND'; end if;
  delete from public.transaction_splits where transaction_id = p_transaction;
  if jsonb_array_length(p_splits) = 0 then return; end if;
  select sum((s->>'amount_cents')::bigint) into total from jsonb_array_elements(p_splits) s;
  if total <> amt then raise exception 'SPLIT_TOTAL_MISMATCH'; end if;
  insert into public.transaction_splits (transaction_id, category_id, amount_cents, note)
  select p_transaction, nullif(s->>'category_id','')::uuid, (s->>'amount_cents')::bigint, s->>'note' from jsonb_array_elements(p_splits) s;
end $$;

-- Returns {inserted, duplicates}. Re-importing the same file is harmless.
create function public.import_transactions(p_account uuid, p_rows jsonb) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r jsonb; ins int := 0; dup int := 0; cnt int;
begin
  if jsonb_array_length(p_rows) > 5000 then raise exception 'TOO_MANY_ROWS'; end if;
  if not exists (select 1 from public.accounts where id = p_account) then raise exception 'ACCOUNT_NOT_FOUND'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    -- Already delivered by the bank connection for the same account, day and amount.
    if exists (select 1 from public.transactions t where t.account_id = p_account and t.source = 'plaid' and t.deleted_at is null
               and t.date = (r->>'date')::date and t.amount_cents = (r->>'amount_cents')::bigint) then
      dup := dup + 1; continue;
    end if;
    insert into public.transactions (account_id, owner_id, source, import_hash, date, amount_cents, original_amount_cents, merchant, description, category_id, kind, income_type)
    values (p_account, nullif(r->>'owner_id','')::uuid, 'csv', r->>'import_hash', (r->>'date')::date, (r->>'amount_cents')::bigint, (r->>'amount_cents')::bigint,
      r->>'merchant', r->>'description', nullif(r->>'category_id','')::uuid, coalesce(r->>'kind','expense'), r->>'income_type')
    on conflict (account_id, import_hash) where import_hash is not null do nothing;
    get diagnostics cnt = row_count;
    if cnt = 1 then ins := ins + 1; else dup := dup + 1; end if;
  end loop;
  return jsonb_build_object('inserted', ins, 'duplicates', dup);
end $$;

-- Opens a month, carrying over the most recent earlier budget. Past months are never touched.
create function public.ensure_budget_period(p_month date) returns uuid language plpgsql security invoker set search_path = '' as $$
declare pid uuid; prev uuid;
begin
  insert into public.budget_periods (month) values (p_month) on conflict (household_id, month) do nothing returning id into pid;
  if pid is null then
    select id into pid from public.budget_periods where month = p_month; -- RLS limits this to the caller's household
    return pid;
  end if;
  select id into prev from public.budget_periods where month < p_month order by month desc limit 1;
  if prev is not null then
    insert into public.budgets (period_id, category_id, owner_id, amount_cents, rollover)
    select pid, category_id, owner_id, amount_cents, rollover from public.budgets where period_id = prev and deleted_at is null;
  end if;
  return pid;
end $$;

create function public.link_transfer(p_a uuid, p_b uuid, p_distribution boolean default false) returns void language plpgsql security invoker set search_path = '' as $$
declare a public.transactions; b public.transactions; k text := case when p_distribution then 'distribution' else 'transfer' end;
begin
  select * into a from public.transactions where id = p_a for update; select * into b from public.transactions where id = p_b for update;
  if a.id is null or b.id is null or a.account_id is not distinct from b.account_id or a.amount_cents <> -b.amount_cents then raise exception 'NOT_A_TRANSFER_PAIR'; end if;
  if not p_distribution and exists (select 1 from public.accounts x where x.id in (a.account_id, b.account_id) and x.type = 'credit') then k := 'card_payment'; end if;
  update public.transactions set kind = k, transfer_pair_id = p_b where id = p_a;
  update public.transactions set kind = k, transfer_pair_id = p_a where id = p_b;
end $$;

create function public.reorder_goals(p_ids uuid[]) returns void language sql security invoker set search_path = '' as $$
  update public.financial_goals g set priority = x.ord from unnest(p_ids) with ordinality x(id, ord) where g.id = x.id and g.priority <> x.ord $$;

-- ---------------------------------------------------------------- Server-only RPCs
create function private.seed_member(p_user uuid, p_household uuid, p_name text, p_tz text, p_position int, p_color text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name) values (p_user, p_name);
  insert into public.household_members (household_id, user_id, position, color) values (p_household, p_user, p_position, p_color);
  insert into public.user_preferences (user_id, timezone) values (p_user, p_tz);
end $$;

create function public.svc_create_household(p_user uuid, p_name text, p_display text, p_tz text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare hid uuid; c record;
begin
  perform pg_advisory_xact_lock(74201);
  if exists (select 1 from public.households) then raise exception 'HOUSEHOLD_EXISTS'; end if; -- single private household per deployment
  insert into public.households (name, timezone) values (p_name, p_tz) returning id into hid;
  perform private.seed_member(p_user, hid, p_display, p_tz, 1, '#2563eb');
  for c in select * from (values
    ('Housing','🏠',true,false),('Groceries','🛒',true,false),('Restaurants','🍽️',false,false),('Transportation','🚆',true,false),
    ('Fuel and charging','⛽',true,false),('Car payments','🚗',true,false),('Insurance','🛡️',true,false),('Utilities','💡',true,false),
    ('Entertainment','🎬',false,false),('Shopping','🛍️',false,false),('Personal spending','✨',false,false),('Travel','✈️',false,false),
    ('Pets','🐾',true,false),('Health and fitness','💪',true,false),('Business expenses','💼',false,true),('Miscellaneous','📦',false,false)
  ) v(n,i,e,b) loop
    insert into public.categories (household_id, name, icon, is_essential, is_business, sort)
    values (hid, c.n, c.i, c.e, c.b, (select count(*) from public.categories where household_id = hid));
  end loop;
  return hid;
end $$;

create function public.svc_accept_invitation(p_token_hash text, p_user uuid, p_email text, p_display text, p_tz text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare inv public.household_invitations; n int; cap int;
begin
  select * into inv from public.household_invitations where token_hash = p_token_hash for update;
  if not found or inv.revoked_at is not null or inv.accepted_at is not null or inv.expires_at < now() or inv.email <> lower(p_email) then
    raise exception 'INVITATION_INVALID';
  end if;
  select max_members into cap from public.households where id = inv.household_id for update;
  select count(*) into n from public.household_members where household_id = inv.household_id;
  if n >= cap then raise exception 'HOUSEHOLD_FULL'; end if;
  perform private.seed_member(p_user, inv.household_id, p_display, p_tz, n + 1, '#db2777');
  update public.household_invitations set accepted_at = now() where id = inv.id;
  return inv.household_id;
end $$;

-- Fixed-window limiter shared by all server instances. True = allowed.
create function public.svc_rate_limit(p_key text, p_limit int, p_window_seconds int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds); c int;
begin
  insert into public.rate_limits (key, window_start) values (p_key, w)
  on conflict (key, window_start) do update set count = public.rate_limits.count + 1 returning count into c;
  if random() < 0.02 then delete from public.rate_limits where window_start < now() - interval '1 day'; end if;
  return c <= p_limit;
end $$;

create function public.svc_claim_job(p_job text, p_key text) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  insert into public.scheduled_jobs (job, run_key) values (p_job, p_key)
  on conflict (job, run_key) do update set status = 'running', started_at = now()
    where public.scheduled_jobs.status = 'failed' or (public.scheduled_jobs.status = 'running' and public.scheduled_jobs.started_at < now() - interval '15 minutes');
  return found;
end $$;

create function public.svc_claim_deliveries(p_limit int, p_household uuid default null) returns table (
  id uuid, user_id uuid, title text, body text, link text, attempts int, has_device boolean)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select d.id from public.notification_deliveries d
    join public.notifications n on n.id = d.notification_id
    join public.user_preferences p on p.user_id = n.user_id
    where d.next_attempt_at <= now() and (d.status = 'pending' or (d.status = 'sending' and d.updated_at < now() - interval '5 minutes'))
      and (p_household is null or n.household_id = p_household)
      and not case when p.quiet_start = p.quiet_end then false
        when p.quiet_start < p.quiet_end then (now() at time zone p.timezone)::time >= p.quiet_start and (now() at time zone p.timezone)::time < p.quiet_end
        else (now() at time zone p.timezone)::time >= p.quiet_start or (now() at time zone p.timezone)::time < p.quiet_end end
    order by d.created_at limit p_limit for update of d skip locked)
  , upd as (update public.notification_deliveries d set status = 'sending', attempts = d.attempts + 1, updated_at = now()
    from due where d.id = due.id returning d.id, d.notification_id, d.attempts)
  select upd.id, n.user_id, n.title, case when p.hide_amounts then n.private_body else n.body end, n.link, upd.attempts,
    exists (select 1 from public.push_subscriptions s where s.user_id = n.user_id and s.active)
  from upd join public.notifications n on n.id = upd.notification_id join public.user_preferences p on p.user_id = n.user_id;
end $$;

-- ---------------------------------------------------------------- Bank sync
-- Lease so that a webhook, the scheduler and a button press cannot sync one bank at the same time.
create function public.svc_claim_sync(p_connection uuid) returns table (access_token_encrypted text, sync_cursor text)
language plpgsql security definer set search_path = '' as $$
begin
  return query update public.bank_connection_secrets s set sync_locked_until = now() + interval '3 minutes', updated_at = now()
  where s.connection_id = p_connection and (s.sync_locked_until is null or s.sync_locked_until < now())
  returning s.access_token_encrypted, s.sync_cursor;
end $$;

-- Applies one complete /transactions/sync result in a single database transaction.
create function public.svc_apply_sync(p_connection uuid, p_expected_cursor text, p_next_cursor text, p_accounts jsonb, p_added jsonb, p_modified jsonb, p_removed jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.bank_connections; a jsonb; t jsonb; acc record; cat uuid; tid uuid; old_amt bigint; n_add int := 0; n_mod int := 0; n_rem int := 0; cur text;
begin
  select * into c from public.bank_connections where id = p_connection for update;
  select sync_cursor into cur from public.bank_connection_secrets where connection_id = p_connection for update;
  if cur is distinct from p_expected_cursor then raise exception 'CURSOR_CONFLICT'; end if;

  for a in select * from jsonb_array_elements(p_accounts) loop
    -- New accounts start private; the person who connected them chooses what to share.
    insert into public.accounts (household_id, owner_id, connection_id, connected_by, provider_account_id, name, institution_name, mask, type,
      current_balance_cents, available_balance_cents, source, shared_with_household, include_in_household, created_by, balance_as_of)
    values (c.household_id, c.user_id, c.id, c.user_id, a->>'provider_account_id', a->>'name', c.institution_name, a->>'mask', a->>'type',
      coalesce((a->>'current_balance_cents')::bigint, 0), (a->>'available_balance_cents')::bigint, 'plaid', false, true, c.user_id, coalesce((a->>'balance_as_of')::timestamptz, now()))
    on conflict (provider_account_id) do update set
      current_balance_cents = coalesce((a->>'current_balance_cents')::bigint, public.accounts.current_balance_cents),
      available_balance_cents = excluded.available_balance_cents, balance_as_of = excluded.balance_as_of
    where public.accounts.connection_id = c.id;
  end loop;

  for t in select * from jsonb_array_elements(p_added || p_modified) loop
    select id, owner_id into acc from public.accounts where provider_account_id = t->>'provider_account_id' and connection_id = c.id;
    if not found then continue; end if;
    tid := null;
    select id, amount_cents into tid, old_amt from public.transactions where provider_transaction_id = t->>'provider_transaction_id' and household_id = c.household_id for update;
    if tid is null and t->>'provider_pending_id' is not null then
      -- Pending charge has posted: keep the row, and with it the notes, category and splits people added.
      select id, amount_cents into tid, old_amt from public.transactions where provider_transaction_id = t->>'provider_pending_id' and household_id = c.household_id for update;
    end if;
    if tid is not null then
      update public.transactions set provider_transaction_id = t->>'provider_transaction_id', provider_pending_id = t->>'provider_pending_id',
        date = (t->>'date')::date, status = t->>'status', amount_cents = (t->>'amount_cents')::bigint, original_amount_cents = (t->>'amount_cents')::bigint,
        merchant = t->>'merchant', description = t->>'description', deleted_at = null
      where id = tid;
      if old_amt <> (t->>'amount_cents')::bigint then delete from public.transaction_splits where transaction_id = tid; end if;
      n_mod := n_mod + 1;
    else
      select id into cat from public.categories where household_id = c.household_id and lower(name) = lower(t->>'category_hint') and deleted_at is null;
      insert into public.transactions (household_id, account_id, owner_id, source, provider_transaction_id, provider_pending_id, date, status, amount_cents, original_amount_cents,
        merchant, description, category_id, kind, income_type, created_by)
      values (c.household_id, acc.id, acc.owner_id, 'plaid', t->>'provider_transaction_id', t->>'provider_pending_id', (t->>'date')::date, t->>'status',
        (t->>'amount_cents')::bigint, (t->>'amount_cents')::bigint, t->>'merchant', t->>'description', cat, coalesce(t->>'kind','expense'), t->>'income_type', null);
      n_add := n_add + 1;
    end if;
  end loop;

  update public.transactions set deleted_at = now()
  where household_id = c.household_id and source = 'plaid' and deleted_at is null and provider_transaction_id in (select jsonb_array_elements_text(p_removed));
  get diagnostics n_rem = row_count;

  update public.bank_connection_secrets set sync_cursor = p_next_cursor, sync_locked_until = null, updated_at = now() where connection_id = p_connection;
  update public.bank_connections set status = 'active', error_code = null, last_synced_at = now(), last_attempt_at = now() where id = p_connection;
  return jsonb_build_object('added', n_add, 'modified', n_mod, 'removed', n_rem);
end $$;

-- ---------------------------------------------------------------- Function grants
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
    if f.proname not like 'svc\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;

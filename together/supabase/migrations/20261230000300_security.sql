-- Authorization. RLS on every table; the household comes from the JWT's user, never from the client.

-- Returns null (so every policy fails closed) if the user enrolled MFA but this session has not passed it.
create function private.current_household_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select hm.household_id from public.household_members hm
  where hm.user_id = auth.uid()
    and (coalesce(auth.jwt()->>'aal', 'aal1') = 'aal2'
         or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified'))
$$;

-- Accounts this user may see: everything shared, plus the ones they connected themselves.
create function private.visible_account_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select a.id from public.accounts a
  where a.household_id = private.current_household_id()
    and (a.shared_with_household or a.connected_by = auth.uid())
$$;

create function private.money(cents bigint) returns text
language sql immutable set search_path = '' as $$
  select case when cents < 0 then '-' else '' end || '$' || to_char(abs(cents) / 100.0, 'FM999,999,999,990.00')
$$;

grant execute on function private.current_household_id(), private.visible_account_ids(), private.money(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- RLS on everything
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- Tables both partners can read, add and edit. Deletion is soft (deleted_at) unless listed below.
do $$ declare t text; begin
  foreach t in array array['categories','bills','subscriptions','bill_occurrences','bill_payments','transaction_rules',
    'budget_periods','budgets','income_sources','expected_income','financial_goals','goal_plans','income_allocation_rules',
    'income_allocations','assets','liabilities','household_meeting_notes','financial_reports','net_worth_snapshots'] loop
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format('alter table public.%I alter column household_id set default private.current_household_id()', t);
    execute format('create policy member_select on public.%I for select to authenticated using (household_id = (select private.current_household_id()))', t);
    execute format('create policy member_insert on public.%I for insert to authenticated with check (household_id = (select private.current_household_id()))', t);
    execute format('create policy member_update on public.%I for update to authenticated using (household_id = (select private.current_household_id())) with check (household_id = (select private.current_household_id()))', t);
  end loop;
  foreach t in array array['goal_plans','income_allocations'] loop
    execute format('grant delete on public.%I to authenticated', t);
    execute format('create policy member_delete on public.%I for delete to authenticated using (household_id = (select private.current_household_id()))', t);
  end loop;
  -- Read-only to clients: written by triggers or the server.
  foreach t in array array['household_members','bank_connections','goal_allocations','goal_milestones','goal_adjustments','asset_valuations','sync_logs'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy member_select on public.%I for select to authenticated using (household_id = (select private.current_household_id()))', t);
  end loop;
end $$;

-- Append-only goal ledger: insert and read, never update or delete.
grant select, insert on public.goal_contributions to authenticated;
alter table public.goal_contributions alter column household_id set default private.current_household_id();
create policy member_select on public.goal_contributions for select to authenticated using (household_id = (select private.current_household_id()));
create policy member_insert on public.goal_contributions for insert to authenticated with check (household_id = (select private.current_household_id()) and created_by = auth.uid());

grant select, update (name, timezone, minimum_reserve_cents, emergency_reserve_cents, reserve_card_balances, auto_match_bills, ai_enabled) on public.households to authenticated;
create policy member_select on public.households for select to authenticated using (id = (select private.current_household_id()));
create policy member_update on public.households for update to authenticated using (id = (select private.current_household_id())) with check (id = (select private.current_household_id()));

grant select, update (display_name, avatar_path) on public.profiles to authenticated;
create policy household_select on public.profiles for select to authenticated using (
  id in (select m.user_id from public.household_members m where m.household_id = (select private.current_household_id())));
create policy own_update on public.profiles for update to authenticated using (id = auth.uid() and (select private.current_household_id()) is not null) with check (id = auth.uid());

grant update (color) on public.household_members to authenticated;
create policy own_color on public.household_members for update to authenticated using (user_id = auth.uid() and household_id = (select private.current_household_id())) with check (user_id = auth.uid());

-- token_hash is deliberately not granted.
grant select (id, household_id, email, invited_by, expires_at, accepted_at, revoked_at, created_at) on public.household_invitations to authenticated;
create policy member_select on public.household_invitations for select to authenticated using (household_id = (select private.current_household_id()));

-- Strictly personal rows.
grant select, update on public.user_preferences to authenticated;
create policy own_all on public.user_preferences for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update on public.notification_preferences to authenticated;
create policy own_all on public.notification_preferences for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.push_subscriptions to authenticated;
create policy own_all on public.push_subscriptions for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, update (read_at) on public.notifications to authenticated;
create policy own_select on public.notifications for select to authenticated using (user_id = auth.uid() and household_id = (select private.current_household_id()));
create policy own_update on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select on public.notification_deliveries to authenticated;
create policy own_select on public.notification_deliveries for select to authenticated using (
  exists (select 1 from public.notifications n where n.id = notification_id and n.user_id = auth.uid()));

grant select on public.financial_institutions to authenticated;
create policy read_names on public.financial_institutions for select to authenticated using (true);

grant select on public.audit_logs to authenticated;
create policy member_select on public.audit_logs for select to authenticated using (
  household_id = (select private.current_household_id()) and (visible_to is null or visible_to = auth.uid()));

-- Accounts and anything derived from them honour the sharing consent.
grant select, insert, update on public.accounts to authenticated;
alter table public.accounts alter column household_id set default private.current_household_id();
create policy visible_select on public.accounts for select to authenticated using (
  household_id = (select private.current_household_id()) and (shared_with_household or connected_by = auth.uid()));
create policy member_insert on public.accounts for insert to authenticated with check (household_id = (select private.current_household_id()));
create policy visible_update on public.accounts for update to authenticated using (
  household_id = (select private.current_household_id()) and (shared_with_household or connected_by = auth.uid()))
  with check (household_id = (select private.current_household_id()));

grant select, insert, update on public.transactions to authenticated;
alter table public.transactions alter column household_id set default private.current_household_id();
create policy visible_select on public.transactions for select to authenticated using (
  household_id = (select private.current_household_id()) and (account_id is null or account_id in (select private.visible_account_ids())));
create policy visible_insert on public.transactions for insert to authenticated with check (
  household_id = (select private.current_household_id()) and (account_id is null or account_id in (select private.visible_account_ids())));
create policy visible_update on public.transactions for update to authenticated using (
  household_id = (select private.current_household_id()) and (account_id is null or account_id in (select private.visible_account_ids())))
  with check (household_id = (select private.current_household_id()) and (account_id is null or account_id in (select private.visible_account_ids())));

grant select, insert, delete on public.transaction_splits to authenticated;
alter table public.transaction_splits alter column household_id set default private.current_household_id();
create policy via_transaction on public.transaction_splits for all to authenticated
  using (household_id = (select private.current_household_id()) and exists (select 1 from public.transactions t where t.id = transaction_id))
  with check (household_id = (select private.current_household_id()) and exists (select 1 from public.transactions t where t.id = transaction_id));

-- bank_connection_secrets, scheduled_jobs, rate_limits: RLS on, no policy, no grants. Service role only.

-- ---------------------------------------------------------------- Guards
create function private.touch() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if to_jsonb(new) ? 'version' then
    new := jsonb_populate_record(new, jsonb_build_object('version', (to_jsonb(old)->>'version')::int + 1));
  end if;
  if to_jsonb(new) ? 'household_id' and (to_jsonb(new)->>'household_id') is distinct from (to_jsonb(old)->>'household_id') then
    raise exception 'household_id cannot change' using errcode = '42501';
  end if;
  return new;
end $$;

-- People referenced by a row must belong to that row's household.
create function private.check_people() returns trigger language plpgsql security definer set search_path = '' as $$
declare n jsonb := to_jsonb(new); k text; hid uuid := (n->>'household_id')::uuid;
begin
  foreach k in array array['owner_id','responsible_id','user_id','paid_by'] loop
    if n->>k is not null and not exists (
      select 1 from public.household_members m where m.household_id = hid and m.user_id = (n->>k)::uuid) then
      raise exception '% is not a member of this household', k using errcode = '42501';
    end if;
  end loop;
  return new;
end $$;

create function private.guard_account() returns trigger language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if; -- server
  if tg_op = 'INSERT' then
    if new.source <> 'manual' or new.connection_id is not null or new.connected_by is not null or new.provider_account_id is not null then
      raise exception 'Connected accounts are created by the bank sync only' using errcode = '42501';
    end if;
    new.shared_with_household := true;
    return new;
  end if;
  if new.source is distinct from old.source or new.connection_id is distinct from old.connection_id
     or new.connected_by is distinct from old.connected_by or new.provider_account_id is distinct from old.provider_account_id then
    raise exception 'Connection details cannot be edited' using errcode = '42501';
  end if;
  if new.shared_with_household is distinct from old.shared_with_household and old.connected_by is distinct from auth.uid() then
    raise exception 'Only the person who connected this account can change sharing' using errcode = '42501';
  end if;
  if old.source = 'plaid' and (new.current_balance_cents is distinct from old.current_balance_cents
     or new.available_balance_cents is distinct from old.available_balance_cents or new.balance_as_of is distinct from old.balance_as_of
     or new.type is distinct from old.type) then
    raise exception 'Bank balances come from the bank and cannot be edited' using errcode = '42501';
  end if;
  return new;
end $$;

create function private.guard_transaction() returns trigger language plpgsql security definer set search_path = '' as $$
declare r record; biz boolean;
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      if new.source not in ('manual','csv') or new.provider_transaction_id is not null then
        raise exception 'Bank transactions are created by the bank sync only' using errcode = '42501';
      end if;
      new.original_amount_cents := new.amount_cents;
    end if;
    if new.account_id is not null then
      select a.classification = 'business' into biz from public.accounts a where a.id = new.account_id;
      if biz then new.classification := 'business'; end if;
    end if;
    if new.source <> 'manual' and not new.user_edited then
      select * into r from public.transaction_rules tr
      where tr.household_id = new.household_id and tr.active and tr.deleted_at is null
        and case tr.match_type
              when 'equals' then lower(new.merchant) = lower(tr.pattern)
              when 'starts_with' then starts_with(lower(new.merchant), lower(tr.pattern))
              else position(lower(tr.pattern) in lower(new.merchant || ' ' || coalesce(new.description, ''))) > 0 end
      order by tr.priority, tr.created_at limit 1;
      if found then
        new.category_id := coalesce(r.category_id, new.category_id);
        new.kind := coalesce(r.set_kind, new.kind);
        new.classification := coalesce(r.set_classification, new.classification);
      end if;
    end if;
    return new;
  end if;
  if auth.uid() is not null then
    if new.source is distinct from old.source or new.provider_transaction_id is distinct from old.provider_transaction_id
       or new.import_hash is distinct from old.import_hash then
      raise exception 'Import details cannot be edited' using errcode = '42501';
    end if;
    if old.source = 'manual' then
      new.original_amount_cents := new.amount_cents;
    elsif new.amount_cents is distinct from old.amount_cents or new.original_amount_cents is distinct from old.original_amount_cents
       or new.date is distinct from old.date or new.account_id is distinct from old.account_id then
      raise exception 'Imported amounts and dates cannot be edited' using errcode = '42501';
    end if;
    if new.category_id is distinct from old.category_id or new.kind is distinct from old.kind or new.classification is distinct from old.classification then
      new.user_edited := true;
    end if;
  end if;
  return new;
end $$;

-- Manual transactions flagged affects_balance move the balance of their manual account, atomically.
create function private.apply_manual_balance() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.affects_balance and old.deleted_at is null and old.source = 'manual' then
    update public.accounts set balance_as_of = now(),
      current_balance_cents = current_balance_cents - case when type in ('credit','loan') then -old.amount_cents else old.amount_cents end
    where id = old.account_id and source = 'manual';
  end if;
  if new.affects_balance and new.deleted_at is null and new.source = 'manual' then
    update public.accounts set balance_as_of = now(),
      current_balance_cents = current_balance_cents + case when type in ('credit','loan') then -new.amount_cents else new.amount_cents end
    where id = new.account_id and source = 'manual';
  end if;
  return null;
end $$;

-- A change in consent must reach the partner's screen; the household row is the signal both listen to.
create function private.signal_consent() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.shared_with_household is distinct from old.shared_with_household then
    update public.households set updated_at = now() where id = new.household_id;
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------- Audit
create function private.audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
  n jsonb := case when tg_op = 'DELETE' then '{}'::jsonb else to_jsonb(new) end;
  ref jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  diff jsonb; act text; acct uuid; vis uuid; hid uuid;
begin
  if auth.uid() is null and tg_table_name in ('transactions','accounts') then return null; end if; -- bank sync has its own log
  select coalesce(jsonb_object_agg(k, jsonb_build_object('old', o->k, 'new', n->k)), '{}') into diff
  from (select jsonb_object_keys(o || n) k) s
  where (o->k) is distinct from (n->k) and not (coalesce(o->k,'null') = 'null' and coalesce(n->k,'null') = 'null')
    and k not in ('id','household_id','version','created_at','updated_at','created_by','original_amount_cents','user_edited','import_hash','balance_as_of');
  if tg_op = 'UPDATE' and diff = '{}' then return null; end if;
  act := case when tg_op = 'INSERT' then 'create' when tg_op = 'DELETE' then 'delete'
    when o->>'deleted_at' is null and n->>'deleted_at' is not null then 'delete'
    when o->>'deleted_at' is not null and n->>'deleted_at' is null then 'restore' else 'update' end;
  acct := case tg_table_name when 'accounts' then (ref->>'id')::uuid when 'transactions' then (ref->>'account_id')::uuid end;
  if acct is not null then
    select a.connected_by into vis from public.accounts a where a.id = acct and not a.shared_with_household;
  end if;
  hid := coalesce(ref->>'household_id', ref->>'id')::uuid;
  if tg_op = 'DELETE' and not exists (select 1 from public.households h where h.id = hid) then return null; end if;
  insert into public.audit_logs (household_id, actor_id, table_name, record_id, record_label, action, changes, visible_to)
  values (hid, auth.uid(), tg_table_name, coalesce(ref->>'id', ref->>'goal_id', ''),
    coalesce(ref->>'name', ref->>'merchant', ref->>'title', ref->>'pattern'), act, diff, vis);
  return null;
end $$;

-- ---------------------------------------------------------------- Attach triggers
do $$ declare t text; begin
  for t in select c.table_name from information_schema.columns c
    where c.table_schema = 'public' and c.column_name = 'updated_at' and c.table_name not in ('bank_connection_secrets','notification_deliveries') loop
    execute format('create trigger touch before update on public.%I for each row execute function private.touch()', t);
  end loop;
  foreach t in array array['accounts','bills','transactions','budgets','income_sources','expected_income','financial_goals','goal_plans','goal_contributions','assets','liabilities','bill_payments'] loop
    execute format('create trigger check_people before insert or update on public.%I for each row execute function private.check_people()', t);
  end loop;
  foreach t in array array['households','accounts','transactions','categories','transaction_rules','bills','subscriptions','bill_occurrences','budgets',
    'income_sources','expected_income','income_allocation_rules','financial_goals','goal_plans','goal_contributions','assets','liabilities','household_meeting_notes'] loop
    execute format('create trigger zz_audit after insert or update or delete on public.%I for each row execute function private.audit()', t);
  end loop;
end $$;
create trigger guard before insert or update on public.accounts for each row execute function private.guard_account();
create trigger signal_consent after update on public.accounts for each row execute function private.signal_consent();
create trigger guard before insert or update on public.transactions for each row execute function private.guard_transaction();
create trigger manual_balance after insert or update of amount_cents, account_id, affects_balance, deleted_at on public.transactions for each row execute function private.apply_manual_balance();

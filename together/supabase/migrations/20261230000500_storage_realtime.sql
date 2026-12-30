-- Private bucket. Paths: <household_id>/<avatars|goals|receipts>/<uuid>.<ext>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('household-files', 'household-files', false, 5242880, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "household files read" on storage.objects for select to authenticated using (
  bucket_id = 'household-files' and (storage.foldername(name))[1] = (select private.current_household_id())::text
  -- A receipt is as private as the transaction it belongs to.
  and ((storage.foldername(name))[2] in ('avatars','goals') or owner_id = auth.uid()::text
       or exists (select 1 from public.transactions t where t.receipt_path = storage.objects.name)));
create policy "household files add" on storage.objects for insert to authenticated with check (
  bucket_id = 'household-files' and (storage.foldername(name))[1] = (select private.current_household_id())::text
  and (storage.foldername(name))[2] in ('avatars','goals','receipts'));
create policy "household files delete" on storage.objects for delete to authenticated using (
  bucket_id = 'household-files' and (storage.foldername(name))[1] = (select private.current_household_id())::text and owner_id = auth.uid()::text);

-- Realtime. Postgres Changes re-checks each subscriber's RLS SELECT policy before sending a row.
do $$ declare t text; begin
  foreach t in array array['households','profiles','household_members','household_invitations','categories','bank_connections','accounts','bills','subscriptions',
    'bill_occurrences','bill_payments','transactions','transaction_splits','transaction_rules','budget_periods','budgets','income_sources','expected_income',
    'financial_goals','goal_plans','goal_contributions','goal_allocations','goal_milestones','goal_adjustments','income_allocation_rules','income_allocations',
    'assets','asset_valuations','liabilities','net_worth_snapshots','financial_reports','household_meeting_notes','notifications','audit_logs','user_preferences'] loop
    execute format('alter publication supabase_realtime add table public.%I', t);
  end loop;
end $$;

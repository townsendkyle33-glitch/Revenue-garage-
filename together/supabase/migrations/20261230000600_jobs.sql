-- Marks a bill paid on behalf of the scheduler. Safe to repeat: the unique payment index makes the second call a no-op.
create function public.svc_auto_match_bill(p_household uuid, p_bill uuid, p_due date, p_amount bigint, p_transaction uuid, p_paid_on date) returns boolean
language plpgsql security definer set search_path = '' as $$
declare occ uuid;
begin
  insert into public.bill_occurrences (household_id, bill_id, due_date, amount_cents, status) values (p_household, p_bill, p_due, p_amount, 'paid')
  on conflict (bill_id, due_date) do update set status = 'paid' where public.bill_occurrences.status = 'due' returning id into occ;
  if occ is null then return false; end if;
  insert into public.bill_payments (household_id, occurrence_id, transaction_id, amount_cents, paid_on, paid_by, method)
  values (p_household, occ, p_transaction, p_amount, p_paid_on, null, 'auto') on conflict do nothing;
  return true;
end $$;
revoke all on function public.svc_auto_match_bill(uuid, uuid, date, bigint, uuid, date) from public, anon, authenticated;
grant execute on function public.svc_auto_match_bill(uuid, uuid, date, bigint, uuid, date) to service_role;

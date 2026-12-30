import { emptyData, type FinanceData, type Tables, type TableName } from "@/lib/types";
let n = 0;
const base = { household_id: "h", version: 1, created_at: "2027-01-01T00:00:00Z", updated_at: "2027-01-01T00:00:00Z", deleted_at: null };
const defaults: Partial<{ [K in TableName]: Partial<Tables[K]> }> = {
  accounts: { owner_id: "a", type: "checking", classification: "personal", current_balance_cents: 0, available_balance_cents: null, balance_as_of: "2027-03-10T00:00:00Z", source: "manual", shared_with_household: true, include_in_household: true, is_restricted: false, name: "Acct" },
  categories: { name: "Cat", icon: "x", is_essential: false, is_business: false, sort: 1 },
  bills: { frequency: "monthly", interval_count: 1, interval_unit: "month", end_date: null, category_id: null, responsible_id: null, account_id: null, pays_account_id: null, autopay: false, is_essential: true, is_subscription: false, is_business: false, active: true, reminder_days: null },
  transactions: { account_id: null, owner_id: "a", source: "manual", status: "posted", merchant: "Shop", description: null, category_id: null, kind: "expense", income_type: null, classification: "personal", tags: [], transfer_pair_id: null, user_edited: false },
  budgets: { owner_id: null, rollover: false },
  income_sources: { owner_id: "a", income_type: "salary", interval_count: 1, interval_unit: "month", end_date: null, is_variable: false, active: true, name: "Pay" },
  expected_income: { source_id: null, status: "expected", name: "Deal" },
  financial_goals: { owner_id: null, scope: "shared", icon: "x", category: "savings", start_date: "2027-01-01", target_date: null, priority: 1, contribution_frequency: "monthly", linked_account_id: null, is_informational: false, status: "active", name: "Goal" },
  goal_contributions: { user_id: "a", account_id: null, reverses_id: null, contributed_on: "2027-01-05" },
  liabilities: { type: "other", apr_bp: 0, minimum_payment_cents: 0, extra_payment_cents: 0, payment_day: null, account_id: null, bill_id: null, name: "Debt" },
  bill_payments: { undone_at: null, transaction_id: null, paid_by: "a", method: "manual" },
};
export type Seed = { [K in TableName]?: Partial<Tables[K]>[] };
export function make(seed: Seed): FinanceData {
  const d = emptyData();
  d.households = [{ ...base, id: "h", name: "H", timezone: "UTC", max_members: 2, minimum_reserve_cents: 0, emergency_reserve_cents: 0, reserve_card_balances: true, auto_match_bills: false, ai_enabled: false, ...seed.households?.[0] }];
  for (const [t, rows] of Object.entries(seed) as [TableName, object[]][]) if (t !== "households") (d[t] as object[]) = rows.map((r) => ({ ...base, id: `${t}-${++n}`, ...defaults[t], ...r }));
  return d;
}
export const $ = (d: number) => Math.round(d * 100);

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { todayIn } from "../dates";
import { fetchTable } from "../tables";
import { emptyData, type FinanceData, type TableName } from "../types";

const HOUSEHOLD_TABLES: TableName[] = ["household_members", "categories", "bank_connections", "accounts", "bills", "subscriptions", "bill_occurrences", "bill_payments", "transactions", "transaction_splits", "transaction_rules", "budget_periods", "budgets", "income_sources", "expected_income", "financial_goals", "goal_plans", "goal_contributions", "goal_allocations", "goal_milestones", "income_allocation_rules", "assets", "liabilities", "net_worth_snapshots"];

/** Reads a household's records in stable pages. With the user's client RLS applies; with the admin client the household filter is what scopes it. */
export async function loadHousehold(db: SupabaseClient, householdId: string): Promise<{ data: FinanceData; today: string }> {
  const out = emptyData();
  const hh = await db.from("households").select("*").eq("id", householdId).single();
  if (hh.error) throw hh.error;
  out.households = [hh.data];
  const today = todayIn(hh.data.timezone);
  await Promise.all(HOUSEHOLD_TABLES.map(async (t) => { (out[t] as unknown[]) = await fetchTable(db, t, today, householdId); }));
  const p = await db.from("profiles").select("id, display_name, avatar_path").in("id", out.household_members.map((m) => m.user_id));
  if (p.error) throw p.error;
  out.profiles = p.data;
  return { data: out, today };
}
/** What one person may see (or, with null, only what is shared by both). The admin client bypasses RLS, so jobs must call this. */
export function visibleTo(d: FinanceData, userId: string | null): FinanceData {
  const accounts = d.accounts.filter((a) => a.shared_with_household || (userId && a.connected_by === userId)), ids = new Set(accounts.map((a) => a.id));
  return { ...d, accounts, transactions: d.transactions.filter((t) => !t.account_id || ids.has(t.account_id)) };
}

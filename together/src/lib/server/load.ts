import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, todayIn } from "../dates";
import { emptyData, type FinanceData, type TableName } from "../types";

const HOUSEHOLD_TABLES: TableName[] = ["household_members", "categories", "bank_connections", "accounts", "bills", "subscriptions", "bill_occurrences", "bill_payments", "transactions", "transaction_splits", "transaction_rules", "budget_periods", "budgets", "income_sources", "expected_income", "financial_goals", "goal_plans", "goal_contributions", "goal_allocations", "goal_milestones", "income_allocation_rules", "assets", "liabilities", "net_worth_snapshots"];
const SOFT = new Set<TableName>(["categories", "accounts", "bills", "transactions", "transaction_rules", "budgets", "income_sources", "expected_income", "financial_goals", "income_allocation_rules", "assets", "liabilities"]);
const ORDER: Partial<Record<TableName, string[]>> = { household_members: ["user_id"], goal_plans: ["goal_id", "user_id"], goal_allocations: ["goal_id", "account_id"], goal_milestones: ["goal_id", "milestone"] };

/** Reads a household's records in stable pages. With the user's client RLS applies; with the admin client the household filter is what scopes it. */
export async function loadHousehold(db: SupabaseClient, householdId: string): Promise<{ data: FinanceData; today: string }> {
  const out = emptyData();
  const hh = await db.from("households").select("*").eq("id", householdId).single();
  if (hh.error) throw hh.error;
  out.households = [hh.data];
  const today = todayIn(hh.data.timezone);
  await Promise.all(HOUSEHOLD_TABLES.map(async (t) => {
    const rows: unknown[] = [];
    for (let from = 0; ; from += 1000) {
      let q = db.from(t).select("*").eq("household_id", householdId);
      if (SOFT.has(t)) q = q.is("deleted_at", null);
      if (t === "transactions") q = q.gte("date", addDays(today, -760));
      for (const c of ORDER[t] ?? ["id"]) q = q.order(c);
      const r = await q.range(from, from + 999);
      if (r.error) throw r.error;
      rows.push(...r.data);
      if (r.data.length < 1000) break;
    }
    (out[t] as unknown[]) = rows;
  }));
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

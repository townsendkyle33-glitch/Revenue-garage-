import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, type ISODate } from "./dates";
import { PRIMARY_KEYS, type TableName } from "./types";

/** Tables whose rows are hidden rather than erased when removed. */
export const SOFT = new Set<TableName>(["categories", "accounts", "bills", "transactions", "transaction_rules", "budgets", "income_sources", "expected_income", "financial_goals", "income_allocation_rules", "assets", "liabilities", "household_meeting_notes"]);
const NEWEST: Partial<Record<TableName, [string, number]>> = { notifications: ["created_at", 100], audit_logs: ["created_at", 200], financial_reports: ["period_start", 100] };
/** ~25 months: enough for year-over-year reports without loading a lifetime of records onto a phone. */
export const HISTORY_DAYS = 760;
const COLUMNS: Partial<Record<TableName, string>> = { household_invitations: "id, household_id, email, invited_by, expires_at, accepted_at, revoked_at, created_at", profiles: "id, display_name, avatar_path" };

/** Reads one table in stable pages. Pass `householdId` only with the server's admin client; a person's own client is scoped by row-level security. */
export async function fetchTable(db: SupabaseClient, t: TableName, today: ISODate, householdId?: string): Promise<unknown[]> {
  const base = () => {
    let q = db.from(t).select(COLUMNS[t] ?? "*");
    if (householdId) q = q.eq("household_id", householdId);
    if (SOFT.has(t)) q = q.is("deleted_at", null);
    if (t === "transactions") q = q.gte("date", addDays(today, -HISTORY_DAYS));
    return q;
  };
  const top = NEWEST[t];
  if (top) { const r = await base().order(top[0], { ascending: false }).limit(top[1]); if (r.error) throw r.error; return r.data; }
  const rows: unknown[] = [];
  for (let from = 0; ; from += 1000) {
    let q = base();
    for (const c of PRIMARY_KEYS[t] ?? ["id"]) q = q.order(c);
    const r = await q.range(from, from + 999);
    if (r.error) throw r.error;
    rows.push(...r.data);
    if (r.data.length < 1000) return rows;
  }
}

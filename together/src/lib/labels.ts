import { fmtDayYear, isISODate } from "./dates";
import { money } from "./money";
/** Plain names for stored fields, used by the activity history and the conflict dialog. */
const L: Record<string, string> = { amount_cents: "Amount", target_cents: "Target", target_date: "Target date", anchor_date: "First due date", end_date: "End date", category_id: "Category", owner_id: "Belongs to", responsible_id: "Responsible", user_id: "Person", account_id: "Account", linked_account_id: "Savings account", pays_account_id: "Pays card", current_balance_cents: "Balance", available_balance_cents: "Available balance", balance_cents: "Balance", value_cents: "Value", valued_on: "Valued on", apr_bp: "Interest rate", percent_bp: "Percent", minimum_payment_cents: "Minimum payment", extra_payment_cents: "Extra payment", payment_day: "Payment day", minimum_reserve_cents: "Minimum reserve", emergency_reserve_cents: "Emergency reserve", reserve_card_balances: "Set aside card balances", auto_match_bills: "Match bills automatically", ai_enabled: "AI advisor", is_essential: "Essential", is_subscription: "Subscription", is_business: "Business", is_variable: "Varies", is_restricted: "Restricted", is_informational: "Informational", include_in_household: "Counts toward household", shared_with_household: "Shared with partner", deleted_at: "Removed", interval_count: "Every", interval_unit: "Unit", reminder_days: "Reminder days", contributed_on: "Date", due_date: "Due date", image_path: "Picture", income_type: "Type", expected_cents: "Expected", conservative_cents: "Conservative", high_cents: "High", expected_date: "Expected on", merchant_key: "Merchant", transfer_pair_id: "Transfer link", kind: "Counts as", display_name: "Name", timezone: "Time zone", contribution_frequency: "How often", action_items: "Action items" };
export const label = (f: string) => L[f] ?? (f[0].toUpperCase() + f.slice(1)).replace(/_(id|at|cents)$/, "").replace(/_/g, " ");
const words = (s: string) => (s[0]?.toUpperCase() ?? "") + s.slice(1).replace(/_/g, " ");
export function show(f: string, v: unknown, look?: { name: (id: string) => string; category: (id: string) => { name: string } | undefined; data: { accounts: { id: string; name: string; nickname: string | null }[] } }): string {
  if (v === null || v === undefined || v === "") return f === "owner_id" || f === "responsible_id" ? "Shared" : "None";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return /_cents$/.test(f) ? money(v) : /_bp$/.test(f) ? `${v / 100}%` : String(v);
  if (Array.isArray(v)) return v.map((x) => (typeof x === "object" ? (x as { text?: string }).text ?? "" : String(x))).join(", ") || "None";
  if (typeof v !== "string") return "Changed";
  if (/^(owner|responsible|user|created_by)/.test(f)) return look?.name(v) ?? "Someone";
  if (f === "category_id") return look?.category(v)?.name ?? "A category";
  if (/account_id$/.test(f)) { const a = look?.data.accounts.find((x) => x.id === v); return a ? a.nickname ?? a.name : "An account"; }
  if (/_id$|_path$/.test(f)) return "Changed";
  if (isISODate(v)) return fmtDayYear(v);
  return /^(kind|status|type|frequency|classification|interval_unit|income_type|category|bucket|contribution_frequency|scope)$/.test(f) ? words(v) : v;
}
export const titleCase = words;
export const FREQ: [string, string][] = [["weekly", "Weekly"], ["biweekly", "Every 2 weeks"], ["monthly", "Monthly"], ["quarterly", "Every 3 months"], ["annual", "Yearly"], ["custom", "Custom"], ["once", "One time"]];
export const everyText = (s: { frequency: string; interval_count: number; interval_unit: string }) => (s.frequency === "custom" ? `Every ${s.interval_count} ${s.interval_unit}${s.interval_count === 1 ? "" : "s"}` : FREQ.find(([k]) => k === s.frequency)?.[1] ?? "");
export const INCOME_TYPES: [string, string][] = [["salary", "Salary"], ["commission", "Commission"], ["distribution", "Business owner distribution"], ["bonus", "Bonus"], ["side_business", "Side business"], ["rental", "Rental income"], ["other", "Other income"]];
export const ACCOUNT_TYPES: [string, string][] = [["checking", "Checking"], ["savings", "Savings"], ["cash", "Cash"], ["credit", "Credit card"], ["investment", "Investment"], ["loan", "Loan"], ["other", "Other"]];
export const TXN_KINDS: [string, string][] = [["expense", "Purchase or expense"], ["income", "Income"], ["refund", "Refund"], ["reimbursement", "Reimbursement"], ["transfer", "Transfer between accounts"], ["card_payment", "Credit card payment"], ["distribution", "Business owner distribution"]];

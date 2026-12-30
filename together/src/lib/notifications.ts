import { addDays, clockIn, dayOfWeek, diffDays, fmtDay, fmtMonth, monthStart, relativeDay, todayIn } from "./dates";
import { budgetViews, goalViews, isIncome, isSpending, lastPeriod, safeToSpend, unpaidBills, usable, verdicts } from "./engine";
import { money } from "./money";
import type { FinanceData, Preferences } from "./types";

export const NOTIFICATION_CATEGORIES: [string, string, string][] = [
  ["daily_summary", "Daily summary", "Where you stand each morning"], ["upcoming_bills", "Upcoming bills", "Before a payment is due"], ["overdue_bills", "Overdue bills", "When a due date passes unpaid"],
  ["income_detected", "New income", "When a deposit arrives from a connected bank"], ["large_transactions", "Large transactions", "Purchases above your limit"], ["budget_thresholds", "Budget limits", "At 75%, 90% and 100%"],
  ["savings_contributions", "Savings contributions", "When your partner adds to a goal"], ["goal_milestones", "Goal milestones", "25%, 50%, 75%, 90% and done"], ["goal_delays", "Goals falling behind", "Once a month at most"],
  ["partner_activity", "Partner activity", "Changes to bills, budgets and goals"], ["weekly_report", "Weekly report", "When it's ready"], ["monthly_report", "Monthly report", "When it's ready"],
  ["sync_errors", "Bank sync problems", "When a connection needs attention"], ["low_balance", "Low balance", "Once a week at most, per account"],
];
export type Pending = { category: string; title: string; body: string; private: string; link: string; key: string };
const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);

/** Everything this person should hear about right now. Running it again produces the same keys, and the database keeps one row per key. */
export function dueNotifications(d: FinanceData, p: Preferences, now: Date): Pending[] {
  const out: Pending[] = [], today = todayIn(p.timezone, now), clock = clockIn(p.timezone, now), morning = clock >= mins(p.daily_summary_at);
  const add = (category: string, key: string, title: string, body: string, priv: string, link: string) => out.push({ category, key, title, body, private: priv, link });
  if (morning) {
    if (d.accounts.length && clock < mins(p.daily_summary_at) + 360) {
      const v = verdicts(d, today)[0], s = safeToSpend(d, today, "payday");
      add("daily_summary", `daily:${today}`, "Your day in money", `${v?.text ?? ""} Safe to spend: ${money(s.perDay)} a day.`.trim(), "Your daily summary is ready.", "/");
    }
    for (const o of unpaidBills(d, addDays(today, 60), today)) {
      if (o.bill.is_business) continue;
      const n = diffDays(today, o.due);
      if (o.status === "overdue") add("overdue_bills", `overdue:${o.bill.id}:${o.due}`, "Bill overdue", `${o.bill.name} ${money(o.amount)} was due ${fmtDay(o.due)}.`, `${o.bill.name} is overdue.`, "/bills");
      else if ((o.bill.reminder_days ?? p.bill_reminder_days).includes(n)) add("upcoming_bills", `bill:${o.bill.id}:${o.due}:${n}`, "Bill coming up", `${o.bill.name} ${money(o.amount)} is due ${relativeDay(o.due, today)}${o.bill.autopay ? " (autopay)" : ""}.`, `${o.bill.name} is due ${relativeDay(o.due, today)}.`, "/bills");
    }
    for (const g of goalViews(d, today)) if (g.goal.status === "active" && g.pace === "behind") add("goal_delays", `delay:${g.goal.id}:${today.slice(0, 7)}`, "Goal behind schedule", `${g.goal.name} needs ${money(g.extraMonthly)} more a month to finish on time.`, `${g.goal.name} is behind schedule.`, "/goals");
    for (const a of d.accounts) if ((a.type === "checking" || a.type === "cash") && a.classification !== "business" && usable(a) < p.low_balance_cents)
      add("low_balance", `low:${a.id}:${addDays(today, -dayOfWeek(today))}`, "Low balance", `${a.nickname ?? a.name} is down to ${money(usable(a))}.`, `${a.nickname ?? a.name} is below your limit.`, "/accounts");
  }
  for (const v of budgetViews(d, monthStart(today), today)) {
    if (v.budget.owner_id && v.budget.owner_id !== p.user_id) continue;
    const hit = [100, 90, 75].find((x) => v.limit > 0 && v.percent >= x);
    if (hit) add("budget_thresholds", `budget:${v.category.id}:${v.budget.owner_id ?? "shared"}:${today.slice(0, 7)}:${hit}`, `${v.category.name} at ${Math.floor(v.percent)}%`, v.remaining >= 0 ? `${money(v.remaining)} left of ${money(v.limit)}.` : `${money(-v.remaining)} over the ${money(v.limit)} budget.`, `${v.category.name} has passed ${hit}% of its budget.`, "/budget");
  }
  const since = new Date(now.getTime() - 3 * 86_400_000).toISOString();
  for (const t of d.transactions) {
    if (t.source !== "plaid" || t.created_at < since || diffDays(t.date, today) > 7) continue; // imported history is not news
    if (isSpending(t) && -t.amount_cents >= p.large_transaction_cents) add("large_transactions", `large:${t.id}`, "Large transaction", `${money(-t.amount_cents)} at ${t.merchant}.`, `A large transaction at ${t.merchant}.`, "/transactions");
    if (isIncome(t) && t.status === "posted" && t.classification === "personal") add("income_detected", `income:${t.id}`, "Money in", `${money(t.amount_cents)} from ${t.merchant}. Decide where it goes.`, "A deposit arrived.", "/income");
  }
  for (const c of d.bank_connections) if (c.status === "needs_reauth" || c.status === "error") {
    const mine = c.user_id === p.user_id;
    if (c.status === "error" && (!c.last_synced_at || now.getTime() - Date.parse(c.last_synced_at) < 86_400_000)) continue; // give a brief outage a day
    add("sync_errors", `sync:${c.id}:${c.error_code}:${c.last_synced_at?.slice(0, 10) ?? "never"}`, `${c.institution_name} needs attention`, mine ? "Reconnect it to keep balances current." : "Your partner can reconnect it to keep balances current.", "A bank connection needs attention.", "/accounts");
  }
  const [ws] = lastPeriod("weekly", today), [ms] = lastPeriod("monthly", today);
  if (dayOfWeek(today) === p.weekly_report_day && clock >= mins(p.weekly_report_at)) add("weekly_report", `weekly:${ws}`, "Your weekly report", "See last week's income, spending and goals.", "Your weekly report is ready.", "/reports");
  if (+today.slice(8) === p.monthly_report_day && clock >= mins(p.monthly_report_at)) add("monthly_report", `monthly:${ms}`, `${fmtMonth(ms)} in review`, "Your monthly report is ready to go through together.", "Your monthly report is ready.", "/reports");
  return out;
}

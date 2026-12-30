import { addMonths, daysInMonth, diffDays, monthEnd, monthStart, type ISODate } from "../dates";
import { mulDiv, sum } from "../money";
import type { Budget, Category, FinanceData } from "../types";
import { billTransactionIds, scopedTransactions, spendingLines, HOUSEHOLD, type Line } from "./ledger";
import { billOccurrences } from "./schedule";

export type BudgetStatus = "on_pace" | "at_risk" | "over";
export type BudgetView = { budget: Budget; category: Category; limit: number; rolloverIn: number; spent: number; remaining: number; percent: number; daysLeft: number; perDay: number; perWeek: number; projected: number; status: BudgetStatus };

const cache = new WeakMap<FinanceData, Map<string, Line[]>>();
function monthLines(data: FinanceData, month: ISODate) {
  let m = cache.get(data); if (!m) cache.set(data, (m = new Map()));
  let l = m.get(month); if (!l) m.set(month, (l = spendingLines(data, scopedTransactions(data, HOUSEHOLD), month, monthEnd(month))));
  return l;
}
/** A person's own allowance takes their spending; the shared budget takes everything not covered by a personal one. */
function linesFor(data: FinanceData, month: ISODate, b: Budget, siblings: Budget[]) {
  const personal = new Set(siblings.filter((s) => s.category_id === b.category_id && s.owner_id).map((s) => s.owner_id));
  return monthLines(data, month).filter((l) => l.categoryId === b.category_id && (b.owner_id ? l.txn.owner_id === b.owner_id : !personal.has(l.txn.owner_id)));
}
export function budgetsFor(data: FinanceData, month: ISODate) {
  const p = data.budget_periods.find((x) => x.month === month);
  return p ? data.budgets.filter((b) => b.period_id === p.id) : [];
}
function rolloverInto(data: FinanceData, b: Budget, month: ISODate, depth = 0): number {
  if (!b.rollover || depth > 11) return 0;
  const prev = addMonths(month, -1), prevBudgets = budgetsFor(data, prev);
  const pb = prevBudgets.find((x) => x.category_id === b.category_id && x.owner_id === b.owner_id);
  if (!pb) return 0;
  const spent = sum(linesFor(data, prev, pb, prevBudgets).map((l) => l.amount));
  return Math.max(0, pb.amount_cents + rolloverInto(data, pb, prev, depth + 1) - spent); // only unused money rolls; overspending does not
}
export function budgetViews(data: FinanceData, month: ISODate, today: ISODate): BudgetView[] {
  const cats = new Map(data.categories.map((c) => [c.id, c]));
  const list = budgetsFor(data, month), end = monthEnd(month), len = daysInMonth(month);
  const elapsed = today < month ? 0 : today > end ? len : diffDays(month, today) + 1;
  const daysLeft = today > end ? 0 : today < month ? len : diffDays(today, end) + 1;
  const billTx = billTransactionIds(data, month, today > end ? end : today);
  const upcoming = today > end ? [] : billOccurrences(data, month, end, today).filter((o) => (o.status === "due" || o.status === "overdue") && !o.bill.is_business);
  return list.filter((b) => cats.has(b.category_id)).map((b) => {
    const lines = linesFor(data, month, b, list);
    const spent = sum(lines.map((l) => l.amount));
    const rolloverIn = rolloverInto(data, b, month);
    const limit = b.amount_cents + rolloverIn, remaining = limit - spent;
    // Fixed bills land once; only the rest of the spending is extrapolated by pace.
    const viaBills = sum(lines.filter((l) => billTx.has(l.txn.id)).map((l) => l.amount));
    const billsLeft = b.owner_id ? 0 : sum(upcoming.filter((o) => o.bill.category_id === b.category_id).map((o) => o.amount));
    const variable = Math.max(0, spent - viaBills);
    const projected = daysLeft === 0 ? spent : viaBills + billsLeft + (elapsed ? mulDiv(variable, len, elapsed) : 0);
    const left = Math.max(0, remaining);
    const status: BudgetStatus = spent > limit ? "over" : projected > limit ? "at_risk" : "on_pace";
    return { budget: b, category: cats.get(b.category_id)!, limit, rolloverIn, spent, remaining, percent: limit > 0 ? (spent / limit) * 100 : spent > 0 ? 100 : 0, daysLeft, perDay: daysLeft ? Math.floor(left / daysLeft) : 0, perWeek: daysLeft ? Math.floor((left * Math.min(7, daysLeft)) / daysLeft) : 0, projected: Math.max(projected, spent), status };
  }).sort((a, b) => a.category.sort - b.category.sort);
}
export const currentMonth = (today: ISODate) => monthStart(today);

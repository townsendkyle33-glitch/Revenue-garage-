import { addDays, addMonths, diffDays, monthsBetween, type ISODate } from "../dates";
import { mulDiv } from "../money";
import type { Bill, FinanceData, Schedule } from "../types";

/** Every date a schedule falls on within [from, to], inclusive. Month-based schedules keep their anchor day (31st → 28th → 31st). */
export function datesBetween(s: Schedule, from: ISODate, to: ISODate): ISODate[] {
  const end = s.end_date && s.end_date < to ? s.end_date : to;
  if (s.anchor_date > end) return [];
  if (s.frequency === "once") return s.anchor_date >= from ? [s.anchor_date] : [];
  const [n, unit] = stepOf(s);
  const out: ISODate[] = [];
  if (unit === "day") {
    const gap = diffDays(s.anchor_date, from);
    let d = addDays(s.anchor_date, gap > 0 ? Math.ceil(gap / n) * n : 0);
    for (; d <= end; d = addDays(d, n)) out.push(d);
  } else {
    const day = +s.anchor_date.slice(8, 10);
    let i = Math.max(0, Math.floor(monthsBetween(s.anchor_date, from) / n) - 1);
    for (; ; i++) {
      const d = addMonths(s.anchor_date, i * n, day);
      if (d > end) break;
      if (d >= from) out.push(d);
    }
  }
  return out;
}
function stepOf(s: Schedule): [number, "day" | "month"] {
  switch (s.frequency) {
    case "weekly": return [7, "day"];
    case "biweekly": return [14, "day"];
    case "monthly": return [1, "month"];
    case "quarterly": return [3, "month"];
    case "annual": return [12, "month"];
    default: return s.interval_unit === "month" ? [s.interval_count, "month"] : [s.interval_count * (s.interval_unit === "week" ? 7 : 1), "day"];
  }
}
export const nextDate = (s: Schedule, from: ISODate): ISODate | null => {
  if (s.frequency === "once") return s.anchor_date >= from ? s.anchor_date : null;
  return datesBetween(s, from, addDays(from > s.anchor_date ? from : s.anchor_date, stepOf(s)[0] * (stepOf(s)[1] === "month" ? 31 : 1) + 31))[0] ?? null;
};
/** Yearly cost of a recurring amount. One-time items cost their amount once. */
export function annualCents(cents: number, s: Schedule): number {
  if (s.frequency === "once") return cents;
  const [n, unit] = stepOf(s);
  if (s.frequency === "weekly") return cents * 52;
  if (s.frequency === "biweekly") return cents * 26;
  return unit === "month" ? mulDiv(cents, 12, n) : mulDiv(cents, 365, n);
}
export const monthlyCents = (cents: number, s: Schedule) => (s.frequency === "once" ? 0 : mulDiv(annualCents(cents, s), 1, 12));

export type Occurrence = { bill: Bill; due: ISODate; amount: number; status: "due" | "overdue" | "paid" | "skipped"; occurrenceId: string | null; paidOn: ISODate | null; paidBy: string | null; transactionId: string | null; method: string | null };
const OVERDUE_LOOKBACK = 60;

/** The bill calendar: computed due dates merged with what was actually paid or skipped. */
export function billOccurrences(data: FinanceData, from: ISODate, to: ISODate, today: ISODate): Occurrence[] {
  const recorded = new Map(data.bill_occurrences.map((o) => [`${o.bill_id}|${o.due_date}`, o]));
  const payments = new Map(data.bill_payments.filter((p) => !p.undone_at).map((p) => [p.occurrence_id, p]));
  const out: Occurrence[] = [];
  for (const bill of data.bills) {
    const seen = new Set<string>();
    const push = (due: ISODate) => {
      const o = recorded.get(`${bill.id}|${due}`), p = o && payments.get(o.id);
      seen.add(due);
      out.push({ bill, due, amount: o?.amount_cents ?? bill.amount_cents, status: o && o.status !== "due" ? o.status : due < today ? "overdue" : "due", occurrenceId: o?.id ?? null, paidOn: p?.paid_on ?? null, paidBy: p?.paid_by ?? null, transactionId: p?.transaction_id ?? null, method: p?.method ?? null });
    };
    if (bill.active) for (const d of datesBetween(bill, from, to)) push(d);
    // Paid history stays even if the bill was rescheduled or switched off later.
    for (const o of data.bill_occurrences) if (o.bill_id === bill.id && o.status === "paid" && o.due_date >= from && o.due_date <= to && !seen.has(o.due_date)) push(o.due_date);
  }
  return out.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.bill.name.localeCompare(b.bill.name)));
}
/** Unpaid obligations through `to`, including anything overdue in the last 60 days. */
export const unpaidBills = (data: FinanceData, to: ISODate, today: ISODate) =>
  billOccurrences(data, addDays(today, -OVERDUE_LOOKBACK), to, today).filter((o) => o.status === "due" || o.status === "overdue");

import { addDays, addMonths, diffDays, fmtDay, monthEnd, monthStart, relativeDay, type ISODate } from "../dates";
import { money, moneyRound, mulDiv, splitByBp, sum } from "../money";
import type { AllocationRule, FinanceData, Frequency, Transaction } from "../types";
import { budgetViews } from "./budget";
import { runway, safeToSpend } from "./cash";
import { goalView, goalViews } from "./goals";
import { balances, cashFlow, isIncome, merchantKey, scopedTransactions, spendingByCategory, HOUSEHOLD } from "./ledger";
import { billOccurrences, unpaidBills } from "./schedule";
import { netWorth } from "./wealth";

export type Tone = "good" | "warn" | "bad" | "info";
export type Statement = { tone: Tone; text: string; link: string };

/** Plain statements about today, most urgent first. Every number comes from the same calculations shown elsewhere. */
export function verdicts(data: FinanceData, today: ISODate): Statement[] {
  const out: Statement[] = [];
  const b = balances(data);
  if (!data.accounts.length) return [{ tone: "info", text: "Add an account to see where you stand today.", link: "/accounts" }];
  const week = unpaidBills(data, addDays(today, 6), today).filter((o) => !o.bill.is_business);
  const late = week.filter((o) => o.status === "overdue"), due = sum(week.map((o) => o.amount));
  if (late.length) out.push({ tone: "bad", text: late.length === 1 ? `${late[0].bill.name} ${money(late[0].amount)} was due ${fmtDay(late[0].due)} and isn't marked paid.` : `${late.length} bills totaling ${money(sum(late.map((o) => o.amount)))} are overdue.`, link: "/bills" });
  if (due > b.spending) out.push({ tone: "bad", text: `This week's bills are ${money(due)}, but checking and cash hold ${money(b.spending)}.`, link: "/bills" });
  else {
    const next = week.find((o) => o.status === "due");
    if (next) out.push({ tone: late.length ? "info" : "good", text: week.length === 1 ? `${next.bill.name} ${money(next.amount)} is due ${relativeDay(next.due, today)}. You're covered.` : `Bills over the next 7 days total ${money(due)}. You're covered.`, link: "/bills" });
    else if (!late.length && data.bills.length) out.push({ tone: "good", text: "No bills are due in the next 7 days.", link: "/bills" });
  }
  const sts = safeToSpend(data, today, "payday");
  if (sts.shortfall > 0) out.push({ tone: "warn", text: `Bills, reserves and planned savings through ${fmtDay(sts.end)} exceed your spendable cash by ${money(sts.shortfall)}.`, link: "/" });
  const bv = budgetViews(data, monthStart(today), today);
  const over = bv.filter((v) => v.status === "over").sort((x, y) => x.remaining - y.remaining)[0];
  if (over) out.push({ tone: "warn", text: `${over.category.name} is ${money(-over.remaining)} over budget this month.`, link: "/budget" });
  const risk = bv.filter((v) => v.status === "at_risk").sort((x, y) => (y.projected - y.limit) - (x.projected - x.limit))[0];
  if (risk) out.push({ tone: "warn", text: `${risk.category.name} is on pace to finish ${moneyRound(risk.projected - risk.limit)} over budget.`, link: "/budget" });
  const g = goalViews(data, today).filter((v) => v.goal.status === "active");
  const behind = g.find((v) => v.pace === "behind"), ahead = g.find((v) => v.pace === "ahead");
  if (behind) out.push({ tone: "warn", text: `${behind.goal.name} is behind schedule. ${money(behind.extraMonthly)} more a month would catch it up.`, link: "/goals" });
  if (ahead) out.push({ tone: "good", text: `${ahead.goal.name} is ahead of schedule.`, link: "/goals" });
  const groceries = bv.find((v) => /grocer/i.test(v.category.name) && v.status === "on_pace");
  if (groceries) out.push({ tone: "good", text: `Your grocery budget has ${money(groceries.remaining)} remaining.`, link: "/budget" });
  const rank = { bad: 0, warn: 1, good: 2, info: 3 };
  return out.map((s, i) => ({ s, i })).sort((x, y) => rank[x.s.tone] - rank[y.s.tone] || x.i - y.i).map((x) => x.s);
}

export type Detected = { key: string; name: string; amount: number; frequency: Frequency; next: ISODate; count: number; lastDate: ISODate; categoryId: string | null };
/** Repeating charges that are not already a bill: at least 3 (2 for yearly), steady spacing, amounts within 15%. */
export function detectSubscriptions(data: FinanceData, today: ISODate): Detected[] {
  const known = new Set([...data.subscriptions.map((s) => s.merchant_key), ...data.bills.map((b) => merchantKey(b.name))].filter(Boolean));
  const groups = new Map<string, Transaction[]>();
  for (const t of scopedTransactions(data, HOUSEHOLD)) if (t.kind === "expense" && t.amount_cents < 0) { const k = merchantKey(t.merchant); if (k && !known.has(k)) groups.set(k, [...(groups.get(k) ?? []), t]); }
  const out: Detected[] = [];
  for (const [key, ts] of groups) {
    ts.sort((a, b) => a.date.localeCompare(b.date));
    if (ts.length < 2) continue;
    const gaps = ts.slice(1).map((t, i) => diffDays(ts[i].date, t.date)).sort((a, b) => a - b), mid = gaps[Math.floor(gaps.length / 2)];
    const freq: [Frequency, number, number] | undefined = mid >= 6 && mid <= 8 ? ["weekly", 7, 1] : mid >= 13 && mid <= 15 ? ["biweekly", 14, 2] : mid >= 27 && mid <= 33 ? ["monthly", 30, 4] : mid >= 85 && mid <= 97 ? ["quarterly", 91, 7] : mid >= 355 && mid <= 375 ? ["annual", 365, 10] : undefined;
    if (!freq || ts.length < (freq[0] === "annual" ? 2 : 3)) continue;
    if (gaps.filter((g) => Math.abs(g - freq[1]) <= freq[2]).length < gaps.length * 0.75) continue;
    const last = ts.at(-1)!, amt = -last.amount_cents;
    if (ts.some((t) => Math.abs(-t.amount_cents - amt) > Math.max(200, amt * 0.15))) continue;
    if (diffDays(last.date, today) > freq[1] * 1.6) continue; // stopped
    const next = freq[0] === "monthly" ? addMonths(last.date, 1) : freq[0] === "quarterly" ? addMonths(last.date, 3) : freq[0] === "annual" ? addMonths(last.date, 12) : addDays(last.date, freq[1]);
    out.push({ key, name: last.merchant, amount: amt, frequency: freq[0], next, count: ts.length, lastDate: last.date, categoryId: last.category_id });
  }
  return out.sort((a, b) => b.amount - a.amount);
}

export const BUCKETS: Record<AllocationRule["bucket"], string> = { bills: "Bills", savings: "Savings", taxes: "Taxes", personal: "Personal spending", goal: "Shared goal", acquisition: "Business acquisition fund" };
/** Suggested split of a deposit. Tracking only: nothing here moves money. */
export function suggestAllocation(data: FinanceData, t: Transaction) {
  const type = t.kind === "distribution" ? "distribution" : t.income_type ?? "other";
  const specific = data.income_allocation_rules.filter((r) => r.active && r.income_type === type);
  const rules = (specific.length ? specific : data.income_allocation_rules.filter((r) => r.active && !r.income_type)).sort((a, b) => a.sort - b.sort);
  const parts = splitByBp(t.amount_cents, rules.map((r) => r.percent_bp));
  return { lines: rules.map((r, i) => ({ rule: r, amount: parts[i] })), unassigned: t.amount_cents - sum(parts), overAllocated: sum(rules.map((r) => r.percent_bp)) > 10000 };
}

// ------------------------------------------------------------------ Reports
export type ReportData = {
  version: 1; kind: "weekly" | "monthly" | "yearly"; start: ISODate; end: ISODate;
  income: number; expenses: number; net: number; savings: number; savingsRate: number | null;
  previous: { income: number; expenses: number; net: number; savings: number; hasData: boolean };
  topCategories: { name: string; icon: string; amount: number; previous: number }[];
  goals: { name: string; icon: string; saved: number; target: number; percent: number; added: number }[];
  accomplishments: string[]; attention: string[];
  bills: { paid: number; paidCount: number; upcoming: { name: string; due: ISODate; amount: number }[] };
  runway: { days: number; previous: number | null }; netWorth: { value: number; change: number | null }; debt: { value: number; change: number | null };
  months?: { month: ISODate; income: number; expenses: number; savings: number }[];
};
export function buildReport(data: FinanceData, kind: ReportData["kind"], start: ISODate, end: ISODate, today: ISODate): ReportData {
  const len = diffDays(start, end) + 1;
  const pStart = kind === "weekly" ? addDays(start, -len) : addMonths(start, kind === "monthly" ? -1 : -12), pEnd = addDays(start, -1);
  const f = cashFlow(data, start, end), p = cashFlow(data, pStart, pEnd);
  const cats = new Map(data.categories.map((c) => [c.id, c]));
  const now = spendingByCategory(data, start, end), was = spendingByCategory(data, pStart, pEnd);
  const goals = data.financial_goals.filter((g) => g.status !== "archived").map((g) => {
    const upTo = data.goal_contributions.filter((c) => c.goal_id === g.id && c.contributed_on <= end);
    const saved = sum(upTo.map((c) => c.amount_cents));
    return { name: g.name, icon: g.icon, saved, target: g.target_cents, percent: Math.min(100, (saved / g.target_cents) * 100), added: sum(upTo.filter((c) => c.contributed_on >= start).map((c) => c.amount_cents)) };
  });
  const names = new Map(data.financial_goals.map((g) => [g.id, g.name]));
  const occ = billOccurrences(data, addDays(start, -60), addDays(end, 14), today);
  const paid = occ.filter((o) => o.status === "paid" && o.paidOn && o.paidOn >= start && o.paidOn <= end);
  const snaps = [...data.net_worth_snapshots].sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date));
  const before = snaps.filter((s) => s.snapshot_date < start).at(-1), at = end >= today ? undefined : snaps.filter((s) => s.snapshot_date <= end).at(-1);
  const nw = netWorth(data), run = runway(data, today, { mode: "lifestyle" });
  const value = at?.net_worth_cents ?? nw.net, debt = at?.liabilities_cents ?? nw.liabilities;
  const attention = budgetViews(data, monthStart(end), today).filter((v) => v.status !== "on_pace").map((v) => (v.status === "over" ? `${v.category.name} is ${money(-v.remaining)} over budget` : `${v.category.name} may finish ${moneyRound(v.projected - v.limit)} over budget`));
  const months: ReportData["months"] = [];
  if (kind === "yearly") for (let m = start; m <= end && m <= today; m = addMonths(m, 1)) { const c = cashFlow(data, m, monthEnd(m)); months.push({ month: m, income: c.income, expenses: c.expenses, savings: c.savings }); }
  return {
    version: 1, kind, start, end, income: f.income, expenses: f.expenses, net: f.net, savings: f.savings, savingsRate: f.income > 0 ? (f.savings / f.income) * 100 : null,
    previous: { income: p.income, expenses: p.expenses, net: p.net, savings: p.savings, hasData: scopedTransactions(data, HOUSEHOLD).some((t) => t.date >= pStart && t.date <= pEnd) },
    topCategories: [...now].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, amount]) => ({ name: cats.get(id ?? "")?.name ?? "Uncategorized", icon: cats.get(id ?? "")?.icon ?? "❔", amount, previous: was.get(id) ?? 0 })),
    goals, accomplishments: data.goal_milestones.filter((m) => m.reached_at.slice(0, 10) >= start && m.reached_at.slice(0, 10) <= end && names.has(m.goal_id)).map((m) => `${names.get(m.goal_id)}: ${m.milestone === 0 ? "first contribution" : m.milestone === 100 ? "completed" : `reached ${m.milestone}%`}`),
    attention, bills: { paid: sum(paid.map((o) => o.amount)), paidCount: paid.length, upcoming: occ.filter((o) => o.due > end && (o.status === "due" || o.status === "overdue")).map((o) => ({ name: o.bill.name, due: o.due, amount: o.amount })) },
    runway: { days: at?.runway_days ?? run.days, previous: before?.runway_days ?? null }, netWorth: { value, change: before ? value - before.net_worth_cents : null }, debt: { value: debt, change: before ? debt - before.liabilities_cents : null }, months: months.length ? months : undefined,
  };
}
/** The most recent finished week (Sun–Sat), month or year. */
export function lastPeriod(kind: ReportData["kind"], today: ISODate): [ISODate, ISODate] {
  if (kind === "weekly") { const end = addDays(today, -(new Date(today + "T00:00:00Z").getUTCDay() + 1)); return [addDays(end, -6), end]; }
  if (kind === "monthly") { const s = addMonths(monthStart(today), -1); return [s, monthEnd(s)]; }
  const y = +today.slice(0, 4) - 1; return [`${y}-01-01`, `${y}-12-31`];
}
export function monthlySeries(data: FinanceData, today: ISODate, n = 6, scope = HOUSEHOLD) {
  return Array.from({ length: n }, (_, i) => { const m = addMonths(monthStart(today), i - n + 1); const f = cashFlow(data, m, monthEnd(m), scope); return { month: m, ...f }; });
}

/** Can we absorb a one-off cost? Compares it with safe-to-spend, runway and active goals. */
export function affordability(data: FinanceData, today: ISODate, cost: number) {
  const sts = safeToSpend(data, today, "month"), b = balances(data), before = runway(data, today, { mode: "lifestyle" });
  const shifted: FinanceData = { ...data, households: data.households.map((h) => ({ ...h, minimum_reserve_cents: h.minimum_reserve_cents + cost })) };
  const after = runway(shifted, today, { mode: "lifestyle" });
  const reserve = data.households[0]?.emergency_reserve_cents ?? 0;
  const verdict = cost <= sts.total ? "yes" : b.liquid - b.cards - cost >= reserve + sum(unpaidBills(data, addDays(today, 30), today).map((o) => o.amount)) ? "from_savings" : "no";
  return { verdict: verdict as "yes" | "from_savings" | "no", cost, safeTotal: sts.total, safeUntil: sts.end, liquid: b.liquid, reserve, runwayBefore: before.days, runwayAfter: after.days, monthsToSave: (() => { const m = monthlySeries(data, today, 4).slice(0, 3); const avg = Math.floor(sum(m.map((x) => x.net)) / 3); return avg > 0 ? Math.ceil(cost / avg) : null; })() };
}
export const recentIncome = (data: FinanceData, today: ISODate) => scopedTransactions(data, HOUSEHOLD).filter((t) => isIncome(t) && t.date >= addDays(today, -60)).sort((a, b) => b.date.localeCompare(a.date));
export { goalView, mulDiv };

import { addDays, addMonths, fmtDayYear, fmtMonth, monthEnd, monthStart, type ISODate } from "../dates";
import * as E from "../engine";
import { money, sum } from "../money";
import type { FinanceData } from "../types";

/** Every fact the advisor may state. Each one is computed by the engine, carries its period, and links to the screen that shows it. */
export type Source = { label: string; link: string };
export type Fact = { data: unknown; source: Source };
export type Ctx = { data: FinanceData; today: ISODate };
export type Period = "this_month" | "last_month" | "last_30_days" | "last_90_days" | "this_year";

export function periodRange(p: Period, today: ISODate): [ISODate, ISODate, string] {
  const ms = monthStart(today);
  switch (p) {
    case "last_month": { const s = addMonths(ms, -1); return [s, monthEnd(s), fmtMonth(s)]; }
    case "last_30_days": return [addDays(today, -29), today, "the last 30 days"];
    case "last_90_days": return [addDays(today, -89), today, "the last 90 days"];
    case "this_year": return [`${today.slice(0, 4)}-01-01`, today, `${today.slice(0, 4)} so far`];
    default: return [ms, today, `${fmtMonth(ms)} so far`];
  }
}
export function overview({ data, today }: Ctx): Fact {
  const b = E.balances(data), n = E.netWorth(data), s = E.safeToSpend(data, today, "payday"), [f, t, label] = periodRange("this_month", today), c = E.cashFlow(data, f, t);
  return { source: { label: "Home", link: "/" }, data: { as_of: today, checking_and_cash: money(b.spending), savings: money(b.savings), card_balances_owed: money(b.cards), net_worth: money(n.net), business_cash_not_included_in_household: money(n.businessCash), month: label, income: money(c.income), pending_income_not_counted: money(c.pendingIncome), expenses: money(c.expenses), net_cash_flow: money(c.net), saved_to_goals: money(c.savings), safe_to_spend: { total: money(s.total), per_day: money(s.perDay), through: fmtDayYear(s.end), shortfall: money(s.shortfall) } } };
}
export function spending({ data, today }: Ctx, period: Period, category?: string): Fact {
  const [f, t, label] = periodRange(period, today), m = E.spendingByCategory(data, f, t), cats = new Map(data.categories.map((c) => [c.id, c.name]));
  let rows = [...m].map(([id, v]) => ({ category: cats.get(id ?? "") ?? "Uncategorized", cents: v })).sort((a, b) => b.cents - a.cents);
  if (category) rows = rows.filter((r) => r.category.toLowerCase() === category.toLowerCase());
  const known = !category || [...cats.values()].some((n) => n.toLowerCase() === category.toLowerCase());
  return { source: { label: `Transactions, ${label}`, link: "/transactions" }, data: { period: label, total: money(sum(rows.map((r) => r.cents))), categories: rows.map((r) => ({ category: r.category, spent: money(r.cents) })), ...(known ? {} : { note: `No category called ${category}`, available: [...cats.values()] }) } };
}
export function compareMonths({ data, today }: Ctx): Fact {
  const day = +today.slice(8), ms = monthStart(today), ps = addMonths(ms, -1), pe = addDays(ps, day - 1) > monthEnd(ps) ? monthEnd(ps) : addDays(ps, day - 1);
  const now = E.spendingByCategory(data, ms, today), was = E.spendingByCategory(data, ps, pe), cats = new Map(data.categories.map((c) => [c.id, c.name]));
  const rows = [...new Set([...now.keys(), ...was.keys()])].map((id) => ({ category: cats.get(id ?? "") ?? "Uncategorized", now: now.get(id) ?? 0, was: was.get(id) ?? 0 })).sort((a, b) => b.now - b.was - (a.now - a.was));
  return { source: { label: "Transactions, month to date vs last month", link: "/transactions" }, data: { basis: `First ${day} days of ${fmtMonth(ms)} against the first ${day} days of ${fmtMonth(ps)}`, rows: rows.map((r) => ({ category: r.category, this_month: money(r.now), last_month: money(r.was), change: money(r.now - r.was), increased: r.now > r.was })) } };
}
export function budgets({ data, today }: Ctx): Fact {
  return { source: { label: "Budget", link: "/budget" }, data: { month: fmtMonth(monthStart(today)), rows: E.budgetViews(data, monthStart(today), today).map((v) => ({ category: v.category.name, budget: money(v.limit), spent: money(v.spent), remaining: money(v.remaining), per_day_left: money(v.perDay), projected: money(v.projected), status: v.status })) } };
}
export function goals({ data, today }: Ctx): Fact {
  return { source: { label: "Goals", link: "/goals" }, data: E.goalViews(data, today).filter((v) => v.goal.status !== "archived").map((v) => ({ goal: v.goal.name, status: v.goal.status, saved: money(v.saved), target: money(v.goal.target_cents), percent: Math.floor(v.percent), target_date: v.goal.target_date && fmtDayYear(v.goal.target_date), planned_per_month: money(v.plannedMonthly), needed_per_month: v.requiredMonthly == null ? null : money(v.requiredMonthly), needed_per_week: v.requiredWeekly == null ? null : money(v.requiredWeekly), projected_completion: v.projection.date ? fmtDayYear(v.projection.date) : "not at the current rate", projection_based_on: v.basis, pace: v.pace })) };
}
export function subscriptions({ data }: Ctx): Fact {
  const rows = data.subscriptions.map((s) => ({ s, b: data.bills.find((x) => x.id === s.bill_id) })).filter((x) => x.b).map(({ s, b }) => ({ name: b!.name, status: s.status, y: E.annualCents(b!.amount_cents, b!), m: E.monthlyCents(b!.amount_cents, b!) })).sort((a, b) => b.y - a.y), on = rows.filter((r) => r.status === "active");
  return { source: { label: "Subscriptions", link: "/bills?tab=subscriptions" }, data: { active_monthly_total: money(sum(on.map((r) => r.m))), active_yearly_total: money(sum(on.map((r) => r.y))), rows: rows.map((r) => ({ name: r.name, status: r.status, per_month: money(r.m), per_year: money(r.y) })) } };
}
export function bills({ data, today }: Ctx, days: number): Fact {
  const o = E.unpaidBills(data, addDays(today, days), today);
  return { source: { label: "Bills", link: "/bills" }, data: { window: `next ${days} days, plus anything overdue`, total: money(sum(o.map((x) => x.amount))), rows: o.map((x) => ({ name: x.bill.name, amount: money(x.amount), due: fmtDayYear(x.due), status: x.status, autopay: x.bill.autopay })) } };
}
export function runwayFact({ data, today }: Ctx, mode: "essential" | "lifestyle", income: "none" | E.IncomeLevel, incomeDropPercent = 0): Fact {
  const r = E.runway(data, today, { mode, income: income === "none" ? null : income, incomeFactorBp: Math.round((100 - incomeDropPercent) * 100) });
  const end = addDays(addMonths(today, 1), -1), inc = E.sum30(data, today, end);
  return { source: { label: "Runway", link: "/runway" }, data: { days: r.capped ? "more than 5 years" : r.days, cash_runs_out: r.depletionDate && fmtDayYear(r.depletionDate), average_daily_spending: money(r.dailyPace), expected_income_next_month: money(inc), ...(incomeDropPercent ? { income_after_drop: money(Math.round((inc * (100 - incomeDropPercent)) / 100)), drop_percent: incomeDropPercent } : {}), breakdown: r.breakdown.map((x) => `${x.label}: ${money(x.amount)}`), assumptions: r.assumptions, warnings: r.warnings } };
}
export function afford({ data, today }: Ctx, cents: number): Fact {
  const a = E.affordability(data, today, cents);
  return { source: { label: "Safe to spend", link: "/runway" }, data: { cost: money(cents), verdict: a.verdict === "yes" ? "Fits within safe-to-spend this month" : a.verdict === "from_savings" ? "Only by drawing on savings; reserve and 30 days of bills stay covered" : "Not without touching the reserve or upcoming bills", safe_to_spend_this_month: money(a.safeTotal), cash_and_savings: money(a.liquid), emergency_reserve: money(a.reserve), runway_days_before: a.runwayBefore, runway_days_after: a.runwayAfter, months_to_save_at_recent_pace: a.monthsToSave } };
}

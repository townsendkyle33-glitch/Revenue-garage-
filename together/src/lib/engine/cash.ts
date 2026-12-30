import { addDays, addMonths, diffDays, monthStart, type ISODate } from "../dates";
import { mulDiv, sum } from "../money";
import type { FinanceData } from "../types";
import { balances, billTransactionIds, scopedTransactions, spendingLines, HOUSEHOLD } from "./ledger";
import { unfundedSavings } from "./goals";
import { budgetsFor } from "./budget";
import { datesBetween, monthlyCents, unpaidBills } from "./schedule";

export type IncomeLevel = "conservative" | "expected" | "high";
export type FlowItem = { date: ISODate; label: string; amount: number };
const level = (r: { conservative_cents: number; expected_cents: number; high_cents: number }, l: IncomeLevel) => (l === "conservative" ? r.conservative_cents : l === "high" ? r.high_cents : r.expected_cents);

/** Future income, never including anything already received. A dated entry replaces that date of its recurring source. */
export function expectedIncome(data: FinanceData, from: ISODate, to: ISODate, l: IncomeLevel): FlowItem[] {
  const out: FlowItem[] = [];
  const overrides = new Set(data.expected_income.filter((e) => e.source_id).map((e) => `${e.source_id}|${e.expected_date}`));
  for (const s of data.income_sources) if (s.active)
    for (const d of datesBetween(s, from, to)) if (!overrides.has(`${s.id}|${d}`)) out.push({ date: d, label: s.name, amount: level(s, l) });
  for (const e of data.expected_income) if ((e.status === "expected" || e.status === "pending") && e.expected_date >= from && e.expected_date <= to) out.push({ date: e.expected_date, label: e.name, amount: level(e, l) });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
export function nextPayday(data: FinanceData, today: ISODate, minDays = 1): FlowItem | null {
  return expectedIncome(data, addDays(today, minDays), addDays(today, 62), "expected").find((i) => i.amount > 0) ?? null;
}

/** Bills plus debt minimums that no bill already covers. Bills that pay a card are dropped when card balances are reserved up front. */
export function obligations(data: FinanceData, today: ISODate, to: ISODate, opts: { essentialOnly?: boolean } = {}): FlowItem[] {
  const hh = data.households[0];
  const cardIds = new Set(data.accounts.filter((a) => a.type === "credit").map((a) => a.id));
  const bills = unpaidBills(data, to, today).filter((o) => !o.bill.is_business && (!opts.essentialOnly || o.bill.is_essential)
    && !(hh?.reserve_card_balances && o.bill.pays_account_id && cardIds.has(o.bill.pays_account_id)));
  const out: FlowItem[] = bills.map((o) => ({ date: o.due < today ? today : o.due, label: o.bill.name + (o.status === "overdue" ? " (overdue)" : ""), amount: o.amount }));
  for (const l of data.liabilities) {
    if (l.bill_id || !l.minimum_payment_cents || !l.payment_day) continue;
    if (hh?.reserve_card_balances && l.type === "credit_card" && l.account_id) continue;
    for (let i = 0; ; i++) {
      const d = addMonths(monthStart(today), i, l.payment_day);
      if (d > to) break;
      if (d >= today) out.push({ date: d, label: `${l.name} payment`, amount: l.minimum_payment_cents });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export type DailyAverage = { total: number; days: number; source: "history" | "budget" | "none"; monthly: number };
/** Average day-to-day spending over the last 90 days, excluding everything that is really a scheduled bill. */
export function variableSpending(data: FinanceData, today: ISODate, essentialOnly = false): DailyAverage {
  const essential = new Set(data.categories.filter((c) => c.is_essential).map((c) => c.id));
  const txns = scopedTransactions(data, HOUSEHOLD);
  const first = txns.reduce((m, t) => (t.date < m ? t.date : m), today);
  const from = [addDays(today, -89), first].sort().at(-1)!;
  const days = diffDays(from, today) + 1;
  if (days >= 14 && txns.length) {
    const bills = billTransactionIds(data, from, today);
    const total = Math.max(0, sum(spendingLines(data, txns, from, today).filter((l) => !bills.has(l.txn.id) && (!essentialOnly || (l.categoryId !== null && essential.has(l.categoryId)))).map((l) => l.amount)));
    return { total, days, source: "history", monthly: mulDiv(total, 365, days * 12) };
  }
  // Too little history: fall back to the budget, less the bills those categories already cover.
  const billByCat = new Map<string, number>();
  for (const b of data.bills) if (b.active && b.category_id) billByCat.set(b.category_id, (billByCat.get(b.category_id) ?? 0) + monthlyCents(b.amount_cents, b));
  const budgetByCat = new Map<string, number>();
  for (const b of budgetsFor(data, monthStart(today))) if (!essentialOnly || essential.has(b.category_id)) budgetByCat.set(b.category_id, (budgetByCat.get(b.category_id) ?? 0) + b.amount_cents);
  const monthly = sum([...budgetByCat].map(([c, v]) => Math.max(0, v - (billByCat.get(c) ?? 0))));
  return monthly ? { total: monthly * 12, days: 365, source: "budget", monthly } : { total: 0, days: 1, source: "none", monthly: 0 };
}

export type RunwayMode = "essential" | "lifestyle" | "custom";
export type RunwayOptions = { mode: RunwayMode; customMonthly?: number; income?: IncomeLevel | null; incomeFactorBp?: number };
export type BreakdownLine = { label: string; amount: number; note?: string };
export type Runway = { days: number; capped: boolean; depletionDate: ISODate | null; startingCash: number; floor: number; dailyPace: number; series: { date: ISODate; balance: number }[]; breakdown: BreakdownLine[]; assumptions: string[]; warnings: string[] };
export const RUNWAY_CAP = 1825;

/** Day-by-day simulation: bills on their due dates, average day-to-day spending spread evenly, until cash falls below the reserve. */
export function runway(data: FinanceData, today: ISODate, o: RunwayOptions): Runway {
  const hh = data.households[0], b = balances(data), floor = hh?.minimum_reserve_cents ?? 0;
  const cards = hh?.reserve_card_balances ? b.cards : 0;
  const startingCash = b.liquid - cards;
  const end = addDays(today, RUNWAY_CAP);
  const custom = o.mode === "custom";
  const avg: DailyAverage = custom ? { total: (o.customMonthly ?? 0) * 12, days: 365, source: "history", monthly: o.customMonthly ?? 0 } : variableSpending(data, today, o.mode === "essential");
  const bills = custom ? [] : obligations(data, today, end, { essentialOnly: o.mode === "essential" });
  const inc = o.income ? expectedIncome(data, addDays(today, 1), end, o.income).map((i) => ({ ...i, amount: mulDiv(i.amount, o.incomeFactorBp ?? 10000, 10000) })) : [];
  const delta = new Map<ISODate, number>();
  for (const x of bills) delta.set(x.date, (delta.get(x.date) ?? 0) - x.amount);
  for (const x of inc) delta.set(x.date, (delta.get(x.date) ?? 0) + x.amount);
  let bal = startingCash, days = RUNWAY_CAP, capped = true, spentSoFar = 0;
  const series: Runway["series"] = [{ date: today, balance: bal }];
  if (bal < floor) { days = 0; capped = false; }
  else for (let d = 0; d < RUNWAY_CAP; d++) {
    const date = addDays(today, d);
    const cum = mulDiv(avg.total, d + 1, avg.days); // cumulative rounding: no drift over years
    bal += (delta.get(date) ?? 0) - (cum - spentSoFar);
    spentSoFar = cum;
    if (bal < floor) { series.push({ date, balance: Math.max(bal, floor) }); days = d; capped = false; break; }
    if (d && d % 7 === 0) series.push({ date, balance: bal });
  }
  const horizon = Math.min(Math.max(days, 30), 365), window = addDays(today, horizon);
  const billMonthly = Math.round((sum(bills.filter((x) => x.date <= window).map((x) => x.amount)) / horizon) * (365 / 12));
  const dailyPace = Math.round(((avg.monthly + billMonthly) * 12) / 365);
  const warnings: string[] = [];
  if (!b.accounts.some((a) => ["checking", "savings", "cash"].includes(a.type))) warnings.push("No cash accounts yet, so there is nothing to measure.");
  if (!custom && avg.source === "none") warnings.push("No spending history or budget yet, so only bills are counted. The real number is lower.");
  if (!custom && avg.source === "budget") warnings.push("Less than two weeks of transactions, so your budget stands in for day-to-day spending.");
  if (!custom && avg.source === "history" && avg.days < 60) warnings.push(`Based on only ${avg.days} days of transactions.`);
  const stale = data.accounts.filter((a) => a.source === "plaid" && diffDays(a.balance_as_of.slice(0, 10), today) > 3);
  if (stale.length) warnings.push(`${stale.length} bank balance${stale.length > 1 ? "s are" : " is"} more than 3 days old.`);
  return {
    days, capped, depletionDate: capped ? null : addDays(today, days), startingCash, floor, dailyPace, series,
    breakdown: [
      { label: "Checking and cash", amount: b.spending },
      { label: "Savings you can reach", amount: b.liquidSavings, note: b.restricted ? "Restricted accounts are left out" : undefined },
      ...(cards ? [{ label: "Credit card balances already owed", amount: -cards }] : []),
      ...(floor ? [{ label: "Minimum reserve you never want to touch", amount: -floor }] : []),
      ...(custom ? [] : [{ label: "Bills and debt payments, per month", amount: -billMonthly }]),
      { label: custom ? "Your custom monthly spending" : o.mode === "essential" ? "Everyday essentials, per month" : "Everyday spending, per month", amount: -avg.monthly },
    ],
    assumptions: [
      o.income ? `Counts ${o.income} future income on its scheduled dates${o.incomeFactorBp && o.incomeFactorBp !== 10000 ? ` at ${o.incomeFactorBp / 100}%` : ""}.` : "No new income arrives, including deposits that are still pending.",
      custom ? "Your custom amount replaces both bills and everyday spending." : "Bills leave on their due dates. Payments already in your transactions are kept out of the everyday average, so nothing is counted twice.",
      "Goal contributions stop, and business and restricted accounts are not used.",
      ...(cards ? ["Card balances are paid from cash today, so bills that pay those cards are not counted again."] : []),
    ], warnings,
  };
}

export type SafePeriod = "payday" | "week" | "two_weeks" | "month";
export type SafeToSpend = { total: number; perDay: number; perWeek: number; days: number; end: ISODate; shortfall: number; breakdown: BreakdownLine[]; assumptions: string[] };
/** Cash you can spend now without missing a bill, a reserve or planned savings. Expected income is never included. */
export function safeToSpend(data: FinanceData, today: ISODate, period: SafePeriod): SafeToSpend {
  const hh = data.households[0], b = balances(data);
  // Look at least a week ahead. The day before a payday, "until payday" would ignore the rent due the day after it.
  const soon = nextPayday(data, today), payday = nextPayday(data, today, 7) ?? soon, eom = addDays(addMonths(monthStart(today), 1), -1);
  const end = period === "week" ? addDays(today, 6) : period === "two_weeks" ? addDays(today, 13) : period === "month" || !payday ? (diffDays(today, eom) < 6 ? addDays(addMonths(monthStart(today), 2), -1) : eom) : addDays(payday.date, -1);
  const days = Math.max(1, diffDays(today, end) + 1);
  const due = sum(obligations(data, today, end).map((x) => x.amount));
  const cards = hh?.reserve_card_balances ? b.cards : 0;
  // Goal money sitting in a spending account is spoken for; money in savings was never in "available" to begin with.
  const spendIds = new Set(b.accounts.filter((a) => (a.type === "checking" || a.type === "cash") && !a.is_restricted).map((a) => a.id));
  const goals = new Map(data.financial_goals.filter((g) => g.status !== "archived" && !g.is_informational).map((g) => [g.id, g]));
  const earmarks = data.goal_allocations.filter((a) => spendIds.has(a.account_id) && goals.has(a.goal_id));
  const emergencyEarmark = sum(earmarks.filter((a) => goals.get(a.goal_id)!.category === "emergency").map((a) => a.amount_cents));
  const otherEarmark = sum(earmarks.map((a) => a.amount_cents)) - emergencyEarmark;
  const target = (hh?.emergency_reserve_cents ?? 0) + (hh?.minimum_reserve_cents ?? 0);
  const reserve = Math.max(0, target - b.savings, emergencyEarmark);
  const savings = unfundedSavings(data, today, end);
  const raw = b.spending - due - cards - reserve - otherEarmark - savings;
  const total = Math.max(0, raw);
  return {
    total, perDay: Math.floor(total / days), perWeek: Math.floor((total * Math.min(7, days)) / days), days, end, shortfall: Math.max(0, -raw),
    breakdown: [
      { label: "Checking and cash", amount: b.spending },
      { label: "Bills and debt payments due", amount: -due },
      ...(cards ? [{ label: "Credit card balances", amount: -cards }] : []),
      { label: "Reserves", amount: -reserve, note: target && !reserve ? "Already covered by your savings accounts" : undefined },
      ...(otherEarmark ? [{ label: "Goal money kept in checking", amount: -otherEarmark }] : []),
      { label: "Planned savings not yet set aside", amount: -savings },
    ],
    assumptions: ["Savings, restricted and business accounts are not counted as spendable.", "Expected and pending income is not counted until it lands.", period === "payday" && payday ? `Runs until the day before ${payday.label} is expected${soon && soon.date < payday.date ? `. ${soon.label} is due sooner, but this always looks at least a week ahead` : ""}.` : "Runs through the last day of the period."],
  };
}

/** Month-end cash for each scenario, starting from today's liquid cash. */
export function cashForecast(data: FinanceData, today: ISODate, months = 6) {
  const b = balances(data), cards = data.households[0]?.reserve_card_balances ? b.cards : 0;
  const end = addDays(addMonths(monthStart(today), months), -1);
  const avg = variableSpending(data, today), bills = obligations(data, today, end);
  return (["conservative", "expected", "high"] as const).map((l) => {
    const inc = expectedIncome(data, addDays(today, 1), end, l);
    const points = [{ date: today, balance: b.liquid - cards }];
    for (let i = 1; i <= months; i++) {
      const d = addDays(addMonths(monthStart(today), i), -1);
      points.push({ date: d, balance: b.liquid - cards + sum(inc.filter((x) => x.date <= d).map((x) => x.amount)) - sum(bills.filter((x) => x.date <= d).map((x) => x.amount)) - mulDiv(avg.total, diffDays(today, d) + 1, avg.days) });
    }
    return { level: l, points };
  });
}
/** Expected income over a window, for "what if income drops" questions. */
export const sum30 = (data: FinanceData, today: ISODate, end: ISODate) => sum(expectedIncome(data, addDays(today, 1), end, "expected").map((i) => i.amount));

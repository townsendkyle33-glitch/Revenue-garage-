import { addMonths, type ISODate } from "../dates";
import { mulDiv, sum } from "../money";
import type { FinanceData, Liability } from "../types";

export type NetWorth = { cash: number; savings: number; investments: number; otherAssets: number; liabilities: number; assets: number; net: number; businessCash: number };
/** Assets less debts. Business accounts are reported alongside, never inside. */
export function netWorth(data: FinanceData): NetWorth {
  const a = data.accounts.filter((x) => x.include_in_household && x.classification !== "business");
  const of = (...t: string[]) => sum(a.filter((x) => t.includes(x.type)).map((x) => x.current_balance_cents));
  const cash = of("checking", "cash"), savings = of("savings"), investments = of("investment") + sum(data.assets.filter((x) => x.type === "investment").map((x) => x.value_cents));
  const otherAssets = of("other") + sum(data.assets.filter((x) => x.type !== "investment").map((x) => x.value_cents));
  const ids = new Set(data.accounts.map((x) => x.id));
  const liabilities = of("credit", "loan") + sum(data.liabilities.filter((l) => !l.account_id || !ids.has(l.account_id)).map((l) => l.balance_cents));
  const assets = cash + savings + investments + otherAssets;
  return { cash, savings, investments, otherAssets, liabilities, assets, net: assets - liabilities, businessCash: sum(data.accounts.filter((x) => x.classification === "business").map((x) => (x.type === "credit" || x.type === "loan" ? -x.current_balance_cents : x.current_balance_cents))) };
}

export type Debt = { id: string; name: string; balance: number; aprBp: number; minimum: number; extra: number };
export const debtBalance = (data: FinanceData, l: Liability) => data.accounts.find((a) => a.id === l.account_id)?.current_balance_cents ?? l.balance_cents;
export const debtsOf = (data: FinanceData): Debt[] => data.liabilities.map((l) => ({ id: l.id, name: l.name, balance: Math.max(0, debtBalance(data, l)), aprBp: l.apr_bp, minimum: l.minimum_payment_cents, extra: l.extra_payment_cents })).filter((d) => d.balance > 0);

export type Payoff = { months: number | null; date: ISODate | null; interest: number };
/** One debt at its minimum plus extra. null = the payment does not cover the interest. */
export function payoff(d: Debt, today: ISODate): Payoff {
  let bal = d.balance, interest = 0;
  for (let m = 1; m <= 720; m++) {
    const i = mulDiv(bal, d.aprBp, 120000), pay = d.minimum + d.extra;
    if (pay <= i) return { months: null, date: null, interest: 0 };
    interest += i; bal = bal + i - Math.min(pay, bal + i);
    if (bal === 0) return { months: m, date: addMonths(today, m), interest };
  }
  return { months: null, date: null, interest: 0 };
}
export type Strategy = "minimum" | "snowball" | "avalanche";
export type Plan = { strategy: Strategy; months: number | null; date: ISODate | null; interest: number; order: { id: string; name: string; months: number }[]; series: { date: ISODate; balance: number }[] };
/** All debts together. Snowball and avalanche keep the total payment constant, rolling each finished debt's payment into the next. */
export function payoffPlan(debts: Debt[], extra: number, strategy: Strategy, today: ISODate): Plan {
  const ds = debts.map((d) => ({ ...d })), budget = sum(ds.map((d) => d.minimum)) + extra;
  const order: Plan["order"] = [], series: Plan["series"] = [{ date: today, balance: sum(ds.map((d) => d.balance)) }];
  let interest = 0;
  for (let m = 1; m <= 720; m++) {
    const before = sum(ds.map((d) => d.balance));
    if (before === 0) return { strategy, months: m - 1, date: addMonths(today, m - 1), interest, order, series };
    for (const d of ds) { const i = mulDiv(d.balance, d.aprBp, 120000); d.balance += i; interest += i; }
    let pool = strategy === "minimum" ? 0 : budget;
    for (const d of ds) { const p = Math.min(d.minimum, d.balance); d.balance -= p; pool -= p; }
    if (strategy !== "minimum") {
      const q = ds.filter((d) => d.balance > 0).sort((a, b) => (strategy === "snowball" ? a.balance - b.balance || b.aprBp - a.aprBp : b.aprBp - a.aprBp || a.balance - b.balance));
      for (const d of q) { if (pool <= 0) break; const p = Math.min(pool, d.balance); d.balance -= p; pool -= p; }
    }
    for (const d of ds) if (d.balance === 0 && !order.some((x) => x.id === d.id)) order.push({ id: d.id, name: d.name, months: m });
    const now = sum(ds.map((d) => d.balance));
    series.push({ date: addMonths(today, m), balance: now });
    if (now >= before && m > 1 && strategy === "minimum" && now > 0 && ds.filter((d) => d.balance > 0).every((d) => mulDiv(d.balance, d.aprBp, 120000) >= d.minimum)) break;
    if (now >= before && strategy !== "minimum") break;
  }
  const done = sum(ds.map((d) => d.balance)) === 0;
  return done ? { strategy, months: series.length - 1, date: series.at(-1)!.date, interest, order, series } : { strategy, months: null, date: null, interest: 0, order, series };
}

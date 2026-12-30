import { describe, expect, it } from "vitest";
import * as E from "@/lib/engine";
import { addDays } from "@/lib/dates";
import { sum } from "@/lib/money";
import { $, make } from "./fixtures";
const T = "2027-03-10";

describe("ledger", () => {
  const accounts = [{ id: "chk" }, { id: "sav", type: "savings" as const }, { id: "card", type: "credit" as const }, { id: "biz", classification: "business" as const, current_balance_cents: $(90000) }];
  it("ignores transfers and card payments, and nets refunds", () => {
    const d = make({ accounts, transactions: [
      { account_id: "chk", date: T, amount_cents: $(5000), kind: "income" },
      { account_id: "chk", date: T, amount_cents: -$(1000), kind: "transfer" }, { account_id: "sav", date: T, amount_cents: $(1000), kind: "transfer" },
      { account_id: "card", date: T, amount_cents: -$(200) }, { account_id: "card", date: T, amount_cents: $(50), kind: "refund" }, { account_id: "chk", date: T, amount_cents: $(25), kind: "reimbursement" },
      { account_id: "chk", date: T, amount_cents: -$(200), kind: "card_payment" }, { account_id: "card", date: T, amount_cents: $(200), kind: "card_payment" },
    ] });
    expect(E.cashFlow(d, "2027-03-01", "2027-03-31")).toMatchObject({ income: $(5000), expenses: $(125), net: $(4875) });
  });
  it("keeps business money out until it is distributed", () => {
    const d = make({ accounts, transactions: [
      { account_id: "biz", date: T, amount_cents: $(40000), kind: "income", classification: "business" }, { account_id: "biz", date: T, amount_cents: -$(3000), classification: "business" },
      { account_id: "biz", date: T, amount_cents: -$(6000), kind: "distribution", classification: "business" }, { account_id: "chk", date: T, amount_cents: $(6000), kind: "distribution" },
    ] });
    expect(E.cashFlow(d, "2027-03-01", "2027-03-31")).toMatchObject({ income: $(6000), expenses: 0 });
    expect(E.cashFlow(d, "2027-03-01", "2027-03-31", { type: "business" })).toMatchObject({ income: $(40000), expenses: $(3000) });
    expect(E.balances(d).liquid).toBe(0);
    expect(E.netWorth(d)).toMatchObject({ net: 0, businessCash: $(90000) });
  });
  it("never counts pending income as received", () => { const d = make({ transactions: [{ date: T, amount_cents: $(900), kind: "income", status: "pending" }] }); expect(E.cashFlow(d, T, T)).toMatchObject({ income: 0, pendingIncome: $(900) }); });
  it("assigns split parts to their own categories", () => {
    const d = make({ transactions: [{ id: "t", date: T, amount_cents: -$(100), category_id: "x" }], transaction_splits: [{ transaction_id: "t", category_id: "g", amount_cents: -$(70) }, { transaction_id: "t", category_id: "p", amount_cents: -$(30) }] });
    expect(Object.fromEntries(E.spendingByCategory(d, T, T))).toEqual({ g: $(70), p: $(30) });
  });
  it("filters by person and joint", () => {
    const d = make({ accounts: [{ id: "k", owner_id: "a", current_balance_cents: 100 }, { id: "l", owner_id: "b", current_balance_cents: 200 }, { id: "j", owner_id: null, classification: "joint", current_balance_cents: 400 }] });
    expect(E.balances(d).liquid).toBe(700); expect(E.balances(d, { type: "member", userId: "b" }).liquid).toBe(200); expect(E.balances(d, { type: "joint" }).liquid).toBe(400);
  });
  it("pairs transfers, card payments and owner distributions, once each", () => {
    const d = make({ accounts, transactions: [
      { id: "o1", account_id: "chk", date: T, amount_cents: -$(500), merchant: "Transfer to Savings" }, { id: "i1", account_id: "sav", date: "2027-03-11", amount_cents: $(500), merchant: "Deposit", kind: "income" },
      { id: "i2", account_id: "sav", date: "2027-03-11", amount_cents: $(500), merchant: "Transfer" },
      { id: "o3", account_id: "biz", date: T, amount_cents: -$(2000), merchant: "Owner draw" }, { id: "i3", account_id: "chk", date: T, amount_cents: $(2000), merchant: "Deposit" },
    ] });
    const p = E.findTransfers(d);
    expect(p).toHaveLength(2); expect(p.find((x) => x.a.id === "o3")).toMatchObject({ distribution: true, confident: true });
  });
  it("does not apply a coincidental match on its own, and never pairs card refunds with purchases", () => {
    const d = make({ accounts, transactions: [{ account_id: "chk", date: T, amount_cents: -$(80), merchant: "Vet" }, { account_id: "sav", date: T, amount_cents: $(80), merchant: "Gift" }, { account_id: "chk", date: T, amount_cents: -$(33), merchant: "Target" }, { account_id: "card", date: T, amount_cents: $(33), merchant: "Amazon" }] });
    const p = E.findTransfers(d); expect(p).toHaveLength(1); expect(p[0].confident).toBe(false);
  });
});

describe("bills", () => {
  const bill = { id: "rent", name: "Rent", amount_cents: $(1900), anchor_date: "2027-01-01" };
  it("merges paid history with the schedule and keeps the amount that was paid", () => {
    const d = make({ bills: [{ ...bill, amount_cents: $(2000) }], bill_occurrences: [{ id: "o", bill_id: "rent", due_date: "2027-02-01", amount_cents: $(1900), status: "paid" }], bill_payments: [{ occurrence_id: "o", amount_cents: $(1900), paid_on: "2027-02-01" }] });
    const o = E.billOccurrences(d, "2027-02-01", "2027-04-30", T);
    expect(o.map((x) => [x.due, x.status, x.amount])).toEqual([["2027-02-01", "paid", $(1900)], ["2027-03-01", "overdue", $(2000)], ["2027-04-01", "due", $(2000)]]);
  });
  it("matches a payment to the right bill, once", () => {
    const d = make({ bills: [{ ...bill, anchor_date: "2027-03-09" }, { id: "net", name: "Verizon Internet", amount_cents: $(60), anchor_date: "2027-03-12" }], transactions: [{ id: "t1", date: "2027-03-10", amount_cents: -$(60), merchant: "VERIZON*FIOS 8829" }, { id: "t2", date: "2027-03-09", amount_cents: -$(1900), merchant: "ZELLE RENT" }, { id: "t3", date: T, amount_cents: -$(60), merchant: "Shell" }] });
    const m = E.suggestBillMatches(d, T);
    expect(m.map((x) => [x.billId, x.txn.id]).sort()).toEqual([["net", "t1"], ["rent", "t2"]]);
  });
});

describe("budget", () => {
  const seed = (tx: object[], b: object = {}) => make({ categories: [{ id: "g", name: "Groceries" }], budget_periods: [{ id: "p3", month: "2027-03-01" }, { id: "p2", month: "2027-02-01" }], budgets: [{ period_id: "p3", category_id: "g", amount_cents: $(500), ...b }, { period_id: "p2", category_id: "g", amount_cents: $(400), ...b }], transactions: tx });
  it("reports pace, allowance and projection", () => {
    const [v] = E.budgetViews(seed([{ date: "2027-03-04", amount_cents: -$(100), category_id: "g" }]), "2027-03-01", T);
    expect(v).toMatchObject({ spent: $(100), remaining: $(400), percent: 20, daysLeft: 22, status: "on_pace", projected: $(310) }); expect(v.perDay).toBe(Math.floor(40000 / 22));
  });
  it("flags at-risk and over", () => {
    expect(E.budgetViews(seed([{ date: "2027-03-04", amount_cents: -$(200), category_id: "g" }]), "2027-03-01", T)[0].status).toBe("at_risk");
    expect(E.budgetViews(seed([{ date: "2027-03-04", amount_cents: -$(501), category_id: "g" }]), "2027-03-01", T)[0]).toMatchObject({ status: "over", perDay: 0 });
  });
  it("rolls over only unused money, only when asked", () => {
    const feb = { date: "2027-02-10", amount_cents: -$(250), category_id: "g" };
    expect(E.budgetViews(seed([feb], { rollover: true }), "2027-03-01", T)[0].limit).toBe($(650));
    expect(E.budgetViews(seed([feb]), "2027-03-01", T)[0].limit).toBe($(500));
    expect(E.budgetViews(seed([{ ...feb, amount_cents: -$(900) }], { rollover: true }), "2027-03-01", T)[0].limit).toBe($(500));
  });
  it("does not extrapolate a fixed bill", () => {
    const d = make({ categories: [{ id: "h", name: "Housing" }], bills: [{ id: "r", name: "Rent", amount_cents: $(1900), anchor_date: "2027-01-01", category_id: "h" }], budget_periods: [{ id: "p", month: "2027-03-01" }], budgets: [{ period_id: "p", category_id: "h", amount_cents: $(1900) }], transactions: [{ date: "2027-03-01", amount_cents: -$(1900), merchant: "Rent", category_id: "h" }], bill_occurrences: [{ id: "o", bill_id: "r", due_date: "2027-03-01", amount_cents: $(1900), status: "paid" }] });
    expect(E.budgetViews(d, "2027-03-01", T)[0]).toMatchObject({ projected: $(1900), status: "on_pace" });
  });
  it("separates personal allowances from the shared budget", () => {
    const d = make({ categories: [{ id: "s", name: "Shopping" }], budget_periods: [{ id: "p", month: "2027-03-01" }], budgets: [{ period_id: "p", category_id: "s", amount_cents: $(300) }, { period_id: "p", category_id: "s", amount_cents: $(100), owner_id: "b" }], transactions: [{ date: T, amount_cents: -$(40), category_id: "s", owner_id: "a" }, { date: T, amount_cents: -$(60), category_id: "s", owner_id: "b" }] });
    const v = E.budgetViews(d, "2027-03-01", T); expect(v.find((x) => !x.budget.owner_id)!.spent).toBe($(40)); expect(v.find((x) => x.budget.owner_id)!.spent).toBe($(60));
  });
});

describe("goals", () => {
  it("matches the brief: $65,000 target, $15,000 saved, $4,000 + $1,000 a month = 10 months", () => {
    const r = E.simulateGoal({ saved: $(15000), target: $(65000), oneTime: 0, monthly: [{ id: "a", amount: $(4000) }, { id: "b", amount: $(1000) }], targetDate: null }, "2027-01-01");
    expect(r.projection).toEqual({ months: 10, date: "2027-11-01" }); expect(r.points.at(-1)!.value).toBe($(65000));
  });
  it("handles zero contributions, finished goals and past deadlines", () => {
    expect(E.projectCompletion(0, 100, 0, T)).toEqual({ months: null, date: null }); expect(E.projectCompletion(200, 100, 0, T).months).toBe(0);
    expect(E.requiredRates(5000, T, "2027-01-01")).toEqual({ monthly: 5000, weekly: 5000 }); expect(E.requiredRates(1200, "2027-01-01", "2028-01-01").monthly).toBe(100);
  });
  it("computes saved from the ledger, including reversals, and says what would catch up", () => {
    const d = make({ financial_goals: [{ id: "g", target_cents: $(1200), target_date: "2027-09-10" }], goal_plans: [{ goal_id: "g", user_id: "a", amount_cents: $(100) }], goal_contributions: [{ goal_id: "g", amount_cents: $(300) }, { goal_id: "g", amount_cents: $(50) }, { goal_id: "g", amount_cents: -$(50) }] });
    expect(E.goalViews(d, T)[0]).toMatchObject({ saved: $(300), percent: 25, pace: "behind", requiredMonthly: $(150), extraMonthly: $(50) });
  });
});

describe("runway and safe to spend", () => {
  it("counts whole days until cash is gone", () => {
    const d = make({ accounts: [{ current_balance_cents: $(1000) }] });
    expect(E.runway(d, T, { mode: "custom", customMonthly: mul(100) }).days).toBe(10);
    function mul(perDay: number) { return Math.round((perDay * 100 * 365) / 12); }
  });
  it("does not count a bill twice when its payment is also in the transactions", () => {
    const tx = Array.from({ length: 3 }, (_, i) => ({ date: `2027-0${i + 1}-01`, amount_cents: -$(900), merchant: "Oakwood Rent", category_id: "h" }));
    const daily = Array.from({ length: 90 }, (_, i) => ({ date: addDays(T, -i), amount_cents: -$(10), merchant: "Cafe", category_id: "h" }));
    const d = make({ accounts: [{ current_balance_cents: $(5000) }], categories: [{ id: "h" }], bills: [{ name: "Oakwood Rent", amount_cents: $(900), anchor_date: "2027-04-01" }], transactions: [...tx, ...daily] });
    expect(E.variableSpending(d, T)).toMatchObject({ total: $(900), days: 90 });
    const r = E.runway(d, T, { mode: "lifestyle" });
    let bal = $(5000), day = 0; for (; ; day++) { const dt = addDays(T, day); if (dt.endsWith("-01")) bal -= $(900); bal -= $(10); if (bal < 0) break; }
    expect(r.days).toBe(day); expect(r.depletionDate).toBe(addDays(T, day));
  });
  it("extends with income and shrinks with an income cut", () => {
    const d = make({ accounts: [{ current_balance_cents: $(3000) }], income_sources: [{ frequency: "monthly", anchor_date: "2027-01-15", conservative_cents: $(500), expected_cents: $(1500), high_cents: $(9000) }] });
    const o = { mode: "custom" as const, customMonthly: $(2000) }, no = E.runway(d, T, o).days, exp = E.runway(d, T, { ...o, income: "expected" }), cut = E.runway(d, T, { ...o, income: "expected", incomeFactorBp: 7000 }).days;
    expect(no).toBeLessThan(cut); expect(cut).toBeLessThan(exp.days); expect(E.runway(d, T, { ...o, income: "high" }).capped).toBe(true);
  });
  it("survives empty, negative and below-reserve households", () => {
    expect(E.runway(make({}), T, { mode: "lifestyle" })).toMatchObject({ capped: true }); expect(E.runway(make({}), T, { mode: "lifestyle" }).warnings.length).toBeGreaterThan(0);
    expect(E.runway(make({ accounts: [{ current_balance_cents: -$(50) }] }), T, { mode: "essential" })).toMatchObject({ days: 0, capped: false });
    expect(E.runway(make({ accounts: [{ current_balance_cents: $(50) }], households: [{ minimum_reserve_cents: $(100) }] }), T, { mode: "essential" }).days).toBe(0);
    expect(E.safeToSpend(make({}), T, "week")).toMatchObject({ total: 0, shortfall: 0 });
  });
  it("safe to spend adds up exactly to its breakdown", () => {
    const d = make({ households: [{ emergency_reserve_cents: $(1000) }], accounts: [{ id: "c", current_balance_cents: $(4000) }, { type: "savings", current_balance_cents: $(700) }, { type: "credit", current_balance_cents: $(250) }, { classification: "business", current_balance_cents: $(50000) }, { type: "savings", is_restricted: true, current_balance_cents: $(100) }],
      bills: [{ name: "Net", amount_cents: $(60), anchor_date: "2027-03-12" }], financial_goals: [{ id: "g", target_cents: $(9000) }], goal_plans: [{ goal_id: "g", user_id: "a", amount_cents: $(400) }], goal_contributions: [{ goal_id: "g", amount_cents: $(150), contributed_on: "2027-03-02" }] });
    const s = E.safeToSpend(d, T, "week");
    // 4000 - 60 bill - 250 card - (1000 - 800 already in savings) - (400 - 150 already contributed)
    expect(s.total).toBe($(3240)); expect(sum(s.breakdown.map((x) => x.amount))).toBe(s.total); expect(s.perDay).toBe(Math.floor(324000 / 7));
  });
  it("does not subtract the reserve again when savings already cover it", () => { const d = make({ households: [{ emergency_reserve_cents: $(1000) }], accounts: [{ current_balance_cents: $(500) }, { type: "savings", current_balance_cents: $(5000) }] }); expect(E.safeToSpend(d, T, "week").total).toBe($(500)); });
  it("does not charge a card balance and the bill that pays it", () => { const d = make({ accounts: [{ current_balance_cents: $(1000) }, { id: "cc", type: "credit", current_balance_cents: $(300) }], bills: [{ name: "Visa", amount_cents: $(300), anchor_date: "2027-03-12", pays_account_id: "cc" }] }); expect(E.safeToSpend(d, T, "week").total).toBe($(700)); });
});

describe("debt and net worth", () => {
  const debts = [{ id: "big", name: "Big", balance: $(8000), aprBp: 2499, minimum: $(200), extra: 0 }, { id: "small", name: "Small", balance: $(900), aprBp: 500, minimum: $(50), extra: 0 }];
  it("orders snowball by balance and avalanche by rate; avalanche never costs more", () => {
    const s = E.payoffPlan(debts, $(300), "snowball", T), a = E.payoffPlan(debts, $(300), "avalanche", T), m = E.payoffPlan(debts, 0, "minimum", T);
    expect(s.order[0].id).toBe("small"); expect(a.interest).toBeLessThanOrEqual(s.interest); expect(a.months!).toBeLessThan(m.months!); expect(s.series.at(-1)!.balance).toBe(0);
  });
  it("computes simple cases exactly", () => { expect(E.payoff({ id: "", name: "", balance: $(1000), aprBp: 0, minimum: $(100), extra: 0 }, T)).toMatchObject({ months: 10, interest: 0 }); expect(E.payoff({ id: "", name: "", balance: $(1000), aprBp: 1200, minimum: $(1010), extra: 0 }, T)).toMatchObject({ months: 1, interest: $(10) }); });
  it("says so when a payment never covers the interest", () => { expect(E.payoff({ id: "", name: "", balance: $(10000), aprBp: 2400, minimum: $(200), extra: 0 }, T).months).toBeNull(); expect(E.payoffPlan([{ id: "x", name: "x", balance: $(10000), aprBp: 2400, minimum: $(150), extra: 0 }], 0, "avalanche", T).months).toBeNull(); });
  it("does not count a debt twice when it is linked to an account", () => { const d = make({ accounts: [{ current_balance_cents: $(1000) }, { id: "cc", type: "credit", current_balance_cents: $(300) }], liabilities: [{ account_id: "cc", balance_cents: $(300) }, { balance_cents: $(100) }], assets: [{ type: "vehicle", value_cents: $(5000) }] }); expect(E.netWorth(d)).toMatchObject({ liabilities: $(400), net: $(5600) }); });
});

describe("insights", () => {
  it("detects steady repeating charges only", () => {
    const m = (merchant: string, dates: string[], amts: number[]) => dates.map((date, i) => ({ merchant, date, amount_cents: -$(amts[i]) }));
    const d = make({ transactions: [...m("NETFLIX.COM 123", ["2027-01-05", "2027-02-05", "2027-03-05"], [15.49, 15.49, 15.49]), ...m("Kroger", ["2027-01-05", "2027-02-04", "2027-03-05"], [80, 140, 20]), ...m("Old Gym", ["2026-08-01", "2026-09-01", "2026-10-01"], [30, 30, 30])] });
    expect(E.detectSubscriptions(d, T).map((x) => [x.key, x.frequency, x.next])).toEqual([["netflix", "monthly", "2027-04-05"]]);
  });
  it("suggests an allocation that adds up", () => {
    const d = make({ transactions: [{ id: "t", date: T, amount_cents: 1000001, kind: "income", income_type: "commission" }], income_allocation_rules: [{ bucket: "taxes", percent_bp: 3000, income_type: null, sort: 1, active: true }, { bucket: "savings", percent_bp: 2000, income_type: null, sort: 2, active: true }] });
    const a = E.suggestAllocation(d, d.transactions[0]); expect(sum(a.lines.map((l) => l.amount)) + a.unassigned).toBe(1000001);
  });
  it("only says covered when it is", () => {
    const bills = [{ name: "Internet", amount_cents: $(60), anchor_date: "2027-03-12" }];
    expect(E.verdicts(make({ accounts: [{ current_balance_cents: $(500) }], bills }), T).some((s) => /You're covered/.test(s.text))).toBe(true);
    const bad = E.verdicts(make({ accounts: [{ current_balance_cents: $(20) }], bills }), T); expect(bad.some((s) => /covered/.test(s.text))).toBe(false); expect(bad[0].tone).toBe("bad");
  });
  it("builds a report with a prior-period comparison", () => {
    const d = make({ accounts: [{ id: "c", current_balance_cents: $(100) }], transactions: [{ account_id: "c", date: "2027-02-10", amount_cents: $(1000), kind: "income" }, { account_id: "c", date: "2027-02-11", amount_cents: -$(400) }, { account_id: "c", date: "2027-01-11", amount_cents: -$(100) }] });
    expect(E.lastPeriod("monthly", T)).toEqual(["2027-02-01", "2027-02-28"]); expect(E.lastPeriod("weekly", T)).toEqual(["2027-02-28", "2027-03-06"]);
    expect(E.buildReport(d, "monthly", "2027-02-01", "2027-02-28", T)).toMatchObject({ income: $(1000), expenses: $(400), net: $(600), previous: { expenses: $(100), hasData: true } });
  });
});

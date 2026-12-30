import { fmtDay, fmtDayYear, monthStart } from "../dates";
import * as E from "../engine";
import { money, parseMoney, sum } from "../money";
import { afford, bills, budgets, compareMonths, goals, overview, periodRange, runwayFact, spending, subscriptions, type Ctx, type Period, type Source } from "./facts";

export type Reply = { text: string; sources: Source[] };
const ALIASES: [RegExp, string][] = [[/eat(ing)? out|dining|restaurant|takeout/i, "Restaurants"], [/grocer|food shop/i, "Groceries"], [/\bgas\b|fuel|charging/i, "Fuel and charging"], [/rent\b|mortgage|housing/i, "Housing"]];
const amountIn = (q: string) => { const m = /\$\s?([\d,]+(?:\.\d{1,2})?)\s*(k)?/i.exec(q) ?? /\b([\d,]{3,}(?:\.\d{1,2})?)\s*(k)?\b/i.exec(q); if (!m) return null; const c = parseMoney(m[1]); return c === null ? null : m[2] ? c * 1000 : c; };
const periodIn = (q: string): Period => (/last month/i.test(q) ? "last_month" : /90 days|three months|quarter/i.test(q) ? "last_90_days" : /this year|year to date/i.test(q) ? "this_year" : /30 days/i.test(q) ? "last_30_days" : "this_month");

/** Answers common questions with no AI involved: recognise the question, run the calculation, state the result. */
export function answer(q: string, c: Ctx): Reply {
  const { data, today } = c, cat = data.categories.find((x) => q.toLowerCase().includes(x.name.toLowerCase()))?.name ?? ALIASES.find(([r]) => r.test(q))?.[1];
  const drop = /(\d{1,2})\s?%/.exec(q);
  if (drop && /income|pay|salary|earn/i.test(q) && /drop|fall|less|lose|cut|down/i.test(q)) {
    const p = +drop[1], full = E.runway(data, today, { mode: "lifestyle", income: "expected" }), cut = E.runway(data, today, { mode: "lifestyle", income: "expected", incomeFactorBp: (100 - p) * 100 });
    const d = (r: E.Runway) => (r.capped ? "more than five years" : `${r.days} days, until ${fmtDayYear(r.depletionDate!)}`);
    return { text: `With expected income, your cash lasts ${d(full)}. If income fell ${p}%, it would last ${d(cut)}.\n\nThat keeps spending as it is now, about ${money(full.dailyPace)} a day including bills.`, sources: [runwayFact(c, "lifestyle", "expected", p).source] };
  }
  if (/subscription/i.test(q)) {
    const f = subscriptions(c).data as { active_monthly_total: string; active_yearly_total: string; rows: { name: string; status: string; per_month: string; per_year: string }[] }, top = f.rows.filter((r) => r.status === "active").slice(0, 5);
    return { text: top.length ? `Active subscriptions cost ${f.active_monthly_total} a month, ${f.active_yearly_total} a year. The biggest:\n\n${top.map((r) => `• ${r.name}: ${r.per_month} a month (${r.per_year} a year)`).join("\n")}` : "You have no active subscriptions recorded yet.", sources: [subscriptions(c).source] };
  }
  const named = data.financial_goals.map((g) => ({ g, hits: g.name.toLowerCase().split(/\W+/).filter((w) => w.length > 3 && q.toLowerCase().includes(w)).length })).filter((x) => x.hits).sort((a, b) => b.hits - a.hits)[0]?.g;
  if (named || /goal|sav(e|ing) (each|per|a) (week|month)|on track/i.test(q)) {
    const vs = E.goalViews(data, today).filter((v) => (named ? v.goal.id === named.id : v.goal.status === "active"));
    if (!vs.length) return { text: "You don't have any active goals yet.", sources: [goals(c).source] };
    return { sources: [goals(c).source], text: vs.slice(0, 4).map((v) => {
      if (v.pace === "complete") return `${v.goal.name} is complete at ${money(v.saved)}.`;
      const need = v.requiredWeekly != null && v.goal.target_date ? ` Finishing by ${fmtDayYear(v.goal.target_date)} takes ${money(v.requiredWeekly)} a week, or ${money(v.requiredMonthly!)} a month.` : "";
      return `${v.goal.name}: ${money(v.saved)} of ${money(v.goal.target_cents)} saved. ${v.projection.date ? `At ${v.basis === "plan" ? "your planned" : "your recent"} pace it finishes around ${fmtDayYear(v.projection.date)}.` : "With no planned contributions, there's no finish date yet."}${need}`;
    }).join("\n\n") };
  }
  if (/afford|can we (buy|spend|take)|vacation/i.test(q)) {
    const cost = amountIn(q);
    if (!cost) return { text: "Tell me the amount, for example \"Can we afford a $2,000 vacation?\"", sources: [] };
    const a = E.affordability(data, today, cost);
    const head = a.verdict === "yes" ? `Yes. ${money(cost)} fits within the ${money(a.safeTotal)} that's safe to spend through ${fmtDay(a.safeUntil)}.` : a.verdict === "from_savings" ? `Only by using savings. ${money(a.safeTotal)} is safe to spend through ${fmtDay(a.safeUntil)}, so the other ${money(cost - a.safeTotal)} would come out of savings. Your emergency reserve and the next 30 days of bills would still be covered.` : `Not comfortably. ${money(a.safeTotal)} is safe to spend through ${fmtDay(a.safeUntil)}, and covering ${money(cost)} would cut into your reserve or upcoming bills.`;
    return { text: `${head}\n\n${a.runwayBefore === a.runwayAfter ? `Runway without income would still be ${a.runwayBefore} days, because a large bill due then ends it either way.` : `Runway without income would go from ${a.runwayBefore} to ${a.runwayAfter} days.`}${a.verdict !== "yes" && a.monthsToSave ? ` At your recent pace you could save it in about ${a.monthsToSave} month${a.monthsToSave > 1 ? "s" : ""}.` : ""}`, sources: [afford(c, cost).source] };
  }
  if (/increase|went up|higher|compare|more than last/i.test(q)) {
    const f = compareMonths(c).data as { basis: string; rows: { category: string; this_month: string; last_month: string; change: string; increased: boolean }[] }, up = f.rows.filter((r) => r.increased).slice(0, 5);
    return { text: up.length ? `${f.basis}:\n\n${up.map((r) => `• ${r.category}: up ${r.change}, from ${r.last_month} to ${r.this_month}`).join("\n")}` : `Nothing increased. ${f.basis}.`, sources: [compareMonths(c).source] };
  }
  if (/safe to spend|can (i|we) spend/i.test(q)) {
    const s = E.safeToSpend(data, today, "payday");
    return { text: `${money(s.total)} is safe to spend through ${fmtDayYear(s.end)}, about ${money(s.perDay)} a day.\n\n${s.breakdown.map((b) => `• ${b.label}: ${money(b.amount)}`).join("\n")}`, sources: [{ label: "Safe to spend", link: "/runway" }] };
  }
  if (/how long|runway|survive|broke|last us/i.test(q)) {
    const l = E.runway(data, today, { mode: "lifestyle" }), e = E.runway(data, today, { mode: "essential" }), d = (r: E.Runway) => (r.capped ? "more than five years" : `${r.days} days`);
    return { text: `With no new income, your cash lasts ${d(l)} at your current lifestyle${l.depletionDate ? `, until ${fmtDayYear(l.depletionDate)}` : ""}. On essentials only, it lasts ${d(e)}.${l.warnings.length ? `\n\n${l.warnings.join(" ")}` : ""}`, sources: [runwayFact(c, "lifestyle", "none").source] };
  }
  if (/bill|due|owe/i.test(q)) {
    const f = bills(c, 30).data as { total: string; rows: { name: string; amount: string; due: string; status: string }[] };
    return { text: f.rows.length ? `${f.total} is due over the next 30 days:\n\n${f.rows.map((r) => `• ${r.name}: ${r.amount}, ${r.status === "overdue" ? "overdue since" : "due"} ${r.due}`).join("\n")}` : "Nothing is due in the next 30 days.", sources: [bills(c, 30).source] };
  }
  if (/net worth/i.test(q)) { const n = E.netWorth(data); return { text: `Your net worth is ${money(n.net)}: ${money(n.assets)} in assets less ${money(n.liabilities)} in debts. Business accounts aren't included.`, sources: [{ label: "Net worth", link: "/net-worth" }] }; }
  if (/budget/i.test(q) && !cat) {
    const v = E.budgetViews(data, monthStart(today), today), off = v.filter((x) => x.status !== "on_pace");
    return { text: v.length ? `${money(sum(v.map((x) => x.spent)))} spent of ${money(sum(v.map((x) => x.limit)))} budgeted this month. ${off.length ? `Watch ${off.map((x) => x.category.name).join(", ")}.` : "Everything is on pace."}` : "You haven't set a budget for this month yet.", sources: [budgets(c).source] };
  }
  if (/spen[dt]|cost|how much/i.test(q)) {
    const p = periodIn(q), f = spending(c, p, cat).data as { period: string; total: string; categories: { category: string; spent: string }[] };
    if (cat) { const [a, b] = periodRange(p, today); const n = E.spendingLines(data, E.scopedTransactions(data, E.HOUSEHOLD), a, b).filter((l) => data.categories.find((x) => x.id === l.categoryId)?.name === cat).length; return { text: `You spent ${f.total} on ${cat.toLowerCase()} in ${f.period}, across ${n} transaction${n === 1 ? "" : "s"}.`, sources: [spending(c, p).source] }; }
    return { text: `You spent ${f.total} in ${f.period}. The biggest categories:\n\n${f.categories.slice(0, 5).map((r) => `• ${r.category}: ${r.spent}`).join("\n")}`, sources: [spending(c, p).source] };
  }
  const o = E.verdicts(data, today).slice(0, 3);
  return { text: `I can answer questions about spending, bills, budgets, goals, subscriptions, runway, income changes, and whether you can afford something.\n\nRight now:\n\n${o.map((s) => `• ${s.text}`).join("\n")}`, sources: [overview(c).source] };
}
export const SUGGESTIONS = ["How much did we spend eating out this month?", "Can we afford a $2,000 vacation?", "What happens if our income drops 30%?", "Which expenses increased compared to last month?", "Which subscriptions cost us the most?"];

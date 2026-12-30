"use client";
import { useApp, useCalc } from "@/components/app-context";
import { L, Page } from "@/components/shell";
import { Badge, Card, CardTitle, Empty, Hero, List, Notice, Row, Stat } from "@/components/ui";
import { fmtDay, monthStart } from "@/lib/dates";
import * as E from "@/lib/engine";
import { money, moneyRound, sum } from "@/lib/money";
import { TxnRow } from "./transactions";
export default function Business() {
  const { data, today, name } = useApp(), ms = monthStart(today), ys = `${today.slice(0, 4)}-01-01`, m = useCalc((d, t) => E.cashFlow(d, ms, t, { type: "business" })), y = useCalc((d, t) => E.cashFlow(d, ys, t, { type: "business" })), tx = useCalc((d) => E.scopedTransactions(d, { type: "business" }).sort((a, b) => b.date.localeCompare(a.date)));
  const accts = data.accounts.filter((a) => a.classification === "business"), cash = accts.filter((a) => !["credit", "loan"].includes(a.type)), reserves = cash.filter((a) => a.is_restricted), open = cash.filter((a) => !a.is_restricted);
  const drawn = (from: string) => sum(tx.filter((t) => t.kind === "distribution" && t.amount_cents < 0 && t.date >= from).map((t) => -t.amount_cents)), personal = (from: string) => sum(E.scopedTransactions(data, E.HOUSEHOLD).filter((t) => t.kind === "distribution" && t.amount_cents > 0 && t.date >= from && t.status === "posted").map((t) => t.amount_cents)), owed = data.expected_income.filter((e) => e.income_type === "commission" && (e.status === "expected" || e.status === "pending")), tax = sum(data.income_allocations.filter((a) => a.bucket === "taxes" && (data.transactions.find((t) => t.id === a.transaction_id)?.date ?? "") >= ys).map((a) => a.amount_cents));
  return <Page title="Business">
    <Notice>Kept apart from household money. Only a distribution that reaches one of your personal accounts counts as household income.</Notice>
    {!accts.length && !tx.length ? <Empty icon="💼" title="No business money here yet">When you add or edit an account, set “Whose money” to Business. Its balance and transactions move here.</Empty> : <>
      <Hero><p className="text-hero-muted">Operating cash</p><p className="fig text-5xl">{moneyRound(sum(open.map((a) => a.current_balance_cents)))}</p><div className="mt-4 grid grid-cols-2 gap-2"><Stat onHero label="In reserves" value={moneyRound(sum(reserves.map((a) => a.current_balance_cents)))} sub="restricted business accounts" /><Stat onHero label="Taxes set aside" value={moneyRound(tax)} sub="from income splits this year" /></div></Hero>
      <Card><CardTitle>Money in and out</CardTitle><table className="num w-full"><thead><tr className="text-sm text-muted"><th className="pb-2 text-left font-medium"><span className="sr-only">Item</span></th><th className="pb-2 text-right font-medium">This month</th><th className="pb-2 text-right font-medium">This year</th></tr></thead><tbody className="[&_td]:border-t [&_td]:border-line [&_td]:py-2.5 [&_td+td]:text-right">{([["Revenue", m.income, y.income], ["Expenses", m.expenses, y.expenses], ["Paid out to owners", drawn(ms), drawn(ys)], ["Received at home", personal(ms), personal(ys)]] as const).map(([l, a, b]) => <tr key={l}><td>{l}</td><td>{money(a)}</td><td>{money(b)}</td></tr>)}</tbody></table></Card>
      {owed.length > 0 && <Card><CardTitle sub="Counted only when received" action={<L to="/income" className="inline-flex min-h-9 items-center font-semibold text-accent-ink">Income</L>}>Commissions owed to you</CardTitle><List>{owed.map((e) => <Row key={e.id} title={e.name} sub={`${name(e.owner_id)} · expected ${fmtDay(e.expected_date)}`} right={money(e.expected_cents)} />)}</List></Card>}
      <Card><CardTitle action={<L to="/accounts" className="inline-flex min-h-9 items-center font-semibold text-accent-ink">Edit</L>}>Accounts</CardTitle><List>{accts.map((a) => <Row key={a.id} title={a.nickname ?? a.name} sub={a.is_restricted ? <Badge>Reserve</Badge> : a.institution_name ?? undefined} right={money(a.current_balance_cents)} />)}</List><p className="mt-2 text-sm text-muted">To track a tax or operating reserve, mark that business account as restricted.</p></Card>
      {tx.length > 0 && <Card><CardTitle>Recent</CardTitle><List>{tx.slice(0, 10).map((t) => <TxnRow key={t.id} t={t} />)}</List></Card>}</>}
  </Page>;
}

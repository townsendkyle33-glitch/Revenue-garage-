"use client";
import { ChevronLeft, ChevronRight, Plus, Settings2 } from "lucide-react";
import { useState } from "react";
import { useApp, useCalc } from "@/components/app-context";
import { EntityForm, useOptions } from "@/components/form";
import { L, Page } from "@/components/shell";
import { Badge, Bar, Button, Empty, Hero, IconButton, List, MoneyInput, Notice, Row, Sheet, Stat, Tile } from "@/components/ui";
import { addMonths, diffDays, fmtMonth, monthEnd, monthStart } from "@/lib/dates";
import * as E from "@/lib/engine";
import { centsToInput, money, moneyRound, parseMoney, sum } from "@/lib/money";
import type { Category } from "@/lib/types";
import { TxnRow } from "./transactions";

const STATUS: Record<E.BudgetStatus, ["good" | "warn" | "bad", string]> = { on_pace: ["good", "On pace"], at_risk: ["warn", "Running fast"], over: ["bad", "Over"] };
export default function Budget() {
  const { today, store, run, name, data } = useApp(), [month, setMonth] = useState(monthStart(today)), [open, setOpen] = useState<string | null>(null), [add, setAdd] = useState(false), [cats, setCats] = useState(false), [setup, setSetup] = useState(false);
  const vs = useCalc((d, t) => E.budgetViews(d, month, t), [month]), now = month === monthStart(today), past = month < monthStart(today), period = data.budget_periods.find((p) => p.month === month), hasEarlier = data.budget_periods.some((p) => p.month < month);
  const limit = sum(vs.map((v) => v.limit)), spent = sum(vs.map((v) => v.spent)), left = limit - spent, projected = sum(vs.map((v) => v.projected)), daysLeft = vs[0]?.daysLeft ?? 0;
  const loose = useCalc((d) => E.spendingLines(d, E.scopedTransactions(d, E.HOUSEHOLD), month, monthEnd(month)).filter((l) => !l.categoryId), [month]);
  const budgeted = new Set(vs.map((v) => v.category.id)), other = useCalc((d) => sum([...E.spendingByCategory(d, month, monthEnd(month))].filter(([id]) => id && !budgeted.has(id)).map(([, v]) => v)), [month, vs]);
  const current = vs.find((v) => v.budget.id === open), start = () => run(async () => { await store.rpc("ensure_budget_period", { p_month: month }); if (!hasEarlier) setSetup(true); });
  return <Page title="Budget" wide action={<><IconButton icon={Settings2} label="Edit categories" onClick={() => setCats(true)} />{period && vs.length > 0 && !past && <IconButton icon={Plus} label="Add to budget" className="bg-accent! text-on-accent" onClick={() => setAdd(true)} />}</>}>
    <div className="flex items-center justify-between rounded-full bg-card p-1"><IconButton icon={ChevronLeft} label="Previous month" onClick={() => setMonth(addMonths(month, -1))} /><p className="font-semibold" aria-live="polite">{fmtMonth(month)}</p><IconButton icon={ChevronRight} label="Next month" disabled={month > monthStart(today)} onClick={() => setMonth(addMonths(month, 1))} /></div>
    {!period ? <Empty icon="✉️" title={past ? "No budget was set this month" : `Plan ${fmtMonth(month)}`} action={!past && <Button onClick={start}>{hasEarlier ? "Start from last month's budget" : "Set up your budget"}</Button>}>{!past && "Give each category an amount and watch what's left as you spend."}</Empty> : !vs.length ? <Empty icon="✉️" title="Set your monthly amounts" action={<Button onClick={() => setSetup(true)}>Choose amounts</Button>}>Go through your categories once and fill in the ones you use.</Empty> : <>
      <Hero><div className="flex items-end justify-between gap-3"><div className="min-w-0"><p className="text-hero-muted">{left >= 0 ? (past ? "Left over" : `Left in ${fmtMonth(month).split(" ")[0]}`) : "Over budget by"}</p><p className="fig text-5xl">{moneyRound(Math.abs(left))}</p></div><p className="num shrink-0 text-right text-hero-muted">{money(spent)}<br />of {money(limit)}</p></div>
        <div className="mt-4"><Bar onHero value={limit ? (spent / limit) * 100 : 0} tone={spent > limit ? "bad" : undefined} label="Budget used" /></div>
        {now && <div className="mt-4 grid grid-cols-2 gap-2"><Stat onHero label={`A day, ${daysLeft} left`} value={moneyRound(daysLeft ? Math.max(0, left) / daysLeft : 0)} /><Stat onHero label="Heading for" value={moneyRound(projected)} sub={projected > limit ? `${moneyRound(projected - limit)} over` : `${moneyRound(limit - projected)} under`} /></div>}</Hero>
      {loose.length > 0 && <Notice tone="warn" action={<L to="/transactions?uncategorized=1" className="shrink-0 font-bold">Sort them</L>}>{loose.length} purchase{loose.length > 1 ? "s" : ""} worth {money(sum(loose.map((l) => l.amount)))} {loose.length > 1 ? "have" : "has"} no category, so {loose.length > 1 ? "they aren't" : "it isn't"} counted below.</Notice>}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">{vs.map((v) => { const [tone, word] = STATUS[v.status]; return <button key={v.budget.id} type="button" onClick={() => setOpen(v.budget.id)} className="card rounded-card bg-card p-4 text-left transition active:scale-[.99]">
        <span className="flex items-center gap-3"><Tile icon={v.category.icon} /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{v.category.name}{v.budget.owner_id && <span className="font-normal text-muted"> · {name(v.budget.owner_id)}</span>}</span><span className="mt-1 block"><Badge tone={tone}>{word}</Badge></span></span><span className="num shrink-0 text-right"><span className="block font-semibold">{money(v.spent)}</span><span className="block text-sm text-muted">of {money(v.limit)}</span></span></span>
        <span className="mt-3 block"><Bar value={v.percent} tone={tone} label={`${v.category.name} used`} mark={now ? ((diffDays(month, today) + 1) / (diffDays(month, monthEnd(month)) + 1)) * 100 : undefined} /></span>
        <span className="mt-2 flex justify-between gap-2 text-sm text-muted"><span className="num">{v.remaining >= 0 ? `${money(v.remaining)} left` : `${money(-v.remaining)} over`}</span>{now && v.remaining > 0 && <span className="num">{v.perDay >= 100 ? `${moneyRound(Math.floor(v.perDay / 100) * 100)} a day` : `${money(v.perWeek)} a week`}</span>}</span>
      </button>; })}</div>
      {now && vs.length > 0 && <p className="px-1 text-sm text-muted">The thin line on each bar marks today. Fixed bills are counted once, not stretched across the month.</p>}
      {other > 0 && <p className="px-1 text-sm text-muted">Another {money(other)} was spent in categories without a budget.</p>}
    </>}
    {add && period && <AddBudget period={period.id} onClose={() => setAdd(false)} />}
    {setup && <Sheet title="Set your monthly amounts" onClose={() => setSetup(false)}><BudgetSetup month={month} onDone={() => setSetup(false)} /></Sheet>}
    {current && <BudgetSheet v={current} onClose={() => setOpen(null)} readOnly={past} />}
    {cats && <Categories onClose={() => setCats(false)} />}
    {!period && past && <Button variant="soft" onClick={() => setMonth(monthStart(today))}>Back to this month</Button>}
  </Page>;
}

function AddBudget({ period, onClose }: { period: string; onClose: () => void }) {
  const o = useOptions();
  return <EntityForm table="budgets" title="Add to budget" defaults={{ period_id: period, rollover: false }} onClose={onClose} fields={[{ k: "category_id", label: "Category", type: "select", options: o.categories, required: true }, { k: "amount_cents", label: "Amount a month", type: "money", required: true }, { k: "owner_id", label: "Who it's for", type: "select", options: o.owners, none: "Shared", hint: "A personal allowance only counts that person's own spending." }, { k: "rollover", label: "Roll over what's left", type: "toggle", hint: "Unused money is added to next month." }]} />;
}
/** Every category on one screen, pre-filled with recent averages as a hint. Also used in onboarding. */
export function BudgetSetup({ month, onDone }: { month: string; onDone: () => void }) {
  const { data, store, run } = useApp(), [v, setV] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const avg = useCalc((d) => E.spendingByCategory(d, addMonths(month, -3), monthEnd(addMonths(month, -1))), [month]), cats = data.categories.filter((c) => !c.is_business).sort((a, b) => a.sort - b.sort);
  const bills = useCalc((d) => { const m = new Map<string, number>(); for (const b of d.bills) if (b.active && b.category_id) m.set(b.category_id, (m.get(b.category_id) ?? 0) + E.monthlyCents(b.amount_cents, b)); return m; });
  const bad = Object.values(v).some((x) => x.trim() && (parseMoney(x) ?? -1) < 0), total = sum(Object.values(v).map((x) => parseMoney(x) ?? 0));
  const go = async () => { setBusy(true); const ok = await run(async () => { const period_id = await store.rpc<string>("ensure_budget_period", { p_month: month }); const have = new Set(store.snapshot().data.budgets.filter((b) => b.period_id === period_id && !b.owner_id).map((b) => b.category_id)); for (const [category_id, x] of Object.entries(v)) { const amount_cents = parseMoney(x); if (amount_cents && !have.has(category_id)) await store.insert("budgets", { period_id, category_id, amount_cents }); } }, "Budget saved"); setBusy(false); if (ok) onDone(); };
  return <div><p className="mb-3 text-muted">Leave a category blank to skip it. You can change any amount later.</p><List>{cats.map((c) => { const hint = Math.max(Math.round((avg.get(c.id) ?? 0) / 3), bills.get(c.id) ?? 0); return <div key={c.id} className="flex items-center gap-3 py-2"><Tile icon={c.icon} /><label htmlFor={`b-${c.id}`} className="min-w-0 flex-1 font-medium">{c.name}</label><div className="w-32"><MoneyInput id={`b-${c.id}`} value={v[c.id] ?? ""} placeholder={hint ? centsToInput(Math.round(hint / 100) * 100) : "0"} onChange={(x) => setV({ ...v, [c.id]: x })} /></div></div>; })}</List>
    <p className="mt-3 text-sm text-muted">Gray numbers come from your bills and past spending.</p>{bad && <p role="alert" className="mt-2 text-sm text-bad-ink">Amounts should look like 120 or 120.50.</p>}<Button className="mt-4 w-full" busy={busy} disabled={bad || !total} onClick={go}>{total ? `Save ${money(total)} a month` : "Enter at least one amount"}</Button></div>;
}
function BudgetSheet({ v, onClose, readOnly }: { v: E.BudgetView; onClose: () => void; readOnly: boolean }) {
  const o = useOptions(), { data, go } = useApp(), month = data.budget_periods.find((p) => p.id === v.budget.period_id)!.month;
  const tx = useCalc((d) => E.spendingLines(d, E.scopedTransactions(d, E.HOUSEHOLD), month, monthEnd(month)).filter((l) => l.categoryId === v.category.id && (!v.budget.owner_id || l.txn.owner_id === v.budget.owner_id)).sort((a, b) => b.txn.date.localeCompare(a.txn.date)), [month, v]);
  const info = <div className="mb-5"><div className="grid grid-cols-2 gap-2"><Stat label="Spent" value={money(v.spent)} sub={`${Math.round(v.percent)}% of ${money(v.limit)}`} /><Stat label={v.remaining >= 0 ? "Left" : "Over by"} value={money(Math.abs(v.remaining))} sub={v.daysLeft ? `${money(v.perDay)} a day, ${money(v.perWeek)} a week` : undefined} /></div><p className="mt-3 text-sm text-muted">{v.daysLeft ? `At this pace you'll finish around ${moneyRound(v.projected)}.` : "This month is finished."}{v.rolloverIn > 0 && ` Includes ${money(v.rolloverIn)} rolled over from last month.`}</p></div>;
  const list = <div className="mt-6"><h3 className="font-semibold">Purchases</h3>{tx.length ? <List>{tx.slice(0, 8).map((l, i) => <TxnRow key={l.txn.id + i} t={l.txn} amount={-l.amount} />)}</List> : <p className="py-3 text-muted">None yet this month.</p>}{tx.length > 8 && <Button small variant="ghost" onClick={() => go(`/transactions?category=${v.category.id}`)}>See all {tx.length}</Button>}</div>;
  if (readOnly) return <Sheet title={`${v.category.icon} ${v.category.name}`} onClose={onClose}>{info}<Notice>This month is closed, so its budget can no longer be changed.</Notice>{list}</Sheet>;
  return <EntityForm table="budgets" row={v.budget} title={`${v.category.icon} ${v.category.name}`} onClose={onClose} deleteName={`the ${v.category.name} budget`} top={info} fields={[{ k: "amount_cents", label: "Budget for this month", type: "money", required: true, min: 0 }, { k: "owner_id", label: "Who it's for", type: "select", options: o.owners, none: "Shared" }, { k: "rollover", label: "Roll over what's left", type: "toggle", hint: "Unused money is added to next month. Overspending isn't carried." }]}>{list}</EntityForm>;
}
function Categories({ onClose }: { onClose: () => void }) {
  const { data } = useApp(), [edit, setEdit] = useState<Category | "new" | null>(null), cats = [...data.categories].sort((a, b) => a.sort - b.sort);
  if (edit) return <EntityForm table="categories" row={edit === "new" ? null : edit} title={edit === "new" ? "New category" : "Edit category"} defaults={{ icon: "✨", is_essential: false, is_business: false, sort: Math.max(0, ...cats.map((c) => c.sort)) + 1 }} onClose={() => setEdit(null)} deleteName={edit === "new" ? undefined : edit.name} deleteBody="Its transactions stay, but they'll need a new category."
    fields={[{ k: "name", label: "Name", required: true }, { k: "icon", label: "Icon", type: "icon", required: true }, { k: "is_essential", label: "Essential", type: "toggle", hint: "Counted when the runway is set to essentials only." }, { k: "is_business", label: "Business", type: "toggle", hint: "Kept out of household budgets." }]} />;
  return <Sheet title="Categories" onClose={onClose} footer={<Button className="w-full" icon={Plus} onClick={() => setEdit("new")}>New category</Button>}><List>{cats.map((c) => <Row key={c.id} lead={<Tile icon={c.icon} />} title={c.name} sub={[c.is_essential && "Essential", c.is_business && "Business"].filter(Boolean).join(", ") || undefined} onClick={() => setEdit(c)} />)}</List></Sheet>;
}

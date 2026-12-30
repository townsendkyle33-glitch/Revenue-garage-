"use client";
import { ArrowDown, ArrowUp, ChevronRight, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { useApp, useCalc } from "@/components/app-context";
import { Chart } from "@/components/chart";
import { L, Page } from "@/components/shell";
import { Badge, Breakdown, Button, Card, CardTitle, Checkmark, Chip, cx, Delta, Disclosure, Hero, IconButton, List, Row, Segmented, Sheet, Stat, Tile, Toggle, ToneIcon } from "@/components/ui";
import { addDays, addMonths, diffDays, fmtDay, fmtDayYear, fmtMonth, fmtWeekday, monthEnd, monthStart, relativeDay } from "@/lib/dates";
import * as E from "@/lib/engine";
import { centsToInput, money, moneyRound, parseMoney, sum } from "@/lib/money";
import { GoalCard } from "./goals";
import { PaySheet } from "./bills";

export const CARDS: [string, string][] = [["verdict", "Today's verdict"], ["runway", "Financial runway"], ["safe", "Safe to spend"], ["upcoming", "Upcoming bills"], ["overview", "Financial overview"], ["goals", "Goal progress"], ["performance", "Monthly performance"]];
export const METRICS: [string, string][] = [["liquid", "Cash you can reach"], ["available", "Available to spend"], ["income", "Income this month"], ["expenses", "Expenses this month"], ["net", "Net cash flow"], ["savings", "Total savings"], ["networth", "Net worth"]];
const layoutOf = (saved: { id: string; hidden?: boolean }[]) => { const known = saved.filter((s) => CARDS.some(([id]) => id === s.id)); return [...known, ...CARDS.filter(([id]) => !known.some((k) => k.id === id)).map(([id]) => ({ id, hidden: false }))]; };

export default function Home() {
  const { prefs, today, me } = useApp(), [edit, setEdit] = useState(false), layout = layoutOf(prefs.dashboard_layout);
  const render: Record<string, React.ReactNode> = { verdict: <Verdict />, runway: <RunwayCard />, safe: <SafeCard />, upcoming: <Upcoming />, overview: <Overview />, goals: <Goals />, performance: <Performance /> };
  return <Page title={`Hi, ${me.display_name}`} wide action={<IconButton icon={SlidersHorizontal} label="Arrange this screen" onClick={() => setEdit(true)} />}>
    <p className="-mt-4 text-muted">{fmtWeekday(today)}, {fmtDay(today)}</p>
    <div className="grid items-start gap-4 lg:grid-cols-2">{layout.filter((c) => !c.hidden).map((c) => <div key={c.id} className={cx("min-w-0", (c.id === "overview" || c.id === "performance" || c.id === "goals") && "lg:col-span-2")}>{render[c.id]}</div>)}</div>
    {edit && <Arrange onClose={() => setEdit(false)} />}
  </Page>;
}
function Arrange({ onClose }: { onClose: () => void }) {
  const { prefs, save } = useApp(), [l, setL] = useState(layoutOf(prefs.dashboard_layout)), [m, setM] = useState(prefs.preferred_metrics.length ? prefs.preferred_metrics : METRICS.map(([id]) => id));
  const move = (i: number, d: number) => setL((x) => { const y = [...x], [z] = y.splice(i, 1); y.splice(i + d, 0, z); return y; });
  return <Sheet title="Arrange your home" onClose={onClose} footer={<Button className="w-full" onClick={async () => { if (await save("user_preferences", prefs, { dashboard_layout: l, preferred_metrics: METRICS.map(([id]) => id).filter((id) => m.includes(id)) }, "Home updated")) onClose(); }}>Save</Button>}>
    <p className="mb-3 text-muted">This only changes your own screen.</p>
    <List>{l.map((c, i) => <div key={c.id} className="flex min-h-14 items-center gap-1"><button type="button" role="switch" aria-checked={!c.hidden} aria-label={`Show ${CARDS.find(([id]) => id === c.id)![1]}`} className="flex flex-1 items-center gap-3 text-left" onClick={() => setL((x) => x.map((y, j) => (j === i ? { ...y, hidden: !y.hidden } : y)))}><Checkmark on={!c.hidden} /><span className={cx("font-medium", c.hidden && "text-muted")}>{CARDS.find(([id]) => id === c.id)![1]}</span></button><IconButton icon={ArrowUp} label="Move up" disabled={!i} onClick={() => move(i, -1)} /><IconButton icon={ArrowDown} label="Move down" disabled={i === l.length - 1} onClick={() => move(i, 1)} /></div>)}</List>
    <h3 className="mb-1 mt-6 font-semibold">Figures in the overview</h3>{METRICS.map(([id, name]) => <Toggle key={id} label={name} checked={m.includes(id)} onChange={(v) => setM((x) => (v ? [...x, id] : x.filter((y) => y !== id)))} />)}
  </Sheet>;
}
function Verdict() {
  const v = useCalc((d, t) => E.verdicts(d, t)), top = v[0], { data } = useApp(), banks = data.bank_connections.filter((b) => b.status !== "disconnected");
  if (!top) return <Card><CardTitle>Today&apos;s verdict</CardTitle><p className="text-muted">Add bills, budgets or goals and a short summary appears here each day.</p></Card>;
  return <Card><CardTitle action={banks.length > 0 && <Badge tone={banks.every((b) => b.status === "active") ? "good" : "warn"}>{banks.filter((b) => b.status === "active").length} of {banks.length} bank{banks.length > 1 ? "s" : ""} up to date</Badge>}>Today&apos;s verdict</CardTitle>
    <L to={top.link} className="flex items-start gap-3"><ToneIcon tone={top.tone} className="mt-1" /><p className="text-xl font-semibold leading-snug tracking-tight">{top.text}</p></L>
    {v.length > 1 && <ul className="mt-4 space-y-2.5">{v.slice(1, 4).map((s) => <li key={s.text}><L to={s.link} className="flex items-start gap-3 text-muted"><ToneIcon tone={s.tone} />{s.text}</L></li>)}</ul>}
  </Card>;
}
function RunwayCard() {
  const { today, data } = useApp(), [mode, setMode] = useState<E.RunwayMode>("lifestyle"), [custom, setCustom] = useState("");
  const base = useCalc((d, t) => E.variableSpending(d, t).monthly), typed = parseMoney(custom), amount = typed ?? Math.max(base, 100000);
  const r = useCalc((d, t) => E.runway(d, t, { mode, customMonthly: amount }), [mode, amount]);
  const before = data.net_worth_snapshots.filter((s) => s.snapshot_date <= addDays(today, -7) && s.runway_days !== null).sort((a, b) => b.snapshot_date.localeCompare(a.snapshot_date))[0];
  return <Hero><h2 className="text-hero-muted">Without any new income, you&apos;re covered for</h2><div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-2"><p className="flex items-baseline gap-2"><span className="fig text-[64px] leading-none">{r.capped ? "5+" : r.days}</span><span className="text-xl font-semibold">{r.capped ? "years" : r.days === 1 ? "day" : "days"}</span></p>{mode === "lifestyle" && before && !r.capped && <span className="num whitespace-nowrap rounded-full bg-hero-sunken px-2.5 py-1.5 text-sm font-semibold">{r.days >= before.runway_days! ? "▲" : "▼"} {Math.abs(r.days - before.runway_days!)} since {fmtDay(before.snapshot_date)}</span>}</div>
    <p className="mt-3 text-hero-muted">{r.depletionDate ? <>Until <b className="text-hero-ink">{fmtDayYear(r.depletionDate)}</b>, at about {moneyRound(r.dailyPace)} a day</> : "Your cash outlasts the five years we look ahead."}</p>
    <div className="mt-4 flex gap-1 rounded-full bg-hero-sunken p-1" role="group" aria-label="Spending to assume">{([["essential", "Essentials"], ["lifestyle", "Lifestyle"], ["custom", "Custom"]] as const).map(([k, n]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)} className={cx("min-h-10 flex-1 rounded-full text-sm font-semibold", mode === k ? "bg-white text-black" : "text-hero-ink")}>{n}</button>)}</div>
    {mode === "custom" && <label className="mt-3 flex items-center justify-between gap-3 text-hero-muted">Spending a month<span className="flex items-center gap-1 rounded-field bg-hero-sunken px-3 text-hero-ink">$<input inputMode="decimal" aria-label="Custom monthly spending" className="num min-h-11 w-28 bg-transparent text-right outline-none" placeholder={centsToInput(amount)} value={custom} onChange={(e) => setCustom(e.target.value)} /></span></label>}
    {r.warnings.map((w) => <p key={w} className="mt-3 flex gap-2 text-sm text-hero-muted"><ToneIcon tone="info" className="size-4! mt-0.5 text-hero-muted!" />{w}</p>)}
    <L to="/runway" className="mt-4 inline-flex min-h-11 items-center gap-1 font-semibold">How we got this <ChevronRight className="size-4" aria-hidden /></L></Hero>;
}
function SafeCard() {
  const [p, setP] = useState<E.SafePeriod>("payday"), pay = useCalc((d, t) => E.nextPayday(d, t)), s = useCalc((d, t) => E.safeToSpend(d, t, p), [p]);
  return <Card><CardTitle sub={`Through ${fmtDay(s.end)}, after bills, reserves and planned savings`}>Safe to spend</CardTitle>
    <p className="flex flex-wrap items-baseline gap-x-2"><span className="fig text-5xl">{moneyRound(Math.floor(s.perDay / 100) * 100)}</span><span className="text-lg text-muted">a day</span></p>
    <p className="mt-1 text-muted"><span className="num font-semibold text-ink">{moneyRound(Math.floor(s.perWeek / 100) * 100)}</span> a week · <span className="num font-semibold text-ink">{moneyRound(Math.floor(s.total / 100) * 100)}</span> in total</p>
    {s.shortfall > 0 && <p className="mt-3 rounded-2xl bg-warn-soft px-4 py-3 text-sm text-warn-ink">You&apos;re {money(s.shortfall)} short of covering everything planned. Hold off on extras until the next deposit.</p>}
    <div className="mt-4"><Segmented label="Period" value={p} onChange={setP} options={[...(pay ? [["payday", "Payday"] as [E.SafePeriod, string]] : []), ["week", "7 days"], ["two_weeks", "14 days"], ["month", "Month"]]} /></div>
    <div className="mt-2"><Disclosure title="See the math"><Breakdown lines={s.breakdown} total={s.total} totalLabel="Safe to spend" /><ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-muted">{s.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></Disclosure></div></Card>;
}
function Upcoming() {
  const { today } = useApp(), [n, setN] = useState<"7" | "14" | "30">("7"), [pay, setPay] = useState<E.Occurrence | null>(null), l = useCalc((d, t) => E.unpaidBills(d, addDays(t, +n - 1), t).filter((o) => !o.bill.is_business), [n]);
  return <Card><CardTitle action={<L to="/bills" className="min-h-9 font-semibold text-accent-ink">All bills</L>} sub={l.length ? `${money(sum(l.map((o) => o.amount)))} to pay` : undefined}>Upcoming bills</CardTitle>
    <Segmented label="Window" value={n} onChange={setN} options={[["7", "7 days"], ["14", "14 days"], ["30", "30 days"]]} />
    {l.length ? <List className="mt-2">{l.slice(0, 6).map((o) => <Row key={o.bill.id + o.due} onClick={() => setPay(o)} title={o.bill.name} sub={<span className={o.status === "overdue" ? "text-bad-ink" : ""}>{o.status === "overdue" ? `Overdue since ${fmtDay(o.due)}` : `Due ${relativeDay(o.due, today)}${o.bill.autopay ? " · autopay" : ""}`}</span>} right={money(o.amount)} />)}</List> : <p className="mt-4 text-muted">Nothing due in the next {n} days.</p>}
    {l.length > 6 && <p className="pt-2 text-sm text-muted">and {l.length - 6} more</p>}
    {pay && <PaySheet occ={pay} onClose={() => setPay(null)} />}</Card>;
}
function useScope() {
  const { people } = useApp(), [k, setK] = useState("household");
  const scope: E.Scope = k === "household" || k === "joint" || k === "business" ? { type: k } : { type: "member", userId: k };
  return { k, scope, chips: <div role="group" aria-label="Whose money" className="no-bar -mx-5 flex gap-2 overflow-x-auto px-5 [&>button]:bg-sunken [&>button[aria-pressed=true]]:bg-accent">{([["household", "Together"], ...people.map((p) => [p.user_id, p.display_name]), ["joint", "Joint"], ["business", "Business"]] as [string, string][]).map(([id, n]) => <Chip key={id} on={k === id} onClick={() => setK(id)}>{n}</Chip>)}</div> };
}
function Overview() {
  const { today, prefs, data } = useApp(), { k, scope, chips } = useScope(), f = useCalc((d, t) => E.cashFlow(d, monthStart(t), t, scope), [k]), b = useCalc((d) => E.balances(d, scope), [k]), nw = useCalc((d) => E.netWorth(d));
  // Same number of days into last month, so early-month comparisons are fair.
  const prev = useCalc((d, t) => { const s = addMonths(monthStart(t), -1), e = addDays(s, diffDays(monthStart(t), t)); return E.cashFlow(d, s, e > monthEnd(s) ? monthEnd(s) : e, scope); }, [k]);
  const snap = data.net_worth_snapshots.filter((s) => s.snapshot_date < monthStart(today)).sort((a, z) => z.snapshot_date.localeCompare(a.snapshot_date))[0];
  const show = (id: string) => !prefs.preferred_metrics.length || prefs.preferred_metrics.includes(id), hh = k === "household";
  return <Card><CardTitle sub={`${fmtMonth(today)} so far`}>Financial overview</CardTitle>{chips}
    {k === "business" && <p className="mt-3 text-sm text-muted">Shown on its own. None of this counts as household money until it&apos;s paid out to one of you.</p>}
    <div className="mt-4 grid grid-cols-2 gap-2.5 md:grid-cols-3">
      {show("liquid") && <Stat label="Cash you can reach" value={moneyRound(b.liquid)} sub={b.restricted ? `${moneyRound(b.restricted)} more is restricted` : "Checking, cash and savings"} />}
      {show("available") && <Stat label="Available to spend" value={moneyRound(b.spending)} sub={b.cards ? `${moneyRound(b.cards)} owed on cards` : "Checking and cash"} />}
      {show("income") && <Stat label="Income" value={moneyRound(f.income)} sub={f.pendingIncome ? `${moneyRound(f.pendingIncome)} pending, not counted` : <Delta value={f.income - prev.income} format={moneyRound} suffix=" vs last month" />} />}
      {show("expenses") && <Stat label="Expenses" value={moneyRound(f.expenses)} sub={<Delta value={f.expenses - prev.expenses} good="down" format={moneyRound} suffix=" vs last month" />} />}
      {show("net") && <Stat label="Net cash flow" value={moneyRound(f.net)} sub={<Delta value={f.net - prev.net} format={moneyRound} suffix=" vs last month" />} />}
      {show("savings") && <Stat label="Total savings" value={moneyRound(b.savings)} sub={k !== "business" && k !== "joint" && f.savings ? `${moneyRound(f.savings)} added to goals` : "In savings accounts"} />}
      {hh && show("networth") && <Stat label="Net worth" value={moneyRound(nw.net)} sub={snap ? <Delta value={nw.net - snap.net_worth_cents} format={moneyRound} suffix=" this month" /> : "Starts tracking today"} />}
    </div><p className="mt-3 text-sm text-muted">Comparisons use the first {+today.slice(8)} days of both months.</p></Card>;
}
function Goals() {
  const vs = useCalc((d, t) => E.goalViews(d, t).filter((v) => v.goal.status === "active").slice(0, 3)), { go } = useApp();
  return <section><div className="mb-2 flex items-center justify-between px-1"><h2 className="font-semibold">Goal progress</h2><L to="/goals" className="inline-flex min-h-11 items-center font-semibold text-accent-ink">All goals</L></div>
    {vs.length ? <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">{vs.map((v) => <GoalCard key={v.goal.id} v={v} onClick={() => go(`/goals/${v.goal.id}`)} />)}</div> : <Card><div className="flex items-center gap-3"><Tile icon="🎯" /><p className="flex-1 text-muted">Save toward something together.</p><Button small onClick={() => go("/goals")}>Add a goal</Button></div></Card>}</section>;
}
function Performance() {
  const { prefs } = useApp(), { k, scope, chips } = useScope(), m = useCalc((d, t) => E.monthlySeries(d, t, 6, scope as typeof E.HOUSEHOLD), [k]), any = m.some((x) => x.income || x.expenses);
  return <Card><CardTitle sub="Last six months. This month is still in progress.">Monthly performance</CardTitle>{chips}<div className="mt-3">{any ? <><Chart label="Income, expenses and savings by month" month kind={prefs.theme.chart === "area" ? "bar" : prefs.theme.chart} data={m.map((x) => ({ date: x.month, income: x.income, expenses: x.expenses, savings: x.savings }))} series={[{ key: "income", name: "Income", color: "var(--c1)" }, { key: "expenses", name: "Expenses", color: "var(--c2)" }, ...(k === "business" || k === "joint" ? [] : [{ key: "savings", name: "Saved to goals", color: "var(--c3)" }])]} />
    <div className="mt-3 grid grid-cols-3 gap-2 text-center md:grid-cols-6">{m.map((x) => <div key={x.month} className="rounded-2xl bg-sunken py-2"><p className="text-sm text-muted">{fmtMonth(x.month).slice(0, 3)} net</p><p className={cx("num font-semibold", x.net < 0 ? "text-bad-ink" : "")}>{moneyRound(x.net)}</p></div>)}</div></> : <p className="py-6 text-center text-muted">Your first month of transactions will appear here.</p>}</div></Card>;
}

"use client";
import { useState } from "react";
import { useApp, useCalc } from "@/components/app-context";
import { Chart } from "@/components/chart";
import { L, Page } from "@/components/shell";
import { Breakdown, Card, CardTitle, cx, Field, Hero, MoneyInput, Notice, Segmented } from "@/components/ui";
import { fmtDay, fmtDayYear } from "@/lib/dates";
import * as E from "@/lib/engine";
import { centsToInput, money, moneyRound, parseMoney } from "@/lib/money";
export default function Runway() {
  const { data } = useApp(), [mode, setMode] = useState<E.RunwayMode>("lifestyle"), [inc, setInc] = useState<"none" | E.IncomeLevel>("none"), [drop, setDrop] = useState(0), [custom, setCustom] = useState(""), base = useCalc((d, t) => E.variableSpending(d, t).monthly), amt = parseMoney(custom) ?? Math.max(base, 100000);
  const r = useCalc((d, t) => E.runway(d, t, { mode, customMonthly: amt, income: inc === "none" ? null : inc, incomeFactorBp: (100 - drop) * 100 }), [mode, amt, inc, drop]), items = useCalc((d, t) => E.obligations(d, t, r.series.at(Math.min(r.series.length - 1, 5))!.date, { essentialOnly: mode === "essential" }).slice(0, 8), [r, mode]), safe = useCalc((d, t) => E.safeToSpend(d, t, "payday")), hh = data.households[0];
  const step = Math.max(1, Math.ceil(r.series.length / 60)), pts = r.series.filter((_, i) => i % step === 0 || i === r.series.length - 1).map((p) => ({ date: p.date, cash: p.balance }));
  return <Page title="Runway">
    <Hero aria-live="polite"><p className="text-hero-muted">{inc === "none" ? "With no new income" : `With ${inc} income${drop ? `, cut by ${drop}%` : ""}`}</p><p><span className="fig text-[64px] leading-none">{r.capped ? "5+" : r.days}</span> <span className="text-xl font-semibold">{r.capped ? "years" : "days"}</span></p><p className="mt-2 text-hero-muted">{r.depletionDate ? <>Cash reaches {r.floor ? `your ${money(r.floor)} minimum` : "zero"} on <b className="text-hero-ink">{fmtDayYear(r.depletionDate)}</b></> : "Your cash lasts longer than the five years we look ahead."}</p></Hero>
    <Card className="space-y-4"><div><h2 className="mb-2 font-semibold">Spending</h2><Segmented label="Spending" value={mode} onChange={setMode} options={[["essential", "Essentials"], ["lifestyle", "Lifestyle"], ["custom", "Custom"]]} /></div>{mode === "custom" && <Field label="Spending a month" hint="Replaces both bills and everyday spending">{(p) => <MoneyInput {...p} value={custom} placeholder={centsToInput(amt)} onChange={setCustom} />}</Field>}
      <div><h2 className="mb-2 font-semibold">Income</h2><Segmented label="Income" value={inc} onChange={setInc} options={[["none", "None"], ["conservative", "Low"], ["expected", "Expected"], ["high", "High"]]} /></div>{inc !== "none" && <Field label={`Income drops by ${drop}%`}>{(p) => <input {...p} type="range" min={0} max={100} step={5} value={drop} onChange={(e) => setDrop(+e.target.value)} className="h-11 w-full accent-[var(--accent)]" />}</Field>}</Card>
    {r.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
    <Card><CardTitle>Cash day by day</CardTitle><Chart label="Projected cash" data={pts} floor={r.floor} series={[{ key: "cash", name: "Cash left", color: "var(--c1)" }]} /></Card>
    <Card><CardTitle>How we got this</CardTitle><Breakdown lines={r.breakdown} /><ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-muted">{r.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></Card>
    {items.length > 0 && mode !== "custom" && <Card><CardTitle sub="Taken out on these dates">Next payments included</CardTitle><ul className="space-y-2">{items.map((i, n) => <li key={n} className="flex justify-between gap-3"><span className="min-w-0 truncate">{i.label}</span><span className="num shrink-0 text-muted">{fmtDay(i.date)} · <span className="text-ink">{money(i.amount)}</span></span></li>)}</ul></Card>}
    <Card><CardTitle sub={`Through ${fmtDay(safe.end)}`}>Safe to spend: {moneyRound(Math.floor(safe.perDay / 100) * 100)} a day</CardTitle><Breakdown lines={safe.breakdown} total={safe.total} totalLabel={`Safe to spend over ${safe.days} days`} />{safe.shortfall > 0 && <p className="mt-3 text-sm text-warn-ink">Everything planned adds up to {money(safe.shortfall)} more than you can spend.</p>}</Card>
    <Card><CardTitle action={<L to="/settings/household" className="inline-flex min-h-9 items-center font-semibold text-accent-ink">Change</L>}>Your reserves</CardTitle><dl className={cx("space-y-2")}><div className="flex justify-between gap-3"><dt>Never go below</dt><dd className="num">{money(hh.minimum_reserve_cents)}</dd></div><div className="flex justify-between gap-3"><dt>Emergency reserve to protect</dt><dd className="num">{money(hh.emergency_reserve_cents)}</dd></div><div className="flex justify-between gap-3"><dt>Set aside card balances</dt><dd>{hh.reserve_card_balances ? "Yes" : "No"}</dd></div></dl></Card>
  </Page>;
}

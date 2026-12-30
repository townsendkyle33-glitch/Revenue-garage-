"use client";
import { Check, ChevronLeft, ChevronRight, Plus, Search } from "lucide-react";
import { useState } from "react";
import { useApp, useCalc } from "@/components/app-context";
import { EntityForm, useOptions, type FieldDef } from "@/components/form";
import { Page } from "@/components/shell";
import { Badge, Bar, Button, Card, CardTitle, Checkmark, cx, Empty, field, Field, Hero, IconButton, List, MoneyInput, Row, Segmented, Sheet, Stat, Tile, Toggle } from "@/components/ui";
import { addDays, addMonths, dayOfWeek, daysInMonth, fmtDay, fmtDayYear, fmtMonth, fmtWeekday, monthEnd, monthStart, relativeDay } from "@/lib/dates";
import * as E from "@/lib/engine";
import { everyText, FREQ } from "@/lib/labels";
import { centsToInput, money, parseMoney, sum } from "@/lib/money";
import type { Bill, Subscription } from "@/lib/types";

type Tab = "bills" | "subscriptions" | "calendar";
export default function Bills() {
  const { query, go } = useApp(), tab = (query.get("tab") as Tab) || "bills", [add, setAdd] = useState(false);
  return <Page title="Bills" action={<IconButton icon={Plus} label={tab === "subscriptions" ? "Add a subscription" : "Add a bill"} className="bg-accent! text-on-accent" onClick={() => setAdd(true)} />}>
    <Segmented label="View" value={tab} onChange={(t) => go(t === "bills" ? "/bills" : `/bills?tab=${t}`, true)} options={[["bills", "Bills"], ["subscriptions", "Subscriptions"], ["calendar", "Calendar"]]} />
    {tab === "subscriptions" ? <Subscriptions /> : tab === "calendar" ? <Calendar /> : <BillList onAdd={() => setAdd(true)} />}
    {add && <BillForm subscription={tab === "subscriptions"} onClose={() => setAdd(false)} />}
  </Page>;
}
function BillList({ onAdd }: { onAdd: () => void }) {
  const { data, today, run, store, name } = useApp(), [q, setQ] = useState(""), [open, setOpen] = useState<E.Occurrence | null>(null);
  const ms = monthStart(today), month = useCalc((d, t) => E.billOccurrences(d, ms, monthEnd(ms), t).filter((o) => !o.bill.is_business)), soon = useCalc((d, t) => E.unpaidBills(d, addDays(t, 45), t).filter((o) => !o.bill.is_business)), matches = useCalc((d, t) => E.suggestBillMatches(d, t).slice(0, 4));
  const live = data.bills.filter((b) => b.active && !b.is_business), due = month.filter((o) => o.status !== "skipped"), paid = due.filter((o) => o.status === "paid"), total = sum(due.map((o) => o.amount)), done = sum(paid.map((o) => o.amount)), late = soon.filter((o) => o.status === "overdue"), next = soon.find((o) => o.status === "due");
  const hit = (o: E.Occurrence) => o.bill.name.toLowerCase().includes(q.trim().toLowerCase()), groups: [string, E.Occurrence[]][] = [["Overdue", late], ["Next 7 days", soon.filter((o) => o.status === "due" && o.due <= addDays(today, 6))], ["Later", soon.filter((o) => o.due > addDays(today, 6))], ["Paid this month", [...paid].reverse()]];
  const business = data.bills.filter((b) => b.is_business && b.active);
  if (!data.bills.length) return <Empty icon="🗓️" title="No bills yet" action={<Button icon={Plus} onClick={onAdd}>Add your first bill</Button>}>Add rent, utilities, loans and anything else that repeats. You&apos;ll see what&apos;s coming and what&apos;s covered.</Empty>;
  return <>
    <Hero><div className="flex items-start justify-between gap-3"><div><p className="text-hero-muted">{fmtMonth(today).split(" ")[0]}</p>{total > done ? <p><span className="fig text-5xl">{money(total - done)}</span> <span className="text-lg text-hero-muted">to go</span></p> : <p className="fig flex items-center gap-3 text-4xl"><Checkmark on />{due.length ? "All paid" : "Nothing due"}</p>}</div><p className="num text-right text-hero-muted">{paid.length} of {due.length}<br />paid</p></div>
      <div className="mt-4"><Bar onHero value={total ? (done / total) * 100 : 100} tone="good" label="Paid this month" /></div>
      <div className="mt-4 grid grid-cols-2 gap-2"><Stat onHero label="A month" value={money(sum(live.map((b) => E.monthlyCents(b.amount_cents, b))))} /><Stat onHero label="A year" value={money(sum(live.filter((b) => b.frequency !== "once").map((b) => E.annualCents(b.amount_cents, b))))} /></div>
      {next && <p className="mt-4 text-hero-muted">Next: <b className="text-hero-ink">{next.bill.name}</b>, {money(next.amount)} {relativeDay(next.due, today)}</p>}</Hero>
    {matches.length > 0 && <Card><CardTitle sub="These purchases look like bills you've set up.">Did you pay these?</CardTitle><List>{matches.map((m) => <div key={m.txn.id} className="flex items-center gap-3 py-3"><div className="min-w-0 flex-1"><p className="font-medium">{m.billName}, due {fmtDay(m.due)}</p><p className="truncate text-sm text-muted">{m.txn.merchant} · {money(-m.txn.amount_cents)} on {fmtDay(m.txn.date)}</p></div><Button small icon={Check} onClick={() => run(() => store.rpc("mark_bill_paid", { p_bill: m.billId, p_due: m.due, p_amount: -m.txn.amount_cents, p_paid_on: m.txn.date, p_transaction: m.txn.id, p_method: "matched" }), `${m.billName} marked paid`)}>Yes, paid</Button></div>)}</List></Card>}
    <label className="relative block"><span className="sr-only">Search bills</span><Search className="absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted" aria-hidden /><input type="search" className={cx(field, "bg-card pl-12")} placeholder="Search bills" value={q} onChange={(e) => setQ(e.target.value)} /></label>
    {groups.map(([title, list]) => { const l = list.filter(hit); return l.length ? <Card key={title}><CardTitle sub={money(sum(l.map((o) => o.amount)))}>{title}</CardTitle><List>{l.map((o) => <div key={o.bill.id + o.due} className="flex items-center gap-1"><div className="min-w-0 flex-1"><BillRow o={o} onClick={() => setOpen(o)} by={o.paidBy ? name(o.paidBy) : null} /></div><QuickPay o={o} onMore={() => setOpen(o)} /></div>)}</List></Card> : null; })}
    {q && groups.every(([, l]) => !l.some(hit)) && <p className="py-6 text-center text-muted">No bill matches “{q}”.</p>}
    {business.length > 0 && <Card><CardTitle sub="Not counted in household totals">Business bills</CardTitle><List>{business.map((b) => <Row key={b.id} title={b.name} sub={everyText(b)} right={money(b.amount_cents)} onClick={() => setOpen({ bill: b, due: E.nextDate(b, today) ?? b.anchor_date, amount: b.amount_cents, status: "due", occurrenceId: null, paidOn: null, paidBy: null, transactionId: null, method: null })} />)}</List></Card>}
    {open && <PaySheet occ={open} onClose={() => setOpen(null)} />}
  </>;
}
function BillRow({ o, onClick, by }: { o: E.Occurrence; onClick: () => void; by: string | null }) {
  const { today, category } = useApp(), paid = o.status === "paid";
  return <Row onClick={onClick} lead={<Tile icon={category(o.bill.category_id)?.icon ?? "🧾"} />} muted={paid} title={o.bill.name} right={<span className={paid ? "text-muted line-through" : ""}>{money(o.amount)}</span>} sub={paid ? `Paid ${fmtDay(o.paidOn ?? o.due)}${by ? ` by ${by}` : ""}` : <span className={o.status === "overdue" ? "text-bad-ink" : ""}>{o.status === "overdue" ? `Due ${fmtDay(o.due)}, not paid` : `Due ${relativeDay(o.due, today)}`}{o.bill.autopay && " · autopay"}</span>} />;
}
function QuickPay({ o, onMore }: { o: E.Occurrence; onMore: () => void }) {
  const { run, store } = useApp();
  if (o.status === "paid") return <button type="button" className="tap grid place-items-center" aria-label={`Undo payment of ${o.bill.name}`} onClick={() => run(() => store.rpc("undo_bill_payment", { p_occurrence: o.occurrenceId }), `${o.bill.name} is unpaid again`)}><Checkmark on /></button>;
  return <button type="button" className="tap grid place-items-center" aria-label={`Mark ${o.bill.name} paid`} onClick={onMore}><Checkmark on={false} /></button>;
}
export function PaySheet({ occ, onClose }: { occ: E.Occurrence; onClose: () => void }) {
  const { data, today, store, run, name, category, toast } = useApp(), [edit, setEdit] = useState(false), [amount, setAmount] = useState(centsToInput(occ.amount)), [on, setOn] = useState(today), acct = data.accounts.find((a) => a.id === occ.bill.account_id), [record, setRecord] = useState(!acct || acct.source === "manual"), [busy, setBusy] = useState(false), b = occ.bill, cents = parseMoney(amount), paid = occ.status === "paid";
  if (edit) return <BillForm bill={b} onClose={() => { setEdit(false); onClose(); }} />;
  const history = data.bill_occurrences.filter((o) => o.bill_id === b.id && o.status === "paid").sort((x, y) => y.due_date.localeCompare(x.due_date)).slice(0, 4);
  const pay = async () => {
    if (!cents || cents < 0) return toast("Enter an amount like 120 or 120.50.", { bad: true });
    setBusy(true);
    const ok = await run(async () => {
      let t: string | null = null;
      if (record) t = (await store.insert("transactions", { account_id: acct?.id ?? null, owner_id: b.responsible_id, date: on, amount_cents: -cents, original_amount_cents: -cents, merchant: b.name, category_id: b.category_id, kind: b.pays_account_id ? "card_payment" : "expense", classification: b.is_business ? "business" : "personal", affects_balance: !!acct })).id;
      const args = { p_bill: b.id, p_due: occ.due, p_amount: cents, p_paid_on: on, p_transaction: t, p_method: "manual" };
      try { await store.rpc("mark_bill_paid", args); } catch (e) { const x = t && store.snapshot().data.transactions.find((y) => y.id === t); if (x) await store.remove("transactions", x); throw e; }
    }, `${b.name} marked paid`);
    setBusy(false); if (ok) onClose();
  };
  return <Sheet title={b.name} onClose={onClose} footer={paid ? <Button className="w-full" variant="soft" onClick={async () => { if (await run(() => store.rpc("undo_bill_payment", { p_occurrence: occ.occurrenceId }), "Marked unpaid")) onClose(); }}>Mark as unpaid</Button> : <Button className="w-full" icon={Check} busy={busy} onClick={pay}>Mark paid</Button>}>
    <div className="mb-4 flex items-center gap-3"><Tile icon={category(b.category_id)?.icon ?? "🧾"} /><div className="flex-1"><p className="fig text-2xl">{money(occ.amount)}</p><p className="text-sm text-muted">{everyText(b)} · {paid ? `paid ${fmtDay(occ.paidOn ?? occ.due)}${occ.method === "matched" || occ.method === "auto" ? ", matched to a transaction" : ""}` : `due ${fmtDayYear(occ.due)}`}</p></div><Button small variant="soft" onClick={() => setEdit(true)}>Edit</Button></div>
    {!paid && <div className="grid grid-cols-2 gap-3"><Field label="Amount paid">{(p) => <MoneyInput {...p} value={amount} onChange={setAmount} />}</Field><Field label="Paid on">{(p) => <input {...p} type="date" className={field} value={on} max={today} onChange={(e) => setOn(e.target.value || today)} />}</Field>
      <div className="col-span-2"><Toggle checked={record} onChange={setRecord} label="Add it to transactions" hint={acct ? (acct.source === "manual" ? `Lowers the ${acct.nickname ?? acct.name} balance.` : "Your bank will bring this payment in by itself, so leave this off.") : "So it counts toward this month's spending."} /></div></div>}
    <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">{([["Responsible", name(b.responsible_id)], ["Account", acct ? acct.nickname ?? acct.name : "Not set"], ["Autopay", b.autopay ? "On" : "Off"], ["Category", category(b.category_id)?.name ?? "None"]] as const).map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="font-medium">{v}</dd></div>)}</dl>
    {b.notes && <p className="mt-4 whitespace-pre-wrap text-sm">{b.notes}</p>}
    {history.length > 0 && <div className="mt-5"><h3 className="font-semibold">Past payments</h3><List>{history.map((h) => <Row key={h.id} title={fmtDayYear(h.due_date)} right={money(h.amount_cents)} />)}</List></div>}
  </Sheet>;
}
export function BillForm({ bill, onClose, subscription, defaults, saved }: { bill?: Bill; onClose: () => void; subscription?: boolean; defaults?: object; saved?: (b: Bill) => Promise<unknown> | void }) {
  const o = useOptions(), { today, store, data } = useApp(), isSub = subscription ?? bill?.is_subscription;
  const fields: FieldDef[] = [{ k: "name", label: "Name", required: true, placeholder: isSub ? "Streaming service" : "Electric" }, { k: "amount_cents", label: "Amount", type: "money", required: true, half: true }, { k: "frequency", label: "Repeats", type: "select", options: FREQ, required: true, half: true },
    { k: "interval_count", label: "Every", type: "number", min: 1, max: 365, required: true, half: true, when: (v) => v.frequency === "custom" }, { k: "interval_unit", label: "Unit", type: "select", options: [["day", "Days"], ["week", "Weeks"], ["month", "Months"]], required: true, half: true, when: (v) => v.frequency === "custom" },
    { k: "anchor_date", label: bill ? "First due date" : "Next due date", type: "date", required: true, half: true }, { k: "end_date", label: "Ends (optional)", type: "date", half: true, when: (v) => v.frequency !== "once" },
    { k: "category_id", label: "Category", type: "select", options: o.categories, none: "None" }, { k: "responsible_id", label: "Who handles it", type: "select", options: o.owners, none: "Shared", half: true }, { k: "account_id", label: "Paid from", type: "select", options: o.accounts("checking", "savings", "cash", "credit"), none: "Not set", half: true },
    { k: "pays_account_id", label: "Pays off a card or loan", type: "select", options: o.accounts("credit", "loan"), none: "No", hint: "Choosing one keeps the payment from being counted as new spending.", when: () => o.accounts("credit", "loan").length > 0 },
    { k: "autopay", label: "Autopay", type: "toggle" }, { k: "is_essential", label: "Essential", type: "toggle", hint: "You'd keep paying this if income stopped." }, { k: "is_business", label: "Business bill", type: "toggle", hint: "Kept out of household totals." }, { k: "reminder_days", label: "Remind me, days before", type: "days", hint: "For example 7, 3, 1. Leave blank to use your usual reminders." }, { k: "notes", label: "Notes", type: "textarea" }];
  return <EntityForm table="bills" row={bill} title={bill ? `Edit ${bill.name}` : isSub ? "Add a subscription" : "Add a bill"} fields={fields} onClose={onClose} deleteName={bill?.name} deleteBody="Past payments stay in your history." defaults={{ frequency: "monthly", interval_count: 1, interval_unit: "month", anchor_date: today, autopay: false, is_essential: !isSub, is_business: false, is_subscription: !!isSub, active: true, ...defaults }}
    saved={async (b) => { if (b.is_subscription && !data.subscriptions.some((s) => s.bill_id === b.id)) await store.insert("subscriptions", { bill_id: b.id, status: "active", detected: !!defaults, merchant_key: E.merchantKey(b.name) || null }); await saved?.(b); }}
    finish={(v) => ({ ...v, interval_count: v.interval_count ?? 1, interval_unit: v.interval_unit ?? "month" })} />;
}
const SUB: Record<Subscription["status"], ["good" | "info" | "warn", string]> = { active: ["good", "Active"], paused: ["info", "Paused"], canceled: ["info", "Canceled"], review: ["warn", "Under review"] };
function Subscriptions() {
  const { data, today, run, store, save } = useApp(), [open, setOpen] = useState<string | null>(null), [track, setTrack] = useState<E.Detected | null>(null), [edit, setEdit] = useState<Bill | null>(null), [skip, setSkip] = useState<string[]>([]);
  const found = useCalc((d, t) => E.detectSubscriptions(d, t)).filter((f) => !skip.includes(f.key)), rows = data.subscriptions.flatMap((s) => { const b = data.bills.find((x) => x.id === s.bill_id); return b ? [{ s, b, m: E.monthlyCents(b.amount_cents, b), y: E.annualCents(b.amount_cents, b) }] : []; }).sort((a, b) => b.y - a.y), on = rows.filter((r) => r.s.status === "active" || r.s.status === "review"), cur = rows.find((r) => r.s.id === open);
  const set = (r: (typeof rows)[0], status: Subscription["status"]) => run(async () => { const live = status === "active" || status === "review"; if (await save("subscriptions", r.s, { status, canceled_at: status === "canceled" ? today : null }) && r.b.active !== live) await save("bills", r.b, { active: live }); }, `${r.b.name}: ${SUB[status][1].toLowerCase()}`);
  return <>
    <Hero><p className="text-hero-muted">{on.length} active subscription{on.length === 1 ? "" : "s"}</p><p><span className="fig text-5xl">{money(sum(on.map((r) => r.m)))}</span> <span className="text-lg text-hero-muted">a month</span></p><p className="mt-1 text-hero-muted">That&apos;s <b className="num text-hero-ink">{money(sum(on.map((r) => r.y)))}</b> a year.</p></Hero>
    {found.length > 0 && <Card><CardTitle sub="Charges that repeat on a steady schedule">Possible subscriptions</CardTitle><List>{found.map((f) => <div key={f.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3"><div className="min-w-40 flex-1"><p className="font-medium">{f.name}</p><p className="text-sm text-muted">{money(f.amount)} {everyText({ frequency: f.frequency, interval_count: 1, interval_unit: "month" }).toLowerCase()} · seen {f.count} times</p></div><Button small variant="soft" onClick={() => setSkip([...skip, f.key])}>Not now</Button><Button small onClick={() => setTrack(f)}>Track it</Button></div>)}</List></Card>}
    {rows.length ? <Card><List>{rows.map((r) => <Row key={r.s.id} onClick={() => setOpen(r.s.id)} muted={!r.b.active} lead={<Tile icon={<span className="text-base font-bold">{r.b.name.slice(0, 1)}</span>} />} title={r.b.name} sub={<Badge tone={SUB[r.s.status][0]}>{SUB[r.s.status][1]}</Badge>} right={money(r.m)} rightSub={`${money(r.y)} a year`} />)}</List></Card> : !found.length && <Empty icon="🔁" title="No subscriptions yet">Add one with the plus button. Once you have a few months of transactions, repeating charges are spotted for you.</Empty>}
    {cur && <Sheet title={cur.b.name} onClose={() => setOpen(null)} footer={<Button className="w-full" variant="soft" onClick={() => { setEdit(cur.b); setOpen(null); }}>Edit details</Button>}><div className="grid grid-cols-2 gap-2"><Stat label="A month" value={money(cur.m)} /><Stat label="A year" value={money(cur.y)} /></div><h3 className="mb-2 mt-5 font-semibold">Status</h3><div className="grid grid-cols-2 gap-2">{(Object.keys(SUB) as Subscription["status"][]).map((k) => <Button key={k} variant={cur.s.status === k ? "primary" : "soft"} aria-pressed={cur.s.status === k} onClick={() => set(cur, k)}>{SUB[k][1]}</Button>)}</div><p className="mt-4 text-sm text-muted">This only updates your records. To stop being charged, cancel with the company itself.</p></Sheet>}
    {track && <BillForm subscription onClose={() => setTrack(null)} defaults={{ name: track.name, amount_cents: track.amount, frequency: track.frequency, anchor_date: track.next, category_id: track.categoryId, is_essential: false }} />}
    {edit && <BillForm bill={edit} onClose={() => setEdit(null)} />}
  </>;
}
function Calendar() {
  const { today } = useApp(), [m, setM] = useState(monthStart(today)), [day, setDay] = useState(today), [open, setOpen] = useState<E.Occurrence | null>(null), all = useCalc((d, t) => E.billOccurrences(d, m, monthEnd(m), t).filter((o) => !o.bill.is_business && o.status !== "skipped"), [m]);
  const pads = dayOfWeek(m), on = all.filter((o) => o.due === day), move = (n: number) => { const x = addMonths(m, n); setM(x); setDay(x === monthStart(today) ? today : x); };
  return <><Card><div className="mb-3 flex items-center justify-between"><IconButton icon={ChevronLeft} label="Previous month" className="bg-sunken" onClick={() => move(-1)} /><h2 className="font-semibold" aria-live="polite">{fmtMonth(m)}</h2><IconButton icon={ChevronRight} label="Next month" className="bg-sunken" onClick={() => move(1)} /></div>
    <div className="grid grid-cols-7 gap-1 text-center">{[0, 1, 2, 3, 4, 5, 6].map((i) => <span key={i} className="pb-1 text-xs font-medium text-muted">{fmtWeekday(addDays("2027-01-03", i))}</span>)}{Array.from({ length: pads }, (_, i) => <span key={`p${i}`} />)}
      {Array.from({ length: daysInMonth(m) }, (_, i) => { const d = addDays(m, i), l = all.filter((o) => o.due === d), tone = l.some((o) => o.status === "overdue") ? "bg-bad" : l.length && l.every((o) => o.status === "paid") ? "bg-good" : "bg-warn"; return <button key={d} type="button" aria-pressed={d === day} aria-label={`${fmtDay(d)}${l.length ? `, ${l.length} bill${l.length > 1 ? "s" : ""}, ${money(sum(l.map((o) => o.amount)))}` : ""}`} onClick={() => setDay(d)} className={cx("num flex aspect-square min-h-11 flex-col items-center justify-center gap-1 rounded-2xl text-base", d === day ? "bg-accent font-bold text-on-accent" : d === today ? "bg-accent-soft font-bold text-accent-ink" : "")}>{i + 1}<span className={cx("size-1.5 rounded-full", l.length ? (d === day ? "bg-on-accent" : tone) : "bg-transparent")} /></button>; })}</div>
    <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">{[["bg-good", "Paid"], ["bg-warn", "Due"], ["bg-bad", "Overdue"]].map(([c, n]) => <span key={n} className="flex items-center gap-1.5"><span className={cx("size-2 rounded-full", c)} />{n}</span>)}</p></Card>
    <Card><CardTitle sub={on.length ? money(sum(on.map((o) => o.amount))) : undefined}>{fmtDayYear(day)}</CardTitle>{on.length ? <List>{on.map((o) => <BillRow key={o.bill.id} o={o} by={null} onClick={() => setOpen(o)} />)}</List> : <p className="text-muted">No bills on this day.</p>}</Card>{open && <PaySheet occ={open} onClose={() => setOpen(null)} />}</>;
}

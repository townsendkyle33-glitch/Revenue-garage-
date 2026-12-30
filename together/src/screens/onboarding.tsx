"use client";
import { ArrowLeft, Check, Landmark, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { brand } from "@/config";
import { useApp } from "@/components/app-context";
import { Logo } from "@/components/logo";
import { Avatar } from "@/components/shell";
import { Button, Card, cx, field, Field, List, Notice, Row, Tile } from "@/components/ui";
import { monthStart } from "@/lib/dates";
import { everyText } from "@/lib/labels";
import { money } from "@/lib/money";
import { AccountForm, useBankLink } from "./accounts";
import { BillForm } from "./bills";
import { BudgetSetup } from "./budget";
import { GoalForm } from "./goals";
import { SourceForm } from "./income";
import { Appearance, Invite, NotificationPage, ProfilePage } from "./settings";

const STEPS: [string, string][] = [["Your household", "Everything here is shared by the two of you."], ["Invite your partner", "You'll both see and edit the same information."], ["Make it yours", "Your colors and theme are only for you. Your partner picks their own."], ["Where your money is", "Add what's in each account today. You can connect a bank instead if it's set up."], ["Money coming in", "Regular pay, or commission with a low, expected and high amount."], ["Bills and subscriptions", "Add the big ones first. The rest can wait."], ["Monthly spending", "Set an amount for the envelopes you want to watch. Leave the others at zero."], ["What you're saving for", "Goals you share, and goals of your own."], ["What to tell you", "Good defaults are already on."], ["Ready", "Here's what you've set up."]];
export default function Onboarding() {
  const { data, prefs, save, me, partner, people, today, go, store } = useApp(), [step, setStep] = useState(Math.min(prefs.onboarding_step, STEPS.length - 1)), [form, setForm] = useState<"account" | "income" | "bill" | "sub" | "goal" | null>(null), h = data.households[0], [name, setName] = useState(h.name), bank = useBankLink(() => void store.refresh());
  const to = (n: number) => { setStep(n); window.scrollTo(0, 0); if (n > prefs.onboarding_step) void save("user_preferences", prefs, { onboarding_step: n }); };
  const finish = async () => { if (await save("user_preferences", prefs, { onboarding_step: STEPS.length, onboarding_completed_at: new Date().toISOString() })) go("/"); };
  const next = async () => { if (step === 0 && name.trim() && name.trim() !== h.name && !(await save("households", h, { name: name.trim() }))) return; if (step === STEPS.length - 1) return finish(); to(step + 1); };
  const count = (n: number, one: string, many = one + "s") => `${n || "No"} ${n === 1 ? one : many}`, period = data.budget_periods.find((p) => p.month === monthStart(today))?.id, budgeted = data.budgets.filter((b) => b.period_id === period && b.amount_cents > 0).length;
  const body: ReactNode[] = [
    <Card key={0}><Field label="Household name">{(p) => <input {...p} className={field} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field><div className="mt-5 flex -space-x-2">{people.map((p) => <Avatar key={p.user_id} who={p} size={52} />)}</div></Card>,
    <Card key={1}>{partner ? <Notice tone="good">{partner.display_name} has joined.</Notice> : <Invite />}</Card>,
    <div key={2} className="space-y-4"><ProfilePage /><Appearance /></div>,
    <Adder key={3} rows={data.accounts.map((a) => <Row key={a.id} lead={<Tile icon="🏦" />} title={a.nickname ?? a.name} right={money(a.current_balance_cents)} />)} onAdd={() => setForm("account")} label="Add an account">{bank.available && <Button variant="soft" className="w-full bg-card!" icon={Landmark} busy={bank.busy} onClick={() => bank.start()}>Connect a bank{bank.sandbox ? " (test mode)" : ""}</Button>}{bank.ui}</Adder>,
    <Adder key={4} rows={data.income_sources.map((s) => <Row key={s.id} lead={<Tile icon="💵" />} title={s.name} sub={everyText(s)} right={money(s.expected_cents)} />)} onAdd={() => setForm("income")} label="Add income" />,
    <Adder key={5} rows={data.bills.map((b) => <Row key={b.id} lead={<Tile icon={data.categories.find((c) => c.id === b.category_id)?.icon ?? "🧾"} />} title={b.name} sub={everyText(b)} right={money(b.amount_cents)} />)} onAdd={() => setForm("bill")} label="Add a bill"><Button variant="soft" className="w-full bg-card!" icon={Plus} onClick={() => setForm("sub")}>Add a subscription</Button></Adder>,
    <Card key={6}><BudgetSetup month={monthStart(today)} onDone={() => to(7)} /></Card>,
    <Adder key={7} rows={data.financial_goals.map((g) => <Row key={g.id} lead={<Tile icon={g.icon} />} title={g.name} sub={g.scope === "shared" ? "Shared" : people.find((p) => p.user_id === g.owner_id)?.display_name} right={money(g.target_cents)} />)} onAdd={() => setForm("goal")} label="Add a goal" />,
    <div key={8} className="space-y-4"><NotificationPage compact /></div>,
    <Card key={9}><List>{([[count(people.length, "member"), people.length > 1], [count(data.accounts.length, "account"), !!data.accounts.length], [count(data.income_sources.length, "income source"), !!data.income_sources.length], [count(data.bills.length, "bill"), !!data.bills.length], [count(budgeted, "budget"), !!budgeted], [count(data.financial_goals.length, "goal"), !!data.financial_goals.length]] as [string, boolean][]).map(([l, ok], i) => <Row key={i} lead={<span className={cx("grid size-7 place-items-center rounded-full", ok ? "bg-good text-card" : "bg-sunken")}>{ok && <Check className="size-4" strokeWidth={3} aria-hidden />}</span>} title={l} sub={ok ? undefined : "You can add this later"} />)}</List></Card>,
  ];
  const optional = step > 0 && step < STEPS.length - 1;
  return <div className="mx-auto min-h-dvh w-full max-w-xl px-4 pb-36 pt-[calc(1.25rem+env(safe-area-inset-top))] sm:px-6"><div className="mb-6 flex items-center justify-between"><Logo name /><button type="button" className="tap px-2 font-semibold text-muted" onClick={finish}>Finish later</button></div>
    <div role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={step + 1} className="flex gap-1">{STEPS.map((_, i) => <span key={i} className={cx("h-1.5 flex-1 rounded-full transition", i <= step ? "bg-accent" : "bg-line")} />)}</div>
    <main id="main"><p className="mt-6 text-sm font-semibold text-muted">Step {step + 1} of {STEPS.length}</p><h1 className="mt-1 text-[32px] font-bold leading-tight tracking-tight">{step === 0 ? `Welcome, ${me.display_name}` : STEPS[step][0]}</h1><p className="mb-6 mt-2 text-lg text-muted">{step === 0 ? `${brand.name} keeps your money in one place. ${STEPS[0][1]}` : STEPS[step][1]}</p>{body[step]}</main>
    <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-page/95 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur"><div className="mx-auto flex max-w-xl gap-3">{step > 0 && <Button variant="soft" className="bg-card!" aria-label="Back" icon={ArrowLeft} onClick={() => to(step - 1)}><span className="sr-only">Back</span></Button>}{optional && step !== 6 && <Button variant="ghost" className="flex-1" onClick={() => to(step + 1)}>Skip</Button>}{step === 6 ? <Button variant="soft" className="flex-1 bg-card!" onClick={() => to(7)}>Skip for now</Button> : <Button className="flex-1" onClick={next}>{step === STEPS.length - 1 ? "Open my dashboard" : "Continue"}</Button>}</div></div>
    {form === "account" && <AccountForm onClose={() => setForm(null)} />}{form === "income" && <SourceForm onClose={() => setForm(null)} />}{(form === "bill" || form === "sub") && <BillForm subscription={form === "sub"} onClose={() => setForm(null)} />}{form === "goal" && <GoalForm onClose={() => setForm(null)} />}
  </div>;
}
const Adder = ({ rows, onAdd, label, children }: { rows: ReactNode[]; onAdd: () => void; label: string; children?: ReactNode }) => <div className="space-y-3">{rows.length > 0 && <Card className="py-2"><List>{rows}</List></Card>}<Button className={rows.length ? "w-full bg-card!" : "w-full"} variant={rows.length ? "soft" : "primary"} icon={Plus} onClick={onAdd}>{rows.length ? "Add another" : label}</Button>{children}</div>;

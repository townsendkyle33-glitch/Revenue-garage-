"use client";
import { ArrowUp, Check, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useApp } from "@/components/app-context";
import { L, Page } from "@/components/shell";
import { Badge, Button, Card, cx, field, Notice } from "@/components/ui";
import { answer, SUGGESTIONS } from "@/lib/advisor/builtin";
import type { Source } from "@/lib/advisor/facts";
import type { Proposal } from "@/lib/advisor/proposals";
import { api } from "@/lib/api";
import { fmtDayYear, monthStart } from "@/lib/dates";
import { money } from "@/lib/money";
import { toStoreError } from "@/lib/store/types";

type Msg = { role: "user" | "assistant"; content: string; sources?: Source[]; proposals?: Proposal[]; engine?: "ai" | "builtin"; note?: string };
// Kept only in memory for this visit, so conversations about money aren't left on the device.
let session: { user: string; msgs: Msg[] } = { user: "", msgs: [] };
export default function Advisor() {
  const { services, demo, data, today, store } = useApp(), ai = !demo && !!services?.ai && data.households[0].ai_enabled, [msgs, setMsgs] = useState<Msg[]>(() => (session.user === store.userId ? session.msgs : [])), [q, setQ] = useState(""), [busy, setBusy] = useState(false), end = useRef<HTMLDivElement>(null);
  useEffect(() => { session = { user: store.userId, msgs }; if (msgs.length) end.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [msgs, store.userId]);
  const send = async (text: string) => {
    const t = text.trim().slice(0, 4000); if (!t || busy) return;
    const next = [...msgs, { role: "user" as const, content: t }]; setMsgs(next); setQ("");
    if (!ai) { const a = answer(t, { data, today }); return setMsgs([...next, { role: "assistant", content: a.text, sources: a.sources, engine: "builtin" }]); }
    setBusy(true);
    try { const h = next.slice(-19); const r = await api<{ text: string; sources: Source[]; proposals: Proposal[]; engine: "ai" | "builtin"; note?: string }>("/api/advisor", { messages: h.slice(h.findIndex((m) => m.role === "user")).map((m) => ({ role: m.role, content: m.content.slice(0, 4000) })) }); setMsgs([...next, { role: "assistant", content: r.text, ...r }]); }
    catch (e) { const a = answer(t, { data, today }); setMsgs([...next, { role: "assistant", content: a.text, sources: a.sources, engine: "builtin", note: toStoreError(e).message }]); }
    setBusy(false);
  };
  return <Page title="Advisor">
    {!msgs.length && <><Card><div className="flex gap-3"><Sparkles className="mt-1 size-5 shrink-0 text-accent-ink" aria-hidden /><div><p className="text-xl font-semibold leading-snug tracking-tight">Ask about your money</p><p className="mt-1 text-muted">Every figure comes from the same calculations as the rest of the app, with a link to where you can check it. {ai ? "AI writes the explanation. It can't change anything without your OK." : "This is the built-in advisor, which works without any AI service."}</p></div></div></Card><div className="space-y-2">{SUGGESTIONS.map((s) => <button key={s} type="button" onClick={() => send(s)} className="block min-h-13 w-full rounded-2xl bg-card px-4 py-3 text-left font-medium">{s}</button>)}</div></>}
    <div className="space-y-4" aria-live="polite">{msgs.map((m, i) => m.role === "user" ? <p key={i} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-3xl rounded-br-lg bg-accent px-4 py-3 text-on-accent">{m.content}</p> : <div key={i} className="max-w-[94%] space-y-3"><Card className="rounded-bl-lg"><p className="num whitespace-pre-wrap leading-relaxed">{m.content}</p>{!!m.sources?.length && <p className="mt-3 flex flex-wrap items-center gap-x-3 text-sm text-muted">Based on {[...new Map(m.sources.map((s) => [s.label, s])).values()].map((s) => <L key={s.label} to={s.link} className="inline-flex min-h-9 items-center font-semibold text-accent-ink underline underline-offset-2">{s.label}</L>)}</p>}{m.note && <p className="mt-2 text-sm text-muted">{m.note}</p>}</Card>{m.proposals?.map((p, j) => <ProposalCard key={j} p={p} />)}</div>)}{busy && <Card className="w-fit rounded-bl-lg"><p className="text-muted [animation:shimmer_1.2s_infinite]">Checking your numbers…</p></Card>}<div ref={end} className="scroll-mb-48" /></div>
    <form className="sticky bottom-[calc(6.25rem+env(safe-area-inset-bottom))] z-10 flex items-end gap-2 rounded-[26px] border border-line bg-card p-1.5 shadow-lg lg:bottom-6" onSubmit={(e) => { e.preventDefault(); void send(q); }}><label className="sr-only" htmlFor="ask">Your question</label><input id="ask" autoComplete="off" enterKeyHint="send" className={cx(field, "rounded-[20px] bg-transparent focus:ring-0")} placeholder="Can we afford…" value={q} onChange={(e) => setQ(e.target.value)} /><button type="submit" aria-label="Send" disabled={!q.trim() || busy} className="grid size-12 shrink-0 place-items-center rounded-full bg-accent text-on-accent disabled:opacity-40"><ArrowUp className="size-5" aria-hidden /></button></form>
    <p className="text-center text-sm text-muted">General information, not professional financial advice.</p>
  </Page>;
}
function ProposalCard({ p }: { p: Proposal }) {
  const { data, store, save, run, today } = useApp(), [done, setDone] = useState<"" | "saved" | "no">(""), goal = p.type !== "budget" ? data.financial_goals.find((g) => g.id === p.goalId) : null;
  const title = p.type === "budget" ? `${p.category} budget` : p.type === "goal_target" ? `${p.goal} target` : `${p.goal} finish date`, f = (v: number | string | null) => (v === null ? "none" : typeof v === "number" ? money(v) : fmtDayYear(v));
  const apply = () => run(async () => {
    if (p.type === "budget") { const id = await store.rpc<string>("ensure_budget_period", { p_month: monthStart(today) }), b = store.snapshot().data.budgets.find((x) => x.period_id === id && x.category_id === p.categoryId && !x.owner_id); if (b) { if (!(await save("budgets", b, { amount_cents: p.to }))) return; } else await store.insert("budgets", { period_id: id, category_id: p.categoryId, amount_cents: p.to }); }
    else if (goal && !(await save("financial_goals", goal, p.type === "goal_target" ? { target_cents: p.to } : { target_date: p.to }))) return;
    setDone("saved");
  });
  return <Card><Badge>Suggestion</Badge><p className="mt-2 font-semibold">{title}: <span className="num">{f(p.from)} to {f(p.to)}</span></p><p className="mt-1 text-muted">{p.reason}</p>{done === "saved" ? <div className="mt-3"><Notice tone="good">Saved.</Notice></div> : done === "no" ? <p className="mt-3 text-sm text-muted">Dismissed. Nothing changed.</p> : <div className="mt-4 flex gap-2"><Button small variant="soft" onClick={() => setDone("no")}>No thanks</Button><Button small icon={Check} onClick={apply}>Save this change</Button></div>}</Card>;
}

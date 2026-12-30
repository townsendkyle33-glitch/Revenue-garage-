"use client";
import { Activity, BarChart3, Briefcase, Bell, CalendarDays, CreditCard, Gauge, Home, Landmark, LineChart, PiggyBank, Receipt, Settings, Sparkles, Target, Wallet, WifiOff, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { brand } from "@/config";
import { useApp, useFile, type Person } from "./app-context";
import { Logo } from "./logo";
import { Button, cx, Sheet } from "./ui";

export const MAIN: [string, string, LucideIcon][] = [["/", "Home", Home], ["/budget", "Budget", Wallet], ["/bills", "Bills", CalendarDays], ["/goals", "Goals", Target], ["/advisor", "Advisor", Sparkles]];
export const MORE: [string, string, LucideIcon, string][] = [["/transactions", "Transactions", Receipt, "Search, sort and correct"], ["/accounts", "Accounts", Landmark, "Balances and bank connections"], ["/income", "Income", PiggyBank, "Expected, received and how to split it"], ["/business", "Business", Briefcase, "Kept apart from household money"], ["/runway", "Runway", Gauge, "How long your cash lasts"], ["/net-worth", "Net worth", LineChart, "What you own and owe"], ["/debt", "Debt", CreditCard, "Payoff dates and strategies"], ["/reports", "Reports", BarChart3, "Weekly, monthly and yearly, plus meetings"], ["/activity", "Activity", Activity, "Who changed what"], ["/notifications", "Notifications", Bell, "Everything you've been told"], ["/settings", "Settings", Settings, "Appearance, alerts, security, export"]];

export function L({ to, children, className, ...p }: { to: string; children: ReactNode; className?: string; "aria-current"?: "page"; "aria-label"?: string }) {
  const { go, base } = useApp();
  return <a {...p} href={base + (to === "/" ? "" : to)} className={className} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(to); }}>{children}</a>;
}
/** Shown on every demo screen, so invented figures can never pass for real ones. */
export function DemoBanner() {
  const { demo, store, partner } = useApp(); if (!demo) return null;
  return <div className="no-print sticky top-0 z-30 flex items-center justify-center gap-3 bg-warn-soft px-4 pb-2 pt-[calc(.5rem+env(safe-area-inset-top))] text-sm text-warn-ink"><span><b>Demo.</b> Invented people and numbers. Nothing is saved.</span><button type="button" className="min-h-9 shrink-0 rounded-full bg-card px-3 font-semibold text-ink" onClick={() => (store as unknown as { switchUser: () => void }).switchUser()}>View as {partner?.display_name}</button></div>;
}
export function Avatar({ who, size = 36 }: { who: Person; size?: number }) {
  const url = useFile(who.avatar_path);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt="" width={size} height={size} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size, boxShadow: `0 0 0 2px ${who.color}` }} /> : <span aria-hidden className="grid shrink-0 place-items-center rounded-full font-bold" style={{ width: size, height: size, fontSize: size * 0.4, background: `color-mix(in srgb, ${who.color} 22%, var(--card))`, color: "var(--ink)", boxShadow: `inset 0 0 0 2px ${who.color}` }}>{who.display_name.slice(0, 1).toUpperCase()}</span>;
}
const Dot = ({ n }: { n: number }) => (n ? <span className="absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-bad-soft px-1 text-xs font-bold text-bad-ink ring-2 ring-page" aria-hidden>{n > 9 ? "9+" : n}</span> : null);
export function Page({ title, children, action, wide }: { title: string; children: ReactNode; action?: ReactNode; wide?: boolean }) {
  const { me, data, demo } = useApp(), unread = data.notifications.filter((n) => n.user_id === me.user_id && n.in_app && !n.read_at).length;
  useEffect(() => { document.title = `${title} · ${brand.name}`; }, [title]);
  return <div className={cx("mx-auto w-full px-4 pb-32 pt-[calc(1rem+env(safe-area-inset-top))] sm:px-6 lg:pb-12 lg:pt-8", wide ? "max-w-5xl" : "max-w-3xl", demo && "max-lg:pt-4")}>
    <header className="mb-5 flex min-h-11 items-center justify-between gap-3"><h1 className={cx("min-w-0 truncate font-bold tracking-tight", title.length > 10 && action ? "text-2xl" : "text-[28px]")}>{title}</h1><div className="no-print flex shrink-0 items-center gap-1.5">{action}<L to="/notifications" aria-label={unread ? `Notifications, ${unread > 9 ? "9+" : unread} unread` : "Notifications"} className="tap relative grid place-items-center rounded-full bg-card"><Bell className="size-5" aria-hidden /><Dot n={unread} /></L><L to="/more" aria-label="Menu" className="tap grid place-items-center rounded-full lg:hidden"><Avatar who={me} size={38} /></L></div></header>
    <main id="main" className="space-y-4">{children}</main>
  </div>;
}
export function Shell({ children }: { children: ReactNode }) {
  const { path, snap, demo, me, data } = useApp(), here = (to: string) => (to === "/" ? path === "/" : path.startsWith(to));
  const stale = data.bank_connections.filter((c) => c.status === "needs_reauth" || c.status === "error").length;
  return <div className="lg:flex">
    <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-card focus:px-4 focus:py-3">Skip to content</a>
    <nav aria-label="All sections" className="no-print sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line px-3 py-6 lg:flex">
      <div className="mb-5 px-3"><Logo name /></div>
      {[...MAIN, ...MORE].map(([to, name, I], i) => <L key={to} to={to} aria-current={here(to) ? "page" : undefined} className={cx("flex min-h-11 items-center gap-3 rounded-2xl px-3 font-medium", i === MAIN.length && "mt-4", here(to) ? "bg-accent-soft font-semibold text-accent-ink" : "text-muted hover:bg-sunken")}><I className="size-5" aria-hidden />{name}</L>)}
    </nav>
    <div className="min-w-0 flex-1">
      <DemoBanner />
      {!demo && !snap.online && <div role="alert" className="no-print sticky top-0 z-30 flex items-center justify-center gap-2 bg-warn-soft px-4 pb-2 pt-[calc(.5rem+env(safe-area-inset-top))] text-sm font-medium text-warn-ink"><WifiOff className="size-4" aria-hidden />You&apos;re offline. Figures are from {snap.loadedAt ? new Date(snap.loadedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "earlier"} and changes can&apos;t be saved.</div>}
      {!demo && snap.online && !snap.connected && snap.loadedAt && <Reconnecting />}
      {stale > 0 && path === "/" && <div className="no-print mx-auto max-w-3xl px-4 pt-4 sm:px-6"><L to="/accounts" className="flex min-h-11 items-center justify-between rounded-2xl bg-warn-soft px-4 py-2 text-sm text-warn-ink"><span>{stale === 1 ? "A bank connection needs" : `${stale} bank connections need`} attention, so some balances are out of date.</span><b>Fix</b></L></div>}
      {children}
    </div>
    <nav aria-label="Main" className="no-print fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-page via-page/90 to-transparent px-3 pb-[max(.75rem,env(safe-area-inset-bottom))] pt-6 lg:hidden"><div className="mx-auto flex max-w-md justify-between rounded-[26px] border border-line bg-card p-1.5 shadow-[0_8px_30px_rgb(0_0_0/.12)]">{MAIN.map(([to, name, I]) => <L key={to} to={to} aria-current={here(to) ? "page" : undefined} className={cx("flex min-h-13 flex-1 flex-col items-center justify-center gap-0.5 rounded-[20px] text-xs font-semibold transition", here(to) ? "bg-accent-soft text-accent-ink" : "text-muted")}><I className="size-5.5" strokeWidth={here(to) ? 2.4 : 2} aria-hidden />{name}</L>)}</div></nav>
    <Celebrate key={me.user_id} />
  </div>;
}
/** Only shown if live updates stay down for a few seconds, so a brief reconnect isn't noise. */
function Reconnecting() { const [show, set] = useState(false); useEffect(() => { const t = setTimeout(() => set(true), 6000); return () => clearTimeout(t); }, []); return show ? <div className="no-print bg-sunken px-4 py-1.5 text-center text-sm text-muted">Reconnecting live updates. Your partner&apos;s changes may take a moment to appear.</div> : null; }

const SAY: Record<number, string> = { 0: "First contribution", 25: "A quarter of the way", 50: "Halfway there", 75: "Three quarters done", 90: "Almost there", 100: "Goal complete" };
function Celebrate() {
  const { data, people } = useApp(), known = useRef<Set<string> | null>(null), [q, setQ] = useState<{ goal: string; icon: string; m: number }[]>([]);
  useEffect(() => {
    const keys = data.goal_milestones.map((m) => `${m.goal_id}|${m.milestone}`);
    if (known.current) {
      const best = new Map<string, number>();
      for (const m of data.goal_milestones) if (!known.current.has(`${m.goal_id}|${m.milestone}`)) best.set(m.goal_id, Math.max(best.get(m.goal_id) ?? -1, m.milestone));
      const add = [...best].flatMap(([id, m]) => { const g = data.financial_goals.find((x) => x.id === id); return g ? [{ goal: g.name, icon: g.icon, m }] : []; });
      // Milestones can arrive a moment apart; one contribution should celebrate only the highest.
      if (add.length) setQ((x) => add.reduce((l, n) => (l.some((y) => y.goal === n.goal) ? l.map((y) => (y.goal === n.goal && y.m < n.m ? n : y)) : [...l, n]), x)); // eslint-disable-line react-hooks/set-state-in-effect
    }
    known.current = new Set(keys);
  }, [data.goal_milestones, data.financial_goals]);
  const c = q[0]; if (!c) return null;
  const colors = [...people.map((p) => p.color), "var(--accent)", "var(--accent-2)"];
  return <><div aria-hidden className="pointer-events-none fixed inset-0 z-50 overflow-hidden">{Array.from({ length: 44 }, (_, i) => <span key={i} className="confetti" style={{ left: `${(i * 37) % 100}%`, background: colors[i % colors.length], "--dx": `${((i * 53) % 160) - 80}px`, "--r": `${(i * 97) % 900}deg`, "--t": `${2.2 + (i % 7) * 0.25}s`, "--d": `${(i % 9) * 0.07}s` } as React.CSSProperties} />)}</div>
    <Sheet title={SAY[c.m]} onClose={() => setQ((x) => x.slice(1))} footer={<Button className="w-full" onClick={() => setQ((x) => x.slice(1))}>{c.m === 100 ? "We did it" : "Keep going"}</Button>}><div className="py-4 text-center"><p className="text-6xl" aria-hidden>{c.icon}</p><p className="fig mt-4 text-3xl">{c.m === 0 ? "You're under way" : `${c.m}%`}</p><p className="mt-1 text-muted">{c.goal}</p></div></Sheet></>;
}

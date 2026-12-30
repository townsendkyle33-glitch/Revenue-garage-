"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Category, Member, Preferences, Profile, TableName, Tables } from "@/lib/types";
import { DEFAULT_THEME } from "@/lib/theme";
import { clashes, toStoreError, type Patch, type Snapshot, type Store } from "@/lib/store/types";
import { label as fieldLabel, show } from "@/lib/labels";
import { Button, Sheet } from "./ui";

export type Person = Member & Profile;
export type Services = { plaid: { environment: string; mocked: boolean } | null; push: boolean; ai: boolean; cron: boolean };
type Toast = { id: number; text: string; bad?: boolean; undo?: () => void };
type Confirm = { title: string; body: string; action: string; danger?: boolean };
type App = {
  store: Store; snap: Snapshot; data: Snapshot["data"]; today: string; base: string; path: string; query: URLSearchParams; services: Services | null;
  me: Person; partner: Person | null; people: Person[]; person: (id: string | null | undefined) => Person | undefined; name: (id: string | null | undefined, none?: string) => string;
  category: (id: string | null | undefined) => Category | undefined; prefs: Preferences; demo: boolean;
  go: (to: string, replace?: boolean) => void;
  toast: (text: string, o?: { bad?: boolean; undo?: () => void }) => void;
  confirm: (c: Confirm) => Promise<boolean>;
  /** Runs a change, reports a failure in plain words, and answers whether it worked. */
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
  save: <T extends TableName>(t: T, row: Tables[T], patch: Patch<T>, done?: string) => Promise<boolean>;
  remove: <T extends TableName>(t: T, row: Tables[T], name: string, body?: string) => Promise<boolean>;
};
const Ctx = createContext<App | null>(null);
export const useApp = () => { const a = use(Ctx); if (!a) throw new Error("useApp outside AppProvider"); return a; };
/** Memoised on the data snapshot, so calculations re-run only when records or the date change. */
export function useCalc<T>(fn: (d: Snapshot["data"], today: string) => T, deps: unknown[] = []): T {
  const { data, today } = useApp();
  // eslint-disable-next-line react-hooks/exhaustive-deps, react-hooks/use-memo
  return useMemo(() => fn(data, today), [data, today, ...deps]);
}
export const DEFAULT_PREFS = { theme: DEFAULT_THEME, dashboard_layout: [], preferred_metrics: [], onboarding_step: 0, onboarding_completed_at: null, timezone: "UTC", quiet_start: "21:30", quiet_end: "07:00", daily_summary_at: "08:00", weekly_report_day: 0, weekly_report_at: "09:00", monthly_report_day: 1, monthly_report_at: "09:00", bill_reminder_days: [7, 3, 1], large_transaction_cents: 50000, low_balance_cents: 50000, hide_amounts: true };

export function AppProvider({ store, base, services, children }: { store: Store; base: string; services: Services | null; children: ReactNode }) {
  const snap = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot), { data } = snap;
  const pathname = usePathname(), query = useSearchParams(), path = pathname.slice(base.length) || "/";
  const [toasts, setToasts] = useState<Toast[]>([]), [ask, setAsk] = useState<(Confirm & { done: (v: boolean) => void }) | null>(null), [clash, setClash] = useState<{ table: TableName; mine: Record<string, unknown>; theirs: Record<string, unknown>; fields: string[]; done: (v: boolean) => void } | null>(null);
  const seq = useRef(0);
  const toast = useCallback<App["toast"]>((text, o) => { const id = ++seq.current; setToasts((t) => [...t.slice(-2), { id, text, ...o }]); setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), o?.undo || o?.bad ? 7000 : 3200); }, []);
  const confirm = useCallback<App["confirm"]>((c) => new Promise((done) => setAsk({ ...c, done })), []);
  const run = useCallback<App["run"]>(async (fn, done) => { try { await fn(); if (done) toast(done); return true; } catch (e) { toast(toStoreError(e).message || "That didn't save.", { bad: true }); return false; } }, [toast]);
  const save = useCallback<App["save"]>(async (t, row, patch, done) => {
    let base = row;
    for (;;) {
      const r = await store.update(t, base, patch);
      if ("row" in r) { if (done) toast(done); return true; }
      const theirs = r.conflict as Record<string, unknown>;
      const mine = await new Promise<boolean>((done) => setClash({ table: t, mine: patch as Record<string, unknown>, theirs, fields: clashes(base, theirs, patch), done }));
      if (!mine) { toast("Kept the other version."); return false; }
      base = r.conflict;
    }
  }, [store, toast]);
  const remove = useCallback<App["remove"]>(async (t, row, name, body) => {
    if (!(await confirm({ title: `Delete ${name}?`, body: body ?? "You can undo this for a few seconds afterwards.", action: "Delete", danger: true }))) return false;
    return run(async () => { await store.remove(t, row); toast(`${name} deleted`, { undo: () => void run(() => store.restore(t, { ...row, deleted_at: null }), `${name} restored`) }); });
  }, [confirm, run, store, toast]);
  const go = useCallback((to: string, replace?: boolean) => { window.history[replace ? "replaceState" : "pushState"](null, "", base + (to === "/" ? "" : to)); if (!replace) window.scrollTo(0, 0); }, [base]);

  const value = useMemo<App>(() => {
    const people = data.household_members.map((m) => ({ ...m, ...(data.profiles.find((p) => p.id === m.user_id) ?? { id: m.user_id, display_name: "Member", avatar_path: null }) })).sort((a, b) => a.position - b.position);
    const person = (id: string | null | undefined) => people.find((p) => p.user_id === id), cats = new Map(data.categories.map((c) => [c.id, c]));
    const me = person(store.userId) ?? { user_id: store.userId, id: store.userId, household_id: "", color: "#1668d9", position: 1, joined_at: "", display_name: "You", avatar_path: null };
    return { store, snap, data, today: snap.today, base, path, query: new URLSearchParams(query), services, me, partner: people.find((p) => p.user_id !== store.userId) ?? null, people, person, name: (id, none = "Shared") => person(id)?.display_name ?? none, category: (id) => (id ? cats.get(id) : undefined), prefs: data.user_preferences.find((p) => p.user_id === store.userId) ?? { user_id: store.userId, ...DEFAULT_PREFS }, demo: store.mode === "demo", go, toast, confirm, run, save, remove };
  }, [store, snap, data, base, path, query, services, go, toast, confirm, run, save, remove]);

  return <Ctx value={value}>
    {children}
    {ask && <Sheet title={ask.title} onClose={() => { ask.done(false); setAsk(null); }} footer={<div className="flex gap-3"><Button variant="soft" className="flex-1" onClick={() => { ask.done(false); setAsk(null); }}>Cancel</Button><Button variant={ask.danger ? "danger" : "primary"} className="flex-1" onClick={() => { ask.done(true); setAsk(null); }}>{ask.action}</Button></div>}><p className="text-muted">{ask.body}</p></Sheet>}
    {clash && <Sheet title="You both changed this" onClose={() => { clash.done(false); setClash(null); }} footer={<div className="flex gap-3"><Button variant="soft" className="flex-1" onClick={() => { clash.done(false); setClash(null); }}>Keep theirs</Button><Button className="flex-1" onClick={() => { clash.done(true); setClash(null); }}>Use mine</Button></div>}>
      <p className="mb-4 text-muted">{value.partner?.display_name ?? "Another device"} saved a change while you were editing. Nothing has been overwritten yet.</p>
      <dl className="space-y-4">{clash.fields.map((f) => <div key={f}><dt className="mb-1.5 text-sm font-medium">{fieldLabel(f)}</dt><dd className="grid grid-cols-2 gap-2"><div className="rounded-2xl bg-sunken px-4 py-3"><span className="block text-sm text-muted">Theirs</span>{show(f, clash.theirs[f], value)}</div><div className="rounded-2xl bg-accent-soft px-4 py-3"><span className="block text-sm text-accent-ink">Yours</span>{show(f, clash.mine[f], value)}</div></dd></div>)}</dl>
    </Sheet>}
    <div role="status" aria-live="polite" className="no-print pointer-events-none fixed inset-x-0 top-[calc(.75rem+env(safe-area-inset-top))] z-50 flex flex-col items-center gap-2 px-4">{toasts.map((t) => <div key={t.id} className={`pointer-events-auto flex max-w-md items-center gap-3 rounded-full px-5 py-3 text-sm font-medium shadow-lg [animation:pop_.2s] ${t.bad ? "bg-bad-soft text-bad-ink" : "bg-hero text-hero-ink"}`}>{t.text}{t.undo && <button type="button" className="font-bold underline underline-offset-2" onClick={() => { t.undo!(); setToasts((x) => x.filter((y) => y.id !== t.id)); }}>Undo</button>}</div>)}</div>
  </Ctx>;
}
/** Turns a stored file path into a short-lived private link. */
export function useFile(path: string | null | undefined) {
  const { store } = useApp(), [f, set] = useState<{ path: string; url: string | null } | null>(null);
  useEffect(() => { let on = true; if (path) void store.fileUrl(path).then((url) => on && set({ path, url })); return () => { on = false; }; }, [path, store]);
  return path && f?.path === path ? f.url : null;
}

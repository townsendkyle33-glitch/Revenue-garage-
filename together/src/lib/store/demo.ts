import { todayIn } from "../dates";
import { sum } from "../money";
import { keyOf, type FinanceData, type TableName, type Tables, type Transaction } from "../types";
import { SOFT } from "../tables";
import { DEMO_USERS, demoData } from "./demo-data";
import { StoreError, type Patch, type Rpc, type Snapshot, type Store, type UpdateResult } from "./types";

type AnyRow = Record<string, unknown>;
const LABEL: Partial<Record<TableName, string>> = { bills: "name", financial_goals: "name", accounts: "name", categories: "name", income_sources: "name", assets: "name", liabilities: "name", transactions: "merchant" };
/** Everything lives in this object. No network, no database, no browser storage: closing the tab erases it. */
export class DemoStore implements Store {
  readonly mode = "demo" as const;
  private subs = new Set<() => void>(); private n = 0; private files = new Map<string, string>();
  private snap: Snapshot;
  constructor(public userId: string = DEMO_USERS.alex) { const today = todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone); this.snap = { status: "ready", data: demoData(today), today, online: true, connected: true, loadedAt: Date.now() }; }
  snapshot = () => this.snap;
  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  start = async () => {}; stop = () => {}; refresh = async () => { this.emit({}); };
  switchUser() { this.userId = this.userId === DEMO_USERS.alex ? DEMO_USERS.jordan : DEMO_USERS.alex; this.emit({}); }
  private emit(p: Partial<FinanceData>) { this.snap = { ...this.snap, data: { ...this.snap.data, ...p }, loadedAt: Date.now() }; this.subs.forEach((f) => f()); }
  private rows = <T extends TableName>(t: T) => this.snap.data[t] as Tables[T][];
  private put<T extends TableName>(t: T, row: Tables[T]) { const k = keyOf(t, row as AnyRow), l = this.rows(t), i = l.findIndex((r) => keyOf(t, r as AnyRow) === k); this.emit({ [t]: i >= 0 ? l.with(i, row) : [...l, row] } as Partial<FinanceData>); }
  private drop<T extends TableName>(t: T, pred: (r: Tables[T]) => boolean) { this.emit({ [t]: this.rows(t).filter((r) => !pred(r)) } as Partial<FinanceData>); }
  private log(t: TableName, row: AnyRow, action: "create" | "update" | "delete" | "restore", changes = {}) {
    if (["user_preferences", "notification_preferences", "notifications", "budget_periods", "goal_plans", "bill_payments"].includes(t)) return;
    const label = t === "budgets" ? this.rows("categories").find((c) => c.id === row.category_id)?.name : (row[LABEL[t] ?? ""] as string);
    this.emit({ audit_logs: [{ id: 1e6 + ++this.n, household_id: "demo-household", actor_id: this.userId, table_name: t, record_id: String(row.id), record_label: label ?? null, action, changes, visible_to: null, created_at: new Date().toISOString() }, ...this.rows("audit_logs")] });
  }
  private adjust(t: Transaction, sign: 1 | -1) { const a = this.rows("accounts").find((x) => x.id === t.account_id); if (a && t.affects_balance && a.source === "manual") this.put("accounts", { ...a, version: a.version + 1, balance_as_of: new Date().toISOString(), current_balance_cents: a.current_balance_cents + sign * t.amount_cents * (a.type === "credit" || a.type === "loan" ? -1 : 1) }); }

  async insert<T extends TableName>(t: T, row: Patch<T>): Promise<Tables[T]> {
    const now = new Date().toISOString();
    const DEF: Partial<Record<TableName, AnyRow>> = {
      transactions: { source: "manual", status: "posted", tags: [], receipt_path: null, transfer_pair_id: null, user_edited: false, reconciled_at: null, affects_balance: false, description: null, income_type: null, classification: "personal", kind: "expense", category_id: null, account_id: null, owner_id: null },
      accounts: { connection_id: null, connected_by: null, nickname: null, institution_name: null, mask: null, classification: "personal", available_balance_cents: null, balance_as_of: now, source: "manual", shared_with_household: true, include_in_household: true, is_restricted: false, owner_id: null },
      financial_goals: { image_path: null, status: "active", completed_at: null, is_informational: false, priority: 1 + Math.max(0, ...this.rows("financial_goals").map((g) => g.priority)) },
      goal_contributions: { user_id: this.userId, account_id: null, transaction_id: null, reverses_id: null, note: null, created_by: this.userId, contributed_on: this.snap.today },
      bills: { end_date: null, pays_account_id: null, is_business: false, active: true, reminder_days: null }, subscriptions: { detected: false, merchant_key: null, canceled_at: null }, budgets: { owner_id: null, rollover: false },
      household_meeting_notes: { created_by: this.userId, action_items: [], body: "" }, expected_income: { status: "expected", transaction_id: null, source_id: null },
    };
    const full = { id: `demo-new-${++this.n}`, household_id: "demo-household", version: 1, created_at: now, updated_at: now, deleted_at: null, notes: null, ...DEF[t], ...row } as unknown as Tables[T];
    if (t === "goal_contributions") this.contribute(full as Tables["goal_contributions"]);
    this.put(t, full); this.log(t, full as AnyRow, "create");
    if (t === "transactions") { const x = full as Transaction; this.put("transactions", { ...x, original_amount_cents: x.amount_cents }); this.adjust(x, 1); }
    if (t === "goal_contributions") this.milestones((full as Tables["goal_contributions"]).goal_id);
    return full;
  }
  private contribute(c: Tables["goal_contributions"]) {
    const g = this.rows("financial_goals").find((x) => x.id === c.goal_id)!, saved = sum(this.rows("goal_contributions").filter((x) => x.goal_id === g.id).map((x) => x.amount_cents));
    if (g.status === "archived") throw new StoreError("This goal is archived. Restore it before adding money.");
    if (saved + c.amount_cents < 0) throw new StoreError("You can't take out more than this goal has saved.");
    if (!c.account_id) return;
    const info = new Set(this.rows("financial_goals").filter((x) => x.is_informational || x.status === "archived").map((x) => x.id)), all = this.rows("goal_allocations"), a = this.rows("accounts").find((x) => x.id === c.account_id)!;
    const free = a.current_balance_cents - sum(all.filter((x) => x.account_id === a.id && !info.has(x.goal_id)).map((x) => x.amount_cents));
    if (!info.has(g.id) && c.amount_cents > free) throw new StoreError("", "ALLOCATION_EXCEEDS_BALANCE", String(Math.max(0, free)));
    const cur = all.find((x) => x.goal_id === g.id && x.account_id === a.id);
    this.put("goal_allocations", { household_id: "demo-household", goal_id: g.id, account_id: a.id, amount_cents: Math.max(0, (cur?.amount_cents ?? 0) + c.amount_cents) });
  }
  private milestones(id: string) {
    const g = this.rows("financial_goals").find((x) => x.id === id)!, saved = sum(this.rows("goal_contributions").filter((x) => x.goal_id === id).map((x) => x.amount_cents)), now = new Date().toISOString();
    const hit = (m: number) => saved > 0 && saved * 100 >= g.target_cents * m;
    this.drop("goal_milestones", (m) => m.goal_id === id && !hit(m.milestone));
    for (const m of [0, 25, 50, 75, 90, 100]) if (hit(m) && !this.rows("goal_milestones").some((x) => x.goal_id === id && x.milestone === m)) this.put("goal_milestones", { goal_id: id, household_id: "demo-household", milestone: m, reached_at: now });
    if (g.status !== "archived") this.put("financial_goals", { ...g, version: g.version + 1, status: hit(100) ? "completed" : "active", completed_at: hit(100) ? g.completed_at ?? now : null });
  }
  async update<T extends TableName>(t: T, row: Tables[T], patch: Patch<T>): Promise<UpdateResult<T>> {
    const k = keyOf(t, row as AnyRow), cur = this.rows(t).find((r) => keyOf(t, r as AnyRow) === k) as AnyRow | undefined;
    if (!cur) throw new StoreError("This was removed on another device.", "removed");
    const next = { ...cur, ...patch, ...(typeof cur.version === "number" ? { version: cur.version + 1, updated_at: new Date().toISOString() } : {}) } as unknown as Tables[T];
    if (t === "transactions") this.adjust(cur as unknown as Transaction, -1);
    if (t === "financial_goals") { const a = cur as unknown as Tables["financial_goals"], b = next as unknown as Tables["financial_goals"]; if (a.target_cents !== b.target_cents || a.target_date !== b.target_date) this.put("goal_adjustments", { id: `demo-adj-${++this.n}`, household_id: "demo-household", goal_id: a.id, old_target_cents: a.target_cents, new_target_cents: b.target_cents, old_target_date: a.target_date, new_target_date: b.target_date, changed_by: this.userId, created_at: new Date().toISOString() }); }
    this.put(t, next);
    if (t === "transactions") this.adjust(next as unknown as Transaction, 1);
    if (t === "financial_goals") this.milestones(cur.id as string);
    this.log(t, next as AnyRow, "update", Object.fromEntries(Object.entries(patch).filter(([f, v]) => JSON.stringify(cur[f]) !== JSON.stringify(v)).map(([f, v]) => [f, { old: cur[f], new: v }])));
    return { row: next };
  }
  async upsert<T extends TableName>(t: T, row: Patch<T>) { const k = keyOf(t, row as AnyRow), cur = this.rows(t).find((r) => keyOf(t, r as AnyRow) === k); this.put(t, { household_id: "demo-household", ...cur, ...row } as unknown as Tables[T]); }
  async remove<T extends TableName>(t: T, row: Tables[T]) { if (!SOFT.has(t)) return; if (t === "transactions") this.adjust(row as Transaction, -1); this.drop(t, (r) => (r as { id: string }).id === (row as { id: string }).id); this.log(t, row as AnyRow, "delete"); }
  async restore<T extends TableName>(t: T, row: Tables[T]) { this.put(t, row); if (t === "transactions") this.adjust(row as Transaction, 1); this.log(t, row as AnyRow, "restore"); }
  async erase(t: "goal_plans" | "income_allocations", match: Record<string, string>) { this.drop(t, (r) => Object.entries(match).every(([k, v]) => (r as unknown as AnyRow)[k] === v)); }
  async rpc<R>(name: Rpc, a: Record<string, unknown>): Promise<R> {
    const s = (k: string) => a[k] as string, H = "demo-household";
    switch (name) {
      case "mark_bill_paid": {
        const o = this.rows("bill_occurrences").find((x) => x.bill_id === s("p_bill") && x.due_date === s("p_due"));
        if (o?.status === "paid") throw new StoreError("That payment is already marked paid.");
        const id = o?.id ?? `demo-occ-n${++this.n}`; this.put("bill_occurrences", { id, household_id: H, bill_id: s("p_bill"), due_date: s("p_due"), amount_cents: a.p_amount as number, status: "paid", version: (o?.version ?? 0) + 1 });
        this.put("bill_payments", { id: `demo-pay-n${++this.n}`, household_id: H, occurrence_id: id, transaction_id: (a.p_transaction as string) ?? null, amount_cents: a.p_amount as number, paid_on: s("p_paid_on"), paid_by: this.userId, method: (a.p_method as "manual") ?? "manual", undone_at: null, created_at: new Date().toISOString() }); return id as R; }
      case "undo_bill_payment": { const o = this.rows("bill_occurrences").find((x) => x.id === s("p_occurrence"))!; this.put("bill_occurrences", { ...o, status: "due" }); this.emit({ bill_payments: this.rows("bill_payments").map((p) => (p.occurrence_id === o.id && !p.undone_at ? { ...p, undone_at: new Date().toISOString() } : p)) }); return null as R; }
      case "split_transaction": { const t = this.rows("transactions").find((x) => x.id === s("p_transaction"))!, parts = a.p_splits as { amount_cents: number; category_id: string | null; note?: string }[]; if (parts.length && sum(parts.map((p) => p.amount_cents)) !== t.amount_cents) throw new StoreError("The parts need to add up to the full amount."); this.emit({ transaction_splits: [...this.rows("transaction_splits").filter((x) => x.transaction_id !== t.id), ...parts.map((p) => ({ id: `demo-split-${++this.n}`, household_id: H, transaction_id: t.id, category_id: p.category_id, amount_cents: p.amount_cents, note: p.note ?? null }))] }); return null as R; }
      case "import_transactions": { const seen = new Set(this.rows("transactions").map((t) => (t as unknown as { import_hash?: string }).import_hash)); let inserted = 0, duplicates = 0; for (const r of a.p_rows as AnyRow[]) { if (seen.has(r.import_hash as string)) { duplicates++; continue; } await this.insert("transactions", { ...(r as object), account_id: s("p_account"), source: "csv", owner_id: this.rows("accounts").find((x) => x.id === s("p_account"))?.owner_id ?? null } as Patch<"transactions">); inserted++; } return { inserted, duplicates } as R; }
      case "ensure_budget_period": { const m = s("p_month"), cur = this.rows("budget_periods").find((p) => p.month === m); if (cur) return cur.id as R; const id = `demo-period-n${++this.n}`, prev = this.rows("budget_periods").filter((p) => p.month < m).sort((x, y) => y.month.localeCompare(x.month))[0]; this.put("budget_periods", { id, household_id: H, month: m }); for (const b of this.rows("budgets").filter((b) => b.period_id === prev?.id)) this.put("budgets", { ...b, id: `demo-b-n${++this.n}`, period_id: id, version: 1 }); return id as R; }
      case "link_transfer": { const pair = `demo-pair-n${++this.n}`, credit = new Set(this.rows("accounts").filter((x) => x.type === "credit").map((x) => x.id)), kind = a.p_distribution ? "distribution" : this.rows("transactions").some((t) => (t.id === s("p_a") || t.id === s("p_b")) && credit.has(t.account_id!)) ? "card_payment" : "transfer"; this.emit({ transactions: this.rows("transactions").map((t) => (t.id === s("p_a") || t.id === s("p_b") ? { ...t, kind, transfer_pair_id: pair, version: t.version + 1 } : t)) }); return null as R; }
      case "reorder_goals": { const ids = a.p_ids as string[]; this.emit({ financial_goals: this.rows("financial_goals").map((g) => (ids.includes(g.id) ? { ...g, priority: ids.indexOf(g.id) + 1 } : g)) }); return null as R; }
    }
  }
  async upload(_: string, file: File) { const p = `demo/${++this.n}`; this.files.set(p, URL.createObjectURL(file)); return p; }
  async fileUrl(p: string) { return this.files.get(p) ?? null; }
}

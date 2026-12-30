import type { ISODate } from "../dates";
import type { FinanceData, TableName, Tables } from "../types";

export type Snapshot = {
  status: "loading" | "ready" | "error" | "signed_out" | "needs_mfa" | "no_household";
  data: FinanceData; today: ISODate; online: boolean; connected: boolean;
  /** When these figures were last confirmed against the server. */
  loadedAt: number | null; message?: string;
};
export type Patch<T extends TableName> = Partial<Tables[T]>;
export type UpdateResult<T extends TableName> = { row: Tables[T] } | { conflict: Tables[T] };
export class StoreError extends Error { constructor(message: string, public code = "error", public detail = "") { super(message); } }

/** Screens talk only to this. The live version is Supabase; the demo version is memory that disappears with the tab. */
export interface Store {
  readonly mode: "live" | "demo";
  readonly userId: string;
  snapshot(): Snapshot;
  subscribe(fn: () => void): () => void;
  start(): Promise<void>;
  stop(): void;
  refresh(): Promise<void>;
  insert<T extends TableName>(t: T, row: Patch<T>): Promise<Tables[T]>;
  /** Writes only if nobody changed the same fields since `row` was read. */
  update<T extends TableName>(t: T, row: Tables[T], patch: Patch<T>): Promise<UpdateResult<T>>;
  upsert<T extends TableName>(t: T, row: Patch<T>): Promise<void>;
  remove<T extends TableName>(t: T, row: Tables[T]): Promise<void>;
  restore<T extends TableName>(t: T, row: Tables[T]): Promise<void>;
  /** Only for join rows that carry no history of their own. */
  erase(t: "goal_plans" | "income_allocations", match: Record<string, string>): Promise<void>;
  rpc<R = unknown>(name: Rpc, args: Record<string, unknown>): Promise<R>;
  upload(dir: "avatars" | "goals" | "receipts", file: File): Promise<string>;
  fileUrl(path: string): Promise<string | null>;
}
export type Rpc = "mark_bill_paid" | "undo_bill_payment" | "split_transaction" | "import_transactions" | "ensure_budget_period" | "link_transfer" | "reorder_goals";

const FRIENDLY: [RegExp, string][] = [
  [/ALREADY_PAID/, "That payment is already marked paid."],
  [/SPLIT_TOTAL_MISMATCH/, "The parts need to add up to the full amount."],
  [/WITHDRAWAL_EXCEEDS_SAVED/, "You can't take out more than this goal has saved."],
  [/GOAL_ARCHIVED/, "This goal is archived. Restore it before adding money."],
  [/INVALID_REVERSAL/, "That contribution was already undone."],
  [/duplicate key|already exists/i, "That already exists."],
  [/check constraint|invalid input|violates not-null/i, "One of the values isn't valid. Check the form and try again."],
  [/row-level security|permission denied/i, "You don't have access to change that."],
  [/Failed to fetch|NetworkError|Load failed|fetch failed/i, "You're offline, so this wasn't saved. Try again when you're connected."],
];
export function toStoreError(e: unknown): StoreError {
  if (e instanceof StoreError) return e;
  const x = e as { message?: string; code?: string; details?: string }, m = x?.message ?? "";
  if (/ALLOCATION_EXCEEDS_BALANCE/.test(m)) return new StoreError("", "ALLOCATION_EXCEEDS_BALANCE", x.details ?? "0");
  return new StoreError(FRIENDLY.find(([r]) => r.test(m))?.[1] ?? "That didn't save. Try again in a moment.", x?.code ?? "error");
}
/** Tables the database changes as a side effect, so the screen can show them straight away. */
export const AFFECTS: Partial<Record<TableName | Rpc, TableName[]>> = {
  goal_contributions: ["financial_goals", "goal_allocations", "goal_milestones"], transactions: ["accounts"], financial_goals: ["goal_adjustments", "goal_milestones"], assets: ["asset_valuations"],
  mark_bill_paid: ["bill_occurrences", "bill_payments"], undo_bill_payment: ["bill_occurrences", "bill_payments"], split_transaction: ["transaction_splits", "transactions"], import_transactions: ["transactions"],
  ensure_budget_period: ["budget_periods", "budgets"], link_transfer: ["transactions"], reorder_goals: ["financial_goals"],
};
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Fields we want to change that someone else has changed first. Edits to different fields can both stand. */
export const clashes = (base: object, theirs: object, patch: object) => Object.keys(patch).filter((k) => !same((base as never)[k], (theirs as never)[k]) && !same((patch as never)[k], (theirs as never)[k]));

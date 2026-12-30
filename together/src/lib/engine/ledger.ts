import { addDays, diffDays, type ISODate } from "../dates";
import { sum } from "../money";
import type { Account, FinanceData, IncomeType, Transaction } from "../types";
import { billOccurrences } from "./schedule";

/** Who/what a figure is for. Business money only ever appears under "business". */
export type Scope = { type: "household" } | { type: "member"; userId: string } | { type: "joint" } | { type: "business" };
export const HOUSEHOLD: Scope = { type: "household" };

export function accountInScope(a: Account, s: Scope): boolean {
  if (!a.include_in_household && s.type !== "business") return false;
  if (s.type === "business") return a.classification === "business";
  if (a.classification === "business") return false;
  if (s.type === "joint") return a.classification === "joint" || a.owner_id === null;
  if (s.type === "member") return a.classification === "personal" && a.owner_id === s.userId;
  return true;
}
export type Line = { txn: Transaction; categoryId: string | null; amount: number };

/** Transactions that count for a scope. */
export function scopedTransactions(data: FinanceData, s: Scope): Transaction[] {
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  return data.transactions.filter((t) => {
    const a = t.account_id ? accounts.get(t.account_id) : null;
    if (t.account_id && !a) return false; // account removed
    if (s.type === "business") return t.classification === "business";
    if (t.classification === "business") return false;
    if (a && !a.include_in_household) return false;
    if (s.type === "joint") return a ? a.classification === "joint" || a.owner_id === null : t.owner_id === null;
    if (s.type === "member") return (t.owner_id ?? a?.owner_id) === s.userId;
    return true;
  });
}
/**
 * Spending is expenses less refunds and reimbursements. Transfers and credit card payments are never spending:
 * the money has only moved, or the purchase was already counted when the card was used.
 */
const SPEND = new Set(["expense", "refund", "reimbursement"]);
export const isSpending = (t: Transaction) => SPEND.has(t.kind);
/** Income requires money that has landed. Pending deposits are reported separately and never treated as cash. */
export const isIncome = (t: Transaction) => (t.kind === "income" || t.kind === "distribution") && t.amount_cents > 0;

export function spendingLines(data: FinanceData, txns: Transaction[], from: ISODate, to: ISODate): Line[] {
  const splits = new Map<string, Line[]>();
  for (const sp of data.transaction_splits) {
    const l = splits.get(sp.transaction_id) ?? [];
    l.push({ txn: null as unknown as Transaction, categoryId: sp.category_id, amount: -sp.amount_cents });
    splits.set(sp.transaction_id, l);
  }
  return txns.filter((t) => t.date >= from && t.date <= to && isSpending(t)).flatMap((t) => {
    const s = splits.get(t.id);
    return s ? s.map((l) => ({ ...l, txn: t })) : [{ txn: t, categoryId: t.category_id, amount: -t.amount_cents }];
  });
}
export type Flow = { income: number; pendingIncome: number; expenses: number; net: number; savings: number; incomeByType: Partial<Record<IncomeType, number>> };
export function cashFlow(data: FinanceData, from: ISODate, to: ISODate, scope: Scope = HOUSEHOLD): Flow {
  const txns = scopedTransactions(data, scope).filter((t) => t.date >= from && t.date <= to);
  const inc = txns.filter(isIncome);
  const posted = inc.filter((t) => t.status === "posted");
  const income = sum(posted.map((t) => t.amount_cents));
  const expenses = sum(spendingLines(data, txns, from, to).map((l) => l.amount));
  const incomeByType: Flow["incomeByType"] = {};
  for (const t of posted) { const k = t.kind === "distribution" ? "distribution" : t.income_type ?? "other"; incomeByType[k] = (incomeByType[k] ?? 0) + t.amount_cents; }
  const savings = sum(data.goal_contributions.filter((c) => c.contributed_on >= from && c.contributed_on <= to && (scope.type !== "member" || c.user_id === scope.userId)).map((c) => c.amount_cents));
  return { income, pendingIncome: sum(inc.filter((t) => t.status === "pending").map((t) => t.amount_cents)), expenses, net: income - expenses, savings: scope.type === "business" || scope.type === "joint" ? 0 : savings, incomeByType };
}
export function spendingByCategory(data: FinanceData, from: ISODate, to: ISODate, scope: Scope = HOUSEHOLD) {
  const m = new Map<string | null, number>();
  for (const l of spendingLines(data, scopedTransactions(data, scope), from, to)) m.set(l.categoryId, (m.get(l.categoryId) ?? 0) + l.amount);
  return m;
}
export const usable = (a: Account) => (a.available_balance_cents == null ? a.current_balance_cents : Math.min(a.available_balance_cents, a.current_balance_cents));
export function balances(data: FinanceData, scope: Scope = HOUSEHOLD) {
  const accts = data.accounts.filter((a) => accountInScope(a, scope));
  const of = (...types: Account["type"][]) => accts.filter((a) => types.includes(a.type));
  const open = (as: Account[]) => as.filter((a) => !a.is_restricted);
  const spending = sum(open(of("checking", "cash")).map(usable));
  const savings = sum(of("savings").map((a) => a.current_balance_cents));
  const liquidSavings = sum(open(of("savings")).map(usable));
  return { spending, savings, liquidSavings, liquid: spending + liquidSavings, cards: sum(of("credit").map((a) => Math.max(0, a.current_balance_cents))), restricted: sum(accts.filter((a) => a.is_restricted).map((a) => a.current_balance_cents)), accounts: accts };
}

// ------------------------------------------------------------------ Matching
const STOP = new Set(["the", "inc", "llc", "co", "com", "payment", "pmt", "bill", "autopay", "online", "web", "ach", "debit", "purchase", "pos", "recurring"]);
export const merchantKey = (s: string) => s.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)).slice(0, 3).join(" ");
function nameScore(a: string, b: string) {
  const x = new Set(merchantKey(a).split(" ").filter(Boolean)), y = new Set(merchantKey(b).split(" ").filter(Boolean));
  if (!x.size || !y.size) return 0;
  return [...x].filter((w) => y.has(w)).length / Math.min(x.size, y.size);
}
export type BillMatch = { billId: string; billName: string; due: ISODate; occurrenceId: string | null; amount: number; txn: Transaction; score: number };
/** Pairs unpaid bills with outgoing transactions. Each transaction and each due date is used at most once. */
export function suggestBillMatches(data: FinanceData, today: ISODate): BillMatch[] {
  const used = new Set(data.bill_payments.filter((p) => !p.undone_at && p.transaction_id).map((p) => p.transaction_id));
  const occ = billOccurrences(data, addDays(today, -45), addDays(today, 10), today).filter((o) => o.status === "due" || o.status === "overdue");
  const txns = data.transactions.filter((t) => t.amount_cents < 0 && t.date >= addDays(today, -60) && !used.has(t.id) && (t.kind === "expense" || t.kind === "card_payment"));
  const cands: BillMatch[] = [];
  for (const o of occ) for (const t of txns) {
    const gap = Math.abs(diffDays(o.due, t.date)), off = Math.abs(-t.amount_cents - o.amount);
    if (gap > 10 || off > Math.max(500, o.amount * 0.15)) continue;
    const name = Math.max(nameScore(o.bill.name, t.merchant), nameScore(o.bill.name, t.description ?? ""));
    const score = name * 0.5 + (1 - off / Math.max(500, o.amount * 0.15)) * 0.3 + (1 - gap / 11) * 0.2;
    if (score >= 0.6 || (name === 0 && off === 0 && gap <= 2 && t.category_id && t.category_id === o.bill.category_id))
      cands.push({ billId: o.bill.id, billName: o.bill.name, due: o.due, occurrenceId: o.occurrenceId, amount: o.amount, txn: t, score });
  }
  cands.sort((a, b) => b.score - a.score);
  const tx = new Set<string>(), oc = new Set<string>();
  return cands.filter((c) => { const k = c.billId + c.due; if (tx.has(c.txn.id) || oc.has(k)) return false; tx.add(c.txn.id); oc.add(k); return true; });
}
export const AUTO_MATCH_SCORE = 0.85;

/** Transactions that are really bill payments, whether or not anyone linked them. Averages exclude these so a bill is never counted twice. */
export function billTransactionIds(data: FinanceData, from: ISODate, today: ISODate): Set<string> {
  const ids = new Set<string>();
  for (const p of data.bill_payments) if (!p.undone_at && p.transaction_id) ids.add(p.transaction_id);
  const occ = billOccurrences({ ...data, bill_occurrences: [], bill_payments: [], bills: data.bills.map((b) => ({ ...b, active: true, anchor_date: b.frequency === "once" ? b.anchor_date : backdate(b.anchor_date, from) })) }, addDays(from, -10), addDays(today, 10), today);
  for (const t of data.transactions) {
    if (t.amount_cents >= 0 || t.date < from || ids.has(t.id)) continue;
    if (occ.some((o) => Math.abs(diffDays(o.due, t.date)) <= 10 && Math.abs(-t.amount_cents - o.amount) <= Math.max(500, o.amount * 0.15) && (nameScore(o.bill.name, t.merchant) >= 0.5 || (o.bill.category_id !== null && o.bill.category_id === t.category_id && -t.amount_cents === o.amount)))) ids.add(t.id);
  }
  return ids;
}
/** Moves an anchor back a whole number of years so past payments of a newly entered bill are recognised. */
const backdate = (anchor: ISODate, from: ISODate) => { let y = +anchor.slice(0, 4); while (`${y}${anchor.slice(4)}` > from) y--; const d = `${y}${anchor.slice(4)}`; return d.endsWith("02-29") ? d.slice(0, 8) + "28" : d; };

export type TransferPair = { a: Transaction; b: Transaction; distribution: boolean; confident: boolean };
const TRANSFER_WORDS = /\b(transfer|xfer|zelle|payment thank you|credit card payment|card payment|autopay payment|online payment|epay|owner draw|distribution)\b/i;
/**
 * Finds the two halves of money moving between connected accounts, so neither half inflates income or spending.
 * Without a hint in the text the pair is only suggested, never applied.
 */
export function findTransfers(data: FinanceData): TransferPair[] {
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const open = data.transactions.filter((t) => t.account_id && accounts.has(t.account_id) && !t.transfer_pair_id && !t.user_edited);
  const ins = open.filter((t) => t.amount_cents > 0), outs = new Map<number, Transaction[]>();
  for (const t of open) if (t.amount_cents < 0) outs.set(-t.amount_cents, [...(outs.get(-t.amount_cents) ?? []), t]);
  const used = new Set<string>(), pairs: TransferPair[] = [];
  for (const b of ins) {
    const cand = (outs.get(b.amount_cents) ?? []).filter((a) => a.account_id !== b.account_id && !used.has(a.id) && Math.abs(diffDays(a.date, b.date)) <= 4)
      .sort((x, y) => Math.abs(diffDays(x.date, b.date)) - Math.abs(diffDays(y.date, b.date)))[0];
    if (!cand) continue;
    const A = accounts.get(cand.account_id!)!, B = accounts.get(b.account_id!)!;
    const hint = [cand, b].some((t) => t.kind === "transfer" || t.kind === "card_payment" || t.kind === "distribution" || TRANSFER_WORDS.test(`${t.merchant} ${t.description ?? ""}`));
    // Refund-like: money back on a card from a merchant is not the other half of an unrelated purchase.
    if (!hint && (B.type === "credit" || A.type === "credit")) continue;
    used.add(cand.id);
    pairs.push({ a: cand, b, distribution: A.classification === "business" && B.classification !== "business", confident: hint });
  }
  return pairs;
}

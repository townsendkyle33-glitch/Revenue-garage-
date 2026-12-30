import "server-only";
import type { Plaid } from "plaid";
import { AUTO_MATCH_SCORE, findTransfers, suggestBillMatches } from "../engine";
import { decrypt } from "./crypto";
import { loadHousehold } from "./load";
import { mapAccount, mapTransaction, plaid, plaidErrorCode } from "./plaid";
import { adminClient } from "./supabase";

export type SyncResult = { status: "synced"; added: number; modified: number; removed: number } | { status: "busy" } | { status: "error"; code: string };
const REAUTH = new Set(["ITEM_LOGIN_REQUIRED", "PENDING_EXPIRATION", "PENDING_DISCONNECT", "INVALID_CREDENTIALS", "INVALID_MFA", "USER_PERMISSION_REVOKED", "ACCESS_NOT_GRANTED"]);

/** Pulls every page since the saved cursor, then applies the lot in one database transaction. A failure leaves nothing half-imported. */
export async function syncConnection(connectionId: string, trigger: "initial" | "manual" | "webhook" | "scheduled"): Promise<SyncResult> {
  const db = adminClient();
  const { data: conn } = await db.from("bank_connections").select("id, household_id, status").eq("id", connectionId).single();
  if (!conn || conn.status === "disconnected") return { status: "error", code: "NOT_CONNECTED" };
  const claim = await db.rpc("svc_claim_sync", { p_connection: connectionId });
  if (claim.error) throw claim.error;
  if (!claim.data.length) return { status: "busy" };
  const { access_token_encrypted, sync_cursor } = claim.data[0] as { access_token_encrypted: string; sync_cursor: string | null };
  try {
    const access_token = decrypt(access_token_encrypted, connectionId), { api } = plaid();
    let added: Plaid.Transaction[] = [], modified: Plaid.Transaction[] = [], removed: Plaid.RemovedTransaction[] = [], accounts: Plaid.AccountBase[] = [], cursor = sync_cursor ?? undefined;
    for (let page = 0, restarts = 0; ; page++) {
      if (page > 200) throw new Error("Too many pages");
      try {
        const data = await api.transactions.sync({ access_token, cursor, count: 500 });
        added.push(...data.added); modified.push(...data.modified); removed.push(...data.removed); accounts = data.accounts?.length ? data.accounts : accounts; cursor = data.next_cursor;
        if (!data.has_more) break;
      } catch (e) {
        // Data changed underneath us: Plaid requires starting again from the original cursor.
        if (plaidErrorCode(e) !== "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" || ++restarts > 3) throw e;
        added = []; modified = []; removed = []; cursor = sync_cursor ?? undefined;
      }
    }
    if (!accounts.length) accounts = (await api.accounts.get({ access_token })).accounts;
    const types = new Map(accounts.map((a) => [a.account_id, mapAccount(a).type])), map = (t: Plaid.Transaction) => mapTransaction(t, types.get(t.account_id) ?? "other");
    const r = await db.rpc("svc_apply_sync", { p_connection: connectionId, p_expected_cursor: sync_cursor, p_next_cursor: cursor || null, p_accounts: accounts.map(mapAccount), p_added: added.map(map), p_modified: modified.map(map), p_removed: removed.map((x) => x.transaction_id) });
    if (r.error) throw r.error;
    await db.from("sync_logs").insert({ household_id: conn.household_id, connection_id: connectionId, trigger, status: "success", ...r.data });
    await reconcile(conn.household_id);
    return { status: "synced", ...r.data };
  } catch (e) {
    const code = plaidErrorCode(e) ?? "SYNC_FAILED";
    if (code === "SYNC_FAILED") console.error("[sync]", e instanceof Error ? e.message : (e as { message?: string }).message);
    await markError(connectionId, code);
    await db.from("bank_connection_secrets").update({ sync_locked_until: null }).eq("connection_id", connectionId);
    await db.from("sync_logs").insert({ household_id: conn.household_id, connection_id: connectionId, trigger, status: "error", error_code: code });
    return { status: "error", code };
  }
}
export async function markError(connectionId: string, code: string) {
  await adminClient().from("bank_connections").update({ status: REAUTH.has(code) ? "needs_reauth" : "error", error_code: code, last_attempt_at: new Date().toISOString() }).eq("id", connectionId);
}
/** After new transactions arrive: pair transfers, and match bills if the household asked for that. */
export async function reconcile(householdId: string) {
  const db = adminClient(), { data, today } = await loadHousehold(db, householdId);
  const pairs = findTransfers(data).filter((p) => p.confident);
  for (const p of pairs) await db.rpc("link_transfer", { p_a: p.a.id, p_b: p.b.id, p_distribution: p.distribution });
  if (!data.households[0].auto_match_bills) return;
  const paired = new Set(pairs.flatMap((p) => [p.a.id, p.b.id]));
  for (const m of suggestBillMatches(data, today)) if (m.score >= AUTO_MATCH_SCORE && m.txn.status === "posted" && !paired.has(m.txn.id))
    await db.rpc("svc_auto_match_bill", { p_household: householdId, p_bill: m.billId, p_due: m.due, p_amount: -m.txn.amount_cents, p_transaction: m.txn.id, p_paid_on: m.txn.date });
}

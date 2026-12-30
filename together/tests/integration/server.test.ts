import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { admin, couple, ok, type Person } from "./helpers";
import { startPlaidMock } from "../mocks/plaid.mjs";
import { startOneSignalMock } from "../mocks/onesignal.mjs";
import { decrypt, encrypt } from "@/lib/server/crypto";
import { plaid, verifyWebhook } from "@/lib/server/plaid";
import { syncConnection } from "@/lib/server/sync";
import { flushDeliveries } from "@/lib/server/push";
import { evaluateNotifications, tick } from "@/lib/server/jobs";
import { loadHousehold } from "@/lib/server/load";
import { balances, cashFlow } from "@/lib/engine";
import { addDays } from "@/lib/dates";

/* eslint-disable @typescript-eslint/no-explicit-any */
let bank: any, os: any, a: Person, b: Person, hid: string;
beforeAll(async () => {
  bank = await startPlaidMock(); os = await startOneSignalMock();
  Object.assign(process.env, { PLAID_BASE_URL: bank.url, ONESIGNAL_BASE_URL: os.url, NEXT_PUBLIC_ONESIGNAL_APP_ID: "app", ONESIGNAL_REST_API_KEY: "key" });
});
beforeEach(async () => { ({ a, b, household: hid } = await couple()); os.state.requests.length = 0; os.state.next.length = 0; os.state.unsubscribed.clear(); await admin.from("user_preferences").update({ quiet_start: "00:00", quiet_end: "00:00" }).in("user_id", [a.id, b.id]); });
afterAll(async () => { bank.close(); os.close(); await admin.from("households").delete().neq("name", ""); });

async function connect(owner = a) {
  const { access_token, item_id } = await plaid().api.item.exchangePublicToken({ public_token: "public-sandbox-x" }), id = randomUUID();
  await ok(admin.from("bank_connections").insert({ id, household_id: hid, user_id: owner.id, institution_name: "Mock Bank", environment: "sandbox", status: "syncing" }).select());
  await ok(admin.from("bank_connection_secrets").insert({ connection_id: id, item_id, access_token_encrypted: encrypt(access_token, id) }).select());
  return { id, item: bank.state.items.get(access_token) };
}
const share = async (id: string) => { const r = await a.db.from("accounts").update({ shared_with_household: true }).eq("connection_id", id).select(); if (r.error) throw r.error; return r.data; };

describe("tokens", () => {
  it("encrypts with a unique nonce and binds each token to its connection", () => {
    const x = encrypt("access-secret", "c1"); expect(x).not.toContain("access-secret"); expect(encrypt("access-secret", "c1")).not.toBe(x);
    expect(decrypt(x, "c1")).toBe("access-secret"); expect(() => decrypt(x, "c2")).toThrow(); expect(() => decrypt(x.slice(0, -4) + "AAAA", "c1")).toThrow();
  });
});
describe("bank sync (mock Plaid)", () => {
  it("imports accounts privately, then counts transfers and card payments once", async () => {
    const { id } = await connect(); expect(await syncConnection(id, "initial")).toMatchObject({ status: "synced", added: 7 });
    expect((await ok(b.db.from("accounts").select())).length).toBe(0); expect((await ok(b.db.from("transactions").select())).length).toBe(0); // no consent yet
    await share(id); expect((await ok(b.db.from("accounts").select())).length).toBe(3);
    const { data, today } = await loadHousehold(b.db, hid), f = cashFlow(data, addDays(today, -30), today);
    expect(f.income).toBe(320000); expect(f.expenses).toBe(12940); // groceries + bistro; the $410 card payment and $500 transfer are neither
    expect(data.transactions.filter((t) => t.transfer_pair_id)).toHaveLength(4); expect(balances(data).spending).toBe(201055);
  });
  it("syncs again without duplicating, replaces pending with posted, applies edits and removals", async () => {
    const { id, item } = await connect(); await syncConnection(id, "initial"); await share(id);
    const p = item.id.slice(5), row = async (t: string) => (await admin.from("transactions").select().eq("provider_transaction_id", `${t}-${p}`).maybeSingle()).data;
    const cats = await ok(a.db.from("categories").select()), shop = cats.find((c: any) => c.name === "Shopping")!.id, bistro = await row("p1");
    await ok(b.db.from("transactions").update({ category_id: shop, notes: "Anniversary" }).eq("id", bistro.id).select());
    expect(await syncConnection(id, "manual")).toMatchObject({ status: "synced", added: 0 });
    const base = { account_id: `cc-${p}`, date: new Date().toISOString().slice(0, 10), name: "BISTRO", merchant_name: "Bistro", personal_finance_category: null };
    item.updates.push({ added: [bank.txn({ ...base, transaction_id: `p1post-${p}`, pending_transaction_id: `p1-${p}`, amount: 46 })], modified: [bank.txn({ ...base, transaction_id: `t2-${p}`, amount: 91.4, name: "WHOLE FOODS", merchant_name: "Whole Foods" })], removed: [{ transaction_id: `p1-${p}`, account_id: base.account_id }, { transaction_id: `t6-${p}`, account_id: base.account_id }] });
    expect((await syncConnection(id, "webhook")).status).toBe("synced");
    const posted = await row("p1post"); expect(posted).toMatchObject({ id: bistro.id, status: "posted", amount_cents: -4600, category_id: shop, notes: "Anniversary" }); // same record, their edits kept
    expect((await row("t2")).amount_cents).toBe(-9140); const t6 = await row("t6"); expect(!t6 || t6.deleted_at).toBeTruthy();
    expect((await ok(admin.from("transactions").select().eq("household_id", hid).is("deleted_at", null))).length).toBe(6);
  });
  it("reads every page, restarts if data shifts mid-read, and never half-imports", async () => {
    const { id, item } = await connect(); const p = item.id.slice(5);
    item.updates.push({ added: [bank.txn({ transaction_id: `x-${p}`, account_id: `chk-${p}`, amount: 12, date: "2026-12-01", name: "Page two" })], modified: [], removed: [] });
    bank.state.failNext = "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION"; expect(await syncConnection(id, "initial")).toMatchObject({ added: 8 });
    const c2 = await connect(); bank.state.failNext = "PRODUCT_NOT_READY"; expect((await syncConnection(c2.id, "initial")).status).toBe("error");
    expect((await ok(admin.from("accounts").select().eq("connection_id", c2.id))).length).toBe(0); expect((await syncConnection(c2.id, "manual")).status).toBe("synced");
  });
  it("lets only one of two simultaneous syncs run", async () => {
    const { id } = await connect(), r = await Promise.all([syncConnection(id, "webhook"), syncConnection(id, "manual")]);
    expect(r.map((x) => x.status).sort()).toEqual(["busy", "synced"]);
  });
  it("asks for a reconnect when the bank login expires, then recovers", async () => {
    const { id, item } = await connect(); await syncConnection(id, "initial"); const before = (await ok(admin.from("bank_connections").select().eq("id", id).single())).last_synced_at;
    item.error = "ITEM_LOGIN_REQUIRED"; expect(await syncConnection(id, "scheduled")).toMatchObject({ status: "error", code: "ITEM_LOGIN_REQUIRED" });
    expect(await ok(admin.from("bank_connections").select().eq("id", id).single())).toMatchObject({ status: "needs_reauth", last_synced_at: before }); // the "last update" never moves on a failure
    item.error = null; await syncConnection(id, "manual"); expect((await ok(admin.from("bank_connections").select().eq("id", id).single())).status).toBe("active");
  });
  it("never lets a client read a token or fake a connection", async () => {
    const { id } = await connect(); expect((await a.db.from("bank_connection_secrets").select()).data ?? []).toEqual([]);
    expect((await a.db.from("bank_connections").insert({ household_id: hid, user_id: a.id, institution_name: "x" })).error).toBeTruthy(); expect((await a.db.from("bank_connections").update({ status: "active" }).eq("id", id)).error).toBeTruthy();
  });
  it("requests only read access to transactions", () => { const paths = new Set(bank.state.calls.map((c: any) => c.path)); expect([...paths].filter((p: any) => /transfer|payment|auth|processor/.test(p))).toEqual([]); });
});
describe("webhook signatures", () => {
  const body = JSON.stringify({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: "i" });
  it("accepts a genuine signature and rejects everything else", async () => {
    const good = bank.signWebhook(body); expect(await verifyWebhook(body, good)).toBe(true);
    expect(await verifyWebhook(body + " ", good)).toBe(false); expect(await verifyWebhook(body, null)).toBe(false); expect(await verifyWebhook(body, "junk")).toBe(false);
    expect(await verifyWebhook(body, bank.signWebhook(body, { iat: Math.floor(Date.now() / 1000) - 400 }))).toBe(false); expect(await verifyWebhook(body, bank.signWebhook(body, { alg: "none" }))).toBe(false);
    const other = await startPlaidMock(); const forged = other.signWebhook(body); other.close(); const [, pl, sg] = forged.split("."); expect(await verifyWebhook(body, `${good.split(".")[0]}.${pl}.${sg}`)).toBe(false);
  });
});
describe("push (mock OneSignal)", () => {
  const device = (p: Person) => ok(p.db.from("push_subscriptions").insert({ user_id: p.id, provider_subscription_id: randomUUID() }).select());
  const notify = (p: Person, key = randomUUID()) => admin.rpc("svc_notify", { p_user: p.id, p_category: "upcoming_bills", p_title: "Bill coming up", p_body: "Rent $1,800 is due tomorrow.", p_private: "Rent is due tomorrow.", p_link: "/bills", p_key: key });
  it("reaches both partners once, and hides amounts for whoever asked", async () => {
    await device(a); await device(b); await ok(a.db.from("user_preferences").update({ hide_amounts: false }).eq("user_id", a.id).select()); await ok(b.db.from("user_preferences").update({ hide_amounts: true }).eq("user_id", b.id).select());
    const k = randomUUID(); await notify(a, k); await notify(a, k); await notify(b, k); expect(await flushDeliveries(hid)).toMatchObject({ sent: 2 }); expect(await flushDeliveries(hid)).toMatchObject({ sent: 0 });
    const to = (p: Person) => os.state.requests.filter((r: any) => r.include_aliases.external_id[0] === p.id); expect(to(a)).toHaveLength(1); expect(to(b)).toHaveLength(1);
    expect(to(a)[0].contents.en).toContain("$1,800"); expect(to(b)[0].contents.en).not.toContain("$");
  });
  it("retries a lost response without notifying twice", async () => {
    await device(a); await notify(a); os.state.next.push("drop"); const n = os.state.delivered.size; expect(await flushDeliveries(hid)).toMatchObject({ retry: 1 });
    await admin.from("notification_deliveries").update({ next_attempt_at: new Date(0).toISOString() }).eq("status", "pending"); expect(await flushDeliveries(hid)).toMatchObject({ sent: 1 });
    expect(os.state.requests).toHaveLength(2); expect(os.state.requests[0].idempotency_key).toBe(os.state.requests[1].idempotency_key); expect(os.state.delivered.size).toBe(n + 1);
  });
  it("logs a permanent failure and stops", async () => { await device(a); await notify(a); os.state.next.push(400); expect(await flushDeliveries(hid)).toMatchObject({ failed: 1 }); expect(await flushDeliveries(hid)).toMatchObject({ sent: 0, retry: 0, failed: 0 }); });
  it("holds messages during quiet hours", async () => {
    await device(a); await admin.from("user_preferences").update({ quiet_start: "00:00", quiet_end: "23:59" }).eq("user_id", a.id); await notify(a);
    expect(await flushDeliveries(hid)).toMatchObject({ sent: 0 }); expect((await ok(a.db.from("notifications").select().eq("category", "upcoming_bills"))).length).toBe(1);
  });
});
describe("scheduler", () => {
  it("runs twice without repeating itself", async () => {
    await ok(a.db.from("accounts").insert({ name: "Checking", type: "checking", current_balance_cents: 5000 }).select());
    const cat = (await ok(a.db.from("categories").select().eq("name", "Groceries")))[0], { today } = await loadHousehold(admin, hid);
    const per = await ok(a.db.rpc("ensure_budget_period", { p_month: today.slice(0, 7) + "-01" })); await ok(a.db.from("budgets").insert({ period_id: per, category_id: cat.id, amount_cents: 10000 }).select());
    await ok(a.db.from("transactions").insert({ date: today, amount_cents: -9500, original_amount_cents: -9500, merchant: "Market", category_id: cat.id }).select()); await ok(a.db.from("transactions").insert({ date: addDays(today, -10), amount_cents: -500, original_amount_cents: -500, merchant: "Kiosk" }).select());
    await ok(a.db.from("bills").insert({ name: "Water", amount_cents: 4000, frequency: "monthly", anchor_date: addDays(today, 3) }).select()); await admin.from("user_preferences").update({ daily_summary_at: "00:00" }).in("user_id", [a.id, b.id]);
    await tick(); const count = async () => (await ok(admin.from("notifications").select("user_id, category").in("user_id", [a.id, b.id]))) as { user_id: string; category: string }[];
    const first = await count(); for (const p of [a, b]) for (const c of ["upcoming_bills", "budget_thresholds", "low_balance"]) expect(first.filter((n) => n.user_id === p.id && n.category === c), c).toHaveLength(1);
    await tick(); await evaluateNotifications(hid); expect((await count()).length).toBe(first.length); expect((await ok(admin.from("net_worth_snapshots").select().eq("household_id", hid))).length).toBe(1);
  });
});

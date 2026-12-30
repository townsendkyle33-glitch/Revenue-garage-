import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, anon, couple, ok, sha, stranger, type Person } from "./helpers";
import { TABLES } from "@/lib/types";

let a: Person, b: Person, x: Person, hid: string, xhid: string, token: string;
beforeAll(async () => { ({ a, b, household: hid, token } = await couple()); ({ x, household: xhid } = await stranger()); });
afterAll(async () => { await admin.from("households").delete().neq("name", ""); });
const one = (db: Person["db"], t: string, row: object) => ok(db.from(t).insert(row).select().single());

describe("registration", () => {
  it("rejects public sign-up", async () => { const r = await anon().auth.signUp({ email: "nobody@example.test", password: "correct-horse-9" }); expect(r.error?.message).toMatch(/not allowed|disabled/i); });
  it("will not create a second household or reuse an invitation", async () => {
    expect((await admin.rpc("svc_create_household", { p_user: x.id, p_name: "n", p_display: "d", p_tz: "UTC" })).error?.message).toContain("HOUSEHOLD_EXISTS");
    expect((await admin.rpc("svc_accept_invitation", { p_token_hash: sha(token), p_user: x.id, p_email: b.email, p_display: "d", p_tz: "UTC" })).error?.message).toContain("INVITATION_INVALID");
  });
  it("hides invitation hashes and server functions from clients", async () => {
    expect((await a.db.from("household_invitations").select("token_hash")).error).toBeTruthy();
    for (const f of ["svc_notify", "svc_rate_limit", "svc_claim_sync", "svc_apply_sync", "svc_create_household"]) expect((await a.db.rpc(f, {})).error, f).toBeTruthy();
    expect((await a.db.rpc("svc_rate_limit", { p_key: "k", p_limit: 1, p_window_seconds: 60 })).error?.message).toMatch(/permission denied/);
    expect((await a.db.rpc("svc_claim_job", { p_job: "k", p_key: "k" })).error?.message).toMatch(/permission denied/);
  });
});

describe("isolation", () => {
  it("shows outsiders and signed-out visitors nothing, in every table", async () => {
    const acct = await one(a.db, "accounts", { name: "Checking", type: "checking", current_balance_cents: 100000 });
    await one(a.db, "transactions", { account_id: acct.id, date: "2027-01-05", amount_cents: -500, original_amount_cents: -500, merchant: "Cafe" });
    const goal = await one(a.db, "financial_goals", { name: "House", target_cents: 100000 });
    await one(a.db, "goal_contributions", { goal_id: goal.id, user_id: a.id, amount_cents: 1000 });
    await one(a.db, "bills", { name: "Rent", amount_cents: 100, frequency: "monthly", anchor_date: "2027-01-01" });
    for (const t of [...TABLES, "bank_connection_secrets", "sync_logs", "push_subscriptions", "notification_deliveries", "scheduled_jobs", "rate_limits"]) {
      const mine = await x.db.from(t).select("*"), none = await anon().from(t).select("*");
      const rows = (mine.data ?? []) as { household_id?: string; id?: string; user_id?: string }[];
      expect(rows.filter((r) => r.household_id === hid || r.id === hid || [a.id, b.id].includes(r.user_id ?? r.id ?? "")), t).toEqual([]);
      expect(none.data ?? [], t).toEqual([]);
    }
  });
  it("blocks reads and writes by guessed id", async () => {
    const g = (await ok(a.db.from("financial_goals").select()))[0], acct = (await ok(a.db.from("accounts").select()))[0];
    expect((await x.db.from("financial_goals").select().eq("id", g.id)).data).toEqual([]);
    expect((await x.db.from("financial_goals").update({ target_cents: 1 }).eq("id", g.id).select()).data).toEqual([]);
    expect((await x.db.from("financial_goals").insert({ household_id: hid, name: "sneak", target_cents: 1 })).error?.code).toBe("42501");
    expect((await x.db.from("goal_contributions").insert({ goal_id: g.id, user_id: x.id, amount_cents: 1 })).error).toBeTruthy();
    expect((await x.db.from("transactions").insert({ account_id: acct.id, date: "2027-01-01", amount_cents: 1, original_amount_cents: 1, merchant: "m" })).error).toBeTruthy();
    const own = await one(x.db, "financial_goals", { name: "Mine", target_cents: 5 });
    expect((await x.db.from("financial_goals").update({ household_id: hid }).eq("id", own.id)).error).toBeTruthy();
    expect((await x.db.from("financial_goals").update({ linked_account_id: acct.id }).eq("id", own.id)).error).toBeTruthy();
    expect((await x.db.from("financial_goals").update({ owner_id: a.id }).eq("id", own.id)).error).toBeTruthy();
    expect((await x.db.from("financial_goals").delete().eq("id", own.id)).error).toBeTruthy(); // no hard deletes
  });
  it("blocks joining another household or editing its members", async () => {
    expect((await x.db.from("household_members").insert({ household_id: hid, user_id: x.id })).error).toBeTruthy();
    expect((await x.db.from("household_members").update({ household_id: hid }).eq("user_id", x.id)).error).toBeTruthy();
    expect((await a.db.from("households").update({ max_members: 9 }).eq("id", hid)).error).toBeTruthy();
  });
  it("keeps files inside the household", async () => {
    const file = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }), path = `${hid}/goals/${crypto.randomUUID()}.png`;
    expect((await a.db.storage.from("household-files").upload(path, file)).error).toBeNull();
    expect((await b.db.storage.from("household-files").download(path)).error).toBeNull();
    expect((await x.db.storage.from("household-files").download(path)).error).toBeTruthy();
    expect((await x.db.storage.from("household-files").upload(`${hid}/goals/evil.png`, file)).error).toBeTruthy();
    expect((await a.db.storage.from("household-files").upload(`${hid}/goals/x.html`, new Blob(["<script>"], { type: "text/html" }))).error).toBeTruthy();
  });
});

describe("two partners, one household", () => {
  it("lets both edit shared and personal goals, and records who changed what", async () => {
    const g = await one(a.db, "financial_goals", { name: "Alex's bike", scope: "personal", owner_id: a.id, target_cents: 50000 });
    await ok(b.db.from("financial_goals").update({ target_cents: 60000 }).eq("id", g.id).select());
    const log = (await ok(a.db.from("audit_logs").select().eq("record_id", g.id).eq("action", "update"))) as { actor_id: string; changes: object }[];
    expect(log[0]).toMatchObject({ actor_id: b.id, changes: { target_cents: { old: 50000, new: 60000 } } });
    expect(await ok(a.db.from("goal_adjustments").select().eq("goal_id", g.id))).toHaveLength(1);
    expect((await a.db.from("audit_logs").update({ actor_id: a.id }).eq("record_id", g.id)).error).toBeTruthy();
  });
  it("detects a simultaneous edit instead of overwriting it", async () => {
    const g = await one(a.db, "financial_goals", { name: "Trip", target_cents: 100 });
    expect(await ok(a.db.from("financial_goals").update({ target_cents: 200 }).eq("id", g.id).eq("version", g.version).select())).toHaveLength(1);
    expect(await ok(b.db.from("financial_goals").update({ target_cents: 300 }).eq("id", g.id).eq("version", g.version).select())).toHaveLength(0);
  });
  it("keeps themes and notification settings personal", async () => {
    await ok(a.db.from("user_preferences").update({ theme: { preset: "rose" } }).eq("user_id", a.id).select());
    expect((await a.db.from("user_preferences").update({ theme: { preset: "x" } }).eq("user_id", b.id).select()).data).toEqual([]);
    expect(await ok(b.db.from("user_preferences").select())).toMatchObject([{ user_id: b.id, theme: { preset: "ocean" } }]);
  });
  it("delivers one partner's contribution to the other in real time", async () => {
    const g = await one(a.db, "financial_goals", { name: "Realtime", target_cents: 100000 });
    const { data: { session } } = await b.db.auth.getSession(); await b.db.realtime.setAuth(session!.access_token); await x.db.realtime.setAuth((await x.db.auth.getSession()).data.session!.access_token);
    const seen: unknown[] = [], leaked: unknown[] = [];
    const sub = (p: Person, out: unknown[]) => new Promise<void>((r, j) => p.db.channel("t").on("postgres_changes", { event: "*", schema: "public", table: "goal_contributions" }, (e) => out.push(e.new)).subscribe((s, e) => (s === "SUBSCRIBED" ? r() : s === "CHANNEL_ERROR" ? j(e) : undefined)));
    await Promise.all([sub(b, seen), sub(x, leaked)]); await new Promise((r) => setTimeout(r, 2500));
    await one(a.db, "goal_contributions", { goal_id: g.id, user_id: a.id, amount_cents: 2500 });
    for (let i = 0; i < 40 && !seen.length; i++) await new Promise((r) => setTimeout(r, 200));
    expect(seen).toMatchObject([{ goal_id: g.id, amount_cents: 2500 }]); expect(leaked).toEqual([]);
    await b.db.removeAllChannels(); await x.db.removeAllChannels();
  });
});

describe("goal ledger", () => {
  it("records milestones, completes, and reopens on reversal", async () => {
    const g = await one(a.db, "financial_goals", { name: "Fund", target_cents: 1000 });
    await one(a.db, "goal_contributions", { goal_id: g.id, user_id: a.id, amount_cents: 500 });
    const last = await one(b.db, "goal_contributions", { goal_id: g.id, user_id: b.id, amount_cents: 500 });
    const ms = async () => (await ok(a.db.from("goal_milestones").select("milestone").eq("goal_id", g.id).order("milestone"))).map((m) => m.milestone);
    expect(await ms()).toEqual([0, 25, 50, 75, 90, 100]); expect((await ok(a.db.from("financial_goals").select().eq("id", g.id).single())).status).toBe("completed");
    await one(a.db, "goal_contributions", { goal_id: g.id, amount_cents: -500, reverses_id: last.id });
    expect(await ms()).toEqual([0, 25, 50]); expect((await ok(a.db.from("financial_goals").select().eq("id", g.id).single())).status).toBe("active");
    expect((await a.db.from("goal_contributions").insert({ goal_id: g.id, amount_cents: -500, reverses_id: last.id })).error).toBeTruthy();
    expect((await a.db.from("goal_contributions").insert({ goal_id: g.id, amount_cents: -600 })).error?.message).toContain("WITHDRAWAL_EXCEEDS_SAVED");
    expect((await a.db.from("goal_contributions").update({ amount_cents: 9 }).eq("id", last.id)).error).toBeTruthy();
  });
  it("will not earmark the same savings dollars twice, even at the same moment", async () => {
    const s = await one(a.db, "accounts", { name: "Savings", type: "savings", current_balance_cents: 10000 });
    const [g1, g2, info] = [await one(a.db, "financial_goals", { name: "G1", target_cents: 90000 }), await one(a.db, "financial_goals", { name: "G2", target_cents: 90000 }), await one(a.db, "financial_goals", { name: "Info", target_cents: 90000, is_informational: true })];
    const r = await Promise.all([a.db.from("goal_contributions").insert({ goal_id: g1.id, amount_cents: 7000, account_id: s.id }), b.db.from("goal_contributions").insert({ goal_id: g2.id, amount_cents: 7000, account_id: s.id })]);
    expect(r.filter((y) => !y.error)).toHaveLength(1); expect(r.find((y) => y.error)!.error).toMatchObject({ message: "ALLOCATION_EXCEEDS_BALANCE", details: "3000" });
    expect((await a.db.from("goal_contributions").insert({ goal_id: info.id, amount_cents: 9000, account_id: s.id })).error).toBeNull();
  });
});

describe("money records", () => {
  it("moves a manual balance with its transaction, and back again", async () => {
    const c = await one(a.db, "accounts", { name: "Cash", type: "cash", current_balance_cents: 10000 }), bal = async () => (await ok(a.db.from("accounts").select().eq("id", c.id).single())).current_balance_cents;
    const t = await one(a.db, "transactions", { account_id: c.id, date: "2027-01-05", amount_cents: -2500, original_amount_cents: 0, merchant: "Shop", affects_balance: true });
    expect(t.original_amount_cents).toBe(-2500); expect(await bal()).toBe(7500);
    await ok(b.db.from("transactions").update({ amount_cents: -1000 }).eq("id", t.id).select()); expect(await bal()).toBe(9000);
    await ok(a.db.from("transactions").update({ deleted_at: new Date().toISOString() }).eq("id", t.id).select()); expect(await bal()).toBe(10000);
  });
  it("requires splits to add up", async () => {
    const t = await one(a.db, "transactions", { date: "2027-01-05", amount_cents: -1000, original_amount_cents: 0, merchant: "Target" }), split = (n: number) => a.db.rpc("split_transaction", { p_transaction: t.id, p_splits: [{ amount_cents: -600 }, { amount_cents: n }] });
    expect((await split(-300)).error?.message).toContain("SPLIT_TOTAL_MISMATCH"); expect((await split(-400)).error).toBeNull(); expect(await ok(b.db.from("transaction_splits").select().eq("transaction_id", t.id))).toHaveLength(2);
  });
  it("imports a CSV once, applies rules, and protects imported amounts", async () => {
    const c = await one(a.db, "accounts", { name: "CSV", type: "checking" }), cat = (await ok(a.db.from("categories").select().eq("name", "Groceries")))[0];
    await one(a.db, "transaction_rules", { pattern: "kroger", category_id: cat.id });
    const rows = [{ import_hash: "h1", date: "2027-01-02", amount_cents: -4500, merchant: "KROGER 55" }, { import_hash: "h2", date: "2027-01-03", amount_cents: -100, merchant: "Gum" }];
    expect(await ok(a.db.rpc("import_transactions", { p_account: c.id, p_rows: rows }))).toEqual({ inserted: 2, duplicates: 0 }); expect(await ok(b.db.rpc("import_transactions", { p_account: c.id, p_rows: rows }))).toEqual({ inserted: 0, duplicates: 2 });
    const t = await ok(a.db.from("transactions").select().eq("import_hash", "h1").single()); expect(t.category_id).toBe(cat.id);
    expect((await a.db.from("transactions").update({ amount_cents: 1 }).eq("id", t.id)).error).toBeTruthy(); expect((await a.db.from("transactions").update({ category_id: null }).eq("id", t.id)).error).toBeNull();
  });
  it("marks a bill paid once, and undoes it", async () => {
    const bill = await one(a.db, "bills", { name: "Power", amount_cents: 9000, frequency: "monthly", anchor_date: "2027-01-10" }), pay = (p: Person) => p.db.rpc("mark_bill_paid", { p_bill: bill.id, p_due: "2027-01-10", p_amount: 9000, p_paid_on: "2027-01-09" });
    const r = await Promise.all([pay(a), pay(b)]); expect(r.filter((y) => !y.error)).toHaveLength(1);
    const o = await ok(a.db.from("bill_occurrences").select().eq("bill_id", bill.id).single()); expect(o.status).toBe("paid");
    await ok(b.db.rpc("undo_bill_payment", { p_occurrence: o.id }).then((q) => ({ ...q, data: true }))); expect((await pay(a)).error).toBeNull();
  });
  it("opens a new budget month from the last one without touching history", async () => {
    const cat = (await ok(a.db.from("categories").select().eq("name", "Pets")))[0], p1 = await ok(a.db.rpc("ensure_budget_period", { p_month: "2027-01-01" }));
    await one(a.db, "budgets", { period_id: p1, category_id: cat.id, amount_cents: 5000 });
    const p2 = await ok(b.db.rpc("ensure_budget_period", { p_month: "2027-02-01" })); expect(await ok(b.db.rpc("ensure_budget_period", { p_month: "2027-02-01" }))).toBe(p2);
    await ok(a.db.from("budgets").update({ amount_cents: 7000 }).eq("period_id", p2).select()); expect((await ok(a.db.from("budgets").select().eq("period_id", p1)))[0].amount_cents).toBe(5000);
  });
});

describe("notifications", () => {
  it("tells the partner once, respects their switches, and never notifies the person who did it", async () => {
    const mine = async (p: Person, c: string) => (await ok(p.db.from("notifications").select().eq("category", c))).length;
    const before = [await mine(a, "partner_activity"), await mine(b, "partner_activity")];
    const bill = await one(a.db, "bills", { name: "Notify me", amount_cents: 100, frequency: "monthly", anchor_date: "2027-01-10" });
    expect([await mine(a, "partner_activity"), await mine(b, "partner_activity")]).toEqual([before[0], before[1] + 1]);
    await ok(a.db.from("bills").update({ amount_cents: 200 }).eq("id", bill.id).select()); await ok(a.db.from("bills").update({ amount_cents: 300 }).eq("id", bill.id).select());
    expect(await mine(b, "partner_activity")).toBe(before[1] + 2);
    await ok(b.db.from("notification_preferences").upsert({ user_id: b.id, category: "partner_activity", push: false, in_app: false }).select());
    await one(a.db, "bills", { name: "Quiet", amount_cents: 100, frequency: "monthly", anchor_date: "2027-01-10" }); expect(await mine(b, "partner_activity")).toBe(before[1] + 2);
  });
});

describe("two-step verification", () => {
  it("locks the household until the second step is passed", async () => {
    const e = await ok(b.db.auth.mfa.enroll({ factorType: "totp" })), secret = (e as unknown as { totp: { secret: string } }).totp.secret;
    const code = () => { const k = Buffer.from([...secret].reduce((s, c) => s + "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0"), "").match(/.{8}/g)!.map((z) => parseInt(z, 2))), t = Buffer.alloc(8); t.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000))); const h = createHmac("sha1", k).update(t).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0"); };
    expect((await b.db.auth.mfa.challengeAndVerify({ factorId: e.id, code: code() })).error).toBeNull();
    expect((await ok(b.db.from("financial_goals").select())).length).toBeGreaterThan(0);
    const fresh = anon(); await fresh.auth.signInWithPassword({ email: b.email, password: b.password });
    for (const t of ["financial_goals", "accounts", "transactions", "households", "profiles", "notifications"]) expect((await fresh.from(t).select()).data, t).toEqual([]);
    expect((await fresh.from("financial_goals").insert({ name: "n", target_cents: 1 })).error).toBeTruthy();
  });
});
void xhid;

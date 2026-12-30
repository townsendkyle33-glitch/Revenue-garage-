import { createHmac } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { startOneSignalMock } from "../mocks/onesignal.mjs";
import { startPlaidMock } from "../mocks/plaid.mjs";
import { accessible, admin, env, resetDatabase, sheet, signIn, stubVendors, watch } from "./helpers";

// One story told in order: two people set up one household and use it from two separate browsers.
test.describe.configure({ mode: "serial" });
const A = { name: "Alex", email: "alex@example.test", pw: "correct-horse-9-battery" }, B = { name: "Sam", email: "sam@example.test", pw: "another-horse-7-battery" };
let ca: BrowserContext, cb: BrowserContext, a: Page, b: Page, errA: string[], errB: string[], invite = "", plaid: Awaited<ReturnType<typeof startPlaidMock>>, push: Awaited<ReturnType<typeof startOneSignalMock>>;
/** What an authenticator app would show for this key. */
const totp = (secret: string, at = Date.now()) => { const bits = [...secret.replace(/=+$/, "")].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join(""), key = Buffer.from(bits.match(/.{8}/g)!.map((x) => parseInt(x, 2))), t = Buffer.alloc(8); t.writeBigUInt64BE(BigInt(Math.floor(at / 30000))); const h = createHmac("sha1", key).update(t).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0"); };
const later = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const tick = (p: Page) => p.request.post("/api/cron/tick", { headers: { authorization: `Bearer ${env.CRON_SECRET}` } });
const cheer = async (p: Page, t: string) => { await expect(p.getByRole("heading", { name: t })).toBeVisible(); await p.getByRole("button", { name: "Keep going" }).click(); await expect(p.locator("dialog[open]")).toHaveCount(0); };

test.beforeAll(async ({ browser }) => {
  await resetDatabase(); plaid = await startPlaidMock(8555); push = await startOneSignalMock(8556);
  const o = { baseURL: "http://localhost:3000", viewport: { width: 393, height: 852 }, hasTouch: true, timezoneId: "America/New_York", acceptDownloads: true };
  ca = await browser.newContext(o); cb = await browser.newContext(o); await stubVendors(ca); await stubVendors(cb);
  a = await ca.newPage(); b = await cb.newPage(); errA = watch(a); errB = watch(b);
});
test.afterAll(async () => { await ca?.close(); await cb?.close(); plaid?.close(); push?.close(); });

test("nobody gets in without an account, and nobody can sign themselves up", async () => {
  await a.goto("/app"); await a.waitForURL("**/login**"); await accessible(a, "login");
  const s = await a.request.post(`${env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/signup`, { headers: { apikey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY }, data: { email: "intruder@example.test", password: "correct-horse-9-battery" } });
  expect(s.status()).toBeGreaterThanOrEqual(400);
  const r = await a.request.post("/api/setup", { headers: { origin: "http://localhost:3000" }, data: { token: "wrong", email: "x@example.test", password: A.pw, displayName: "X", householdName: "X", timezone: "UTC" } });
  expect(r.status()).toBe(403);
});
test("the first person sets up the household", async () => {
  await a.goto("/setup"); await accessible(a, "setup");
  await a.getByLabel("Setup code").fill(env.SETUP_TOKEN); await a.getByLabel("Household name").fill("Test home"); await a.getByLabel("Your name").fill(A.name); await a.getByLabel("Email").fill(A.email); await a.getByLabel(/password/i).first().fill(A.pw);
  await a.getByRole("button", { name: /create|set up/i }).click();
  await expect(a.getByRole("heading", { name: "Welcome, Alex" })).toBeVisible({ timeout: 20_000 }); await accessible(a, "onboarding 1");
});
test("onboarding invites a partner and adds real entries, with nothing invented", async () => {
  const next = () => a.getByRole("button", { name: "Continue" }).click();
  await next(); await a.getByLabel(/email/i).fill(B.email); await a.getByRole("button", { name: /invit/i }).click();
  invite = await a.getByLabel("Invitation link").inputValue(); expect(invite).toContain("/invite#");
  await next(); await a.getByRole("button", { name: "Emerald" }).click(); await accessible(a, "onboarding appearance");
  await next(); expect((await admin.from("accounts").select("id")).data).toEqual([]);
  await a.getByRole("button", { name: "Add an account" }).click(); await sheet(a).getByLabel("Name", { exact: true }).fill("Joint checking"); await sheet(a).getByLabel("Balance").fill("5000"); await sheet(a).getByLabel("Whose money").selectOption("joint"); await accessible(a, "account form"); await sheet(a).getByRole("button", { name: /^(Add|Save|Save changes)$/ }).click();
  await expect(a.getByText("$5,000")).toBeVisible();
  await next(); await a.getByRole("button", { name: "Skip" }).click();
  await a.getByRole("button", { name: "Add a bill" }).click(); await sheet(a).getByLabel("Name", { exact: true }).fill("Electric"); await sheet(a).getByLabel("Amount").fill("120.50"); await sheet(a).getByLabel("Next due date").fill(later(3)); await sheet(a).getByRole("button", { name: /^(Add|Save|Save changes)$/ }).click(); await expect(a.getByText("$120.50")).toBeVisible();
  await next(); await a.getByRole("button", { name: "Skip for now" }).click();
  await a.getByRole("button", { name: "Add a goal" }).click(); await sheet(a).getByLabel("Name", { exact: true }).fill("Emergency fund"); await sheet(a).getByLabel("Target", { exact: true }).fill("1000"); await sheet(a).getByRole("button", { name: /^(Add|Save|Save changes)$/ }).click(); await expect(a.locator("dialog[open]")).toHaveCount(0); await expect(a.getByText("Emergency fund")).toBeVisible();
  await next(); await next(); await a.getByRole("button", { name: "Open my dashboard" }).click();
  await expect(a.getByRole("heading", { name: /Alex/ })).toBeVisible(); await expect(a.getByText("Electric").first()).toBeVisible(); await accessible(a, "home");
});
test("the partner joins with a link that works once", async () => {
  await b.goto(invite); await expect(b.getByRole("heading", { name: "Join Test home" })).toBeVisible(); await accessible(b, "invite");
  await b.getByLabel("Your name").fill(B.name); await b.getByLabel(/password/i).first().fill(B.pw); await b.getByRole("button", { name: /join/i }).click();
  await expect(b.getByRole("heading", { name: "Welcome, Sam" })).toBeVisible({ timeout: 20_000 }); await b.getByRole("button", { name: "Finish later" }).click();
  await expect(b.getByText("Electric").first()).toBeVisible();
  const c = await b.context().browser()!.newContext({ baseURL: "http://localhost:3000" }), p = await c.newPage(); await p.goto(invite); await expect(p.getByText("This invitation can't be used")).toBeVisible(); await c.close();
});
test("a contribution by one appears on the other's open screen, and both can edit goals", async () => {
  await a.goto("/app/goals"); await b.goto("/app/goals"); await expect(b.getByText("0%").first()).toBeVisible(); await b.waitForTimeout(1500);
  await a.getByText("Emergency fund").first().click(); await a.getByRole("button", { name: /add money/i }).first().click(); await sheet(a).getByLabel("Amount").fill("250"); await sheet(a).getByRole("button", { name: "Add money" }).click();
  await expect(b.getByText("25%").first()).toBeVisible(); // no reload on Sam's side
  for (const p of [a, b]) await cheer(p, "A quarter of the way");
  await b.getByText("Emergency fund").first().click(); await b.getByRole("button", { name: "Edit goal" }).click(); await sheet(b).getByLabel("Target", { exact: true }).fill("500"); await sheet(b).getByRole("button", { name: /^(Add|Save|Save changes)$/ }).click();
  await expect(a.getByText("50%").first()).toBeVisible(); for (const p of [a, b]) await cheer(p, "Halfway there");
  await a.goto("/app/activity"); await expect(a.getByText("$1,000").first()).toBeVisible(); await expect(a.getByText("$500").first()).toBeVisible();
});
test("a personal goal is visible to both", async () => {
  await b.goto("/app/goals"); await b.getByRole("button", { name: "Add a goal" }).first().click(); await sheet(b).getByLabel("Name", { exact: true }).fill("Sam camera"); await sheet(b).getByLabel("Who it's for").selectOption({ label: "Sam" }); await sheet(b).getByLabel("Target", { exact: true }).fill("900"); await sheet(b).getByRole("button", { name: /^(Add|Save|Save changes)$/ }).click();
  await a.goto("/app/goals"); await expect(a.getByText("Sam's goals")).toBeVisible(); await expect(a.getByText("Sam camera")).toBeVisible();
});
test("editing the same record at once asks instead of overwriting", async () => {
  const id = (await admin.from("financial_goals").select("id").eq("name", "Emergency fund").single()).data!.id;
  await a.goto(`/app/goals/${id}`); await b.goto(`/app/goals/${id}`);
  await a.getByRole("button", { name: "Edit goal" }).click(); await b.getByRole("button", { name: "Edit goal" }).click();
  await sheet(b).getByLabel("Target", { exact: true }).fill("600"); await sheet(b).getByRole("button", { name: /^(Add|Save|Save changes)$/ }).click(); await expect(b.locator("dialog[open]")).toHaveCount(0);
  await sheet(a).getByLabel("Target", { exact: true }).fill("700"); await sheet(a).getByRole("button", { name: /^(Add|Save|Save changes)$/ }).click();
  await expect(a.getByText(/Sam/).last()).toBeVisible(); await expect(sheet(a)).toContainText("$600"); await a.screenshot({ path: "test-results/conflict.png" });
  expect((await admin.from("financial_goals").select("target_cents").eq("id", id).single()).data!.target_cents).toBe(60000);
});
test("each person's theme is their own", async () => {
  await a.goto("/app/settings/appearance"); const accent = (p: Page) => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent")); const before = await accent(b);
  await a.getByRole("button", { name: "Rose" }).click(); await a.getByRole("button", { name: "Dark", exact: true }).click(); await expect.poll(() => a.evaluate(() => document.documentElement.dataset.mode)).toBe("dark"); await a.waitForTimeout(600);
  await b.reload(); await expect(b.locator("h1").first()).toBeVisible(); expect(await accent(b)).toBe(before); expect(await accent(a)).not.toBe(before); expect(await b.evaluate(() => document.documentElement.dataset.mode)).not.toBe("dark");
  await accessible(a, "appearance, dark rose");
});
test("budgets and bills are still there after signing out and in", async () => {
  await a.goto("/app/budget"); await a.getByRole("button", { name: /set|start/i }).first().click(); await a.getByLabel("Groceries").first().fill("600"); await a.getByRole("button", { name: /save/i }).last().click(); await expect.poll(async () => (await admin.from("budgets").select("id").eq("amount_cents", 60000)).data!.length).toBe(1);
  await a.goto("/app/bills"); await a.getByRole("button", { name: "Mark Electric paid" }).first().click(); await sheet(a).getByRole("button", { name: "Mark paid" }).click(); await expect.poll(async () => (await admin.from("bill_payments").select("id")).data!.length).toBe(1);
  await a.goto("/app/settings"); await a.getByRole("button", { name: "Sign out" }).click(); await a.waitForURL("**/login**"); await a.goto("/app"); await a.waitForURL("**/login**");
  await signIn(a, A.email, A.pw); await a.goto("/app/budget"); await expect(a.getByText("$600").first()).toBeVisible(); await a.goto("/app/bills"); await expect(a.getByText("Electric").first()).toBeVisible();
});
test("a bank connects read-only, syncs, stays private until shared, and never double counts", async () => {
  await a.goto("/app/accounts"); await a.getByRole("button", { name: /connect a bank/i }).click();
  await expect(sheet(a).getByText("Choose what to share")).toBeVisible({ timeout: 20_000 }); await expect(sheet(a).getByText(/Plaid Checking/)).toBeVisible(); await accessible(a, "bank consent");
  await b.goto("/app/accounts"); await expect(b.getByText("Joint checking")).toBeVisible(); await expect(b.getByText(/Plaid Checking/)).toHaveCount(0);
  for (const t of await sheet(a).getByText("Share with Sam").all()) await t.click(); await sheet(a).getByRole("button", { name: /^(Add|Save|Save changes)$/ }).click();
  await expect(b.getByText(/Plaid Checking/)).toBeVisible();
  const t = (await admin.from("transactions").select("kind, amount_cents, merchant").eq("source", "plaid")).data!; expect(t).toHaveLength(7); expect(t.filter((x) => x.kind === "transfer")).toHaveLength(2); expect(t.filter((x) => x.kind === "card_payment")).toHaveLength(2);
  const link = plaid.state.calls.find((c: { path: string }) => c.path === "/link/token/create")!.body; expect(link.products).toEqual(["transactions"]);
});
test("a signed webhook brings new transactions in; a forged one is refused; repeats add nothing", async () => {
  const item = [...plaid.state.items.values()][0] as { id: string; accounts: { account_id: string }[]; updates: object[] }, cc = item.accounts[2].account_id;
  item.updates.push({ added: [plaid.txn({ transaction_id: "wh-1", account_id: cc, amount: 23.45, date: later(0), name: "HARDWARE STORE", merchant_name: "Hardware Store" })], modified: [], removed: [] });
  const body = JSON.stringify({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: item.id }), send = (sig: string) => a.request.post("/api/plaid/webhook", { data: body, headers: { "content-type": "application/json", "plaid-verification": sig } });
  expect((await send("forged")).status()).toBe(401); expect((await send(plaid.signWebhook(body))).status()).toBe(200); expect((await send(plaid.signWebhook(body))).status()).toBe(200);
  await b.goto("/app/transactions"); await expect(b.getByText("Hardware Store")).toBeVisible({ timeout: 15_000 });
  expect((await admin.from("transactions").select("id").eq("merchant", "Hardware Store")).data).toHaveLength(1);
});
test("alerts reach both people's devices, once", async () => {
  await admin.from("user_preferences").update({ quiet_start: "00:00", quiet_end: "00:00" }).gte("onboarding_step", 0);
  for (const p of [a, b]) { await p.goto("/app/settings/notifications"); await p.getByRole("button", { name: /turn on/i }).click(); await expect(p.getByText("This device", { exact: true })).toBeVisible(); await p.getByRole("button", { name: "Send a test" }).click(); await expect(p.getByText(/Test sent/)).toBeVisible(); }
  const to = () => new Set([...push.state.delivered.values()].map((d: { include_aliases: { external_id: string[] } }) => d.include_aliases.external_id[0])); expect(to().size).toBe(2);
  expect((await a.request.post("/api/cron/tick")).status()).toBe(401);
  expect((await tick(a)).status()).toBe(200); const n = push.state.delivered.size; expect((await tick(a)).status()).toBe(200); expect(push.state.delivered.size).toBe(n);
  await b.goto("/app/notifications"); await expect(b.getByText(/Alex added/).first()).toBeVisible();
});
test("every add form saves to the real database", async () => {
  const save = async () => { await sheet(b).getByRole("button", { name: /^(Add|Save)$/ }).click(); }, closed = () => expect(b.locator("dialog[open]")).toHaveCount(0), rows = async (t: string, col: string, v: string) => expect.poll(async () => (await admin.from(t).select("id").eq(col, v)).data?.length).toBe(1), name = (n: string) => sheet(b).getByLabel("Name", { exact: true }).fill(n);
  await b.goto("/app/income"); await b.getByRole("button", { name: "Add income" }).first().click(); await b.getByRole("button", { name: /Regular income/ }).click(); await name("Payroll"); await sheet(b).getByLabel("Expected amount").fill("2000"); await save(); await closed(); await rows("income_sources", "name", "Payroll");
  await b.getByRole("button", { name: "Add income" }).first().click(); await b.getByRole("button", { name: /One-time/ }).click(); await name("Commission"); await sheet(b).getByText("The amount varies").click(); await sheet(b).getByLabel("Expected amount").fill("3000"); await sheet(b).getByLabel("In a slow month").fill("1000"); await sheet(b).getByLabel("In a great month").fill("6000"); await save(); await closed(); await rows("expected_income", "name", "Commission");
  await b.getByRole("button", { name: "Edit", exact: true }).click(); await b.getByRole("button", { name: "Add a split" }).click(); await sheet(b).getByLabel("Percent").fill("50"); await save(); await rows("income_allocation_rules", "percent_bp", "5000");
  await b.goto("/app/net-worth"); await b.getByRole("button", { name: "Add an asset or debt" }).click(); await b.getByRole("button", { name: /Something you own/ }).click(); await name("Hatchback"); await sheet(b).getByLabel("Value today").fill("9000"); await save(); await closed(); await rows("assets", "name", "Hatchback");
  await b.goto("/app/debt"); await b.getByRole("button", { name: "Add a debt" }).first().click(); await name("Car loan"); await sheet(b).getByLabel("Balance", { exact: true }).fill("4000"); await sheet(b).getByLabel("Minimum payment").fill("200"); await save(); await closed(); await rows("liabilities", "name", "Car loan");
  await b.goto("/app/bills"); await b.getByRole("button", { name: "Subscriptions" }).click(); await b.getByRole("button", { name: /add/i }).first().click(); await name("Streamly"); await sheet(b).getByLabel("Amount").fill("15"); await save(); await closed(); await rows("subscriptions", "status", "active");
  await b.goto("/app/budget"); await b.getByRole("button", { name: "Add to budget" }).click(); await sheet(b).getByLabel("Category").selectOption({ label: await sheet(b).locator("option", { hasText: "Travel" }).innerText() }); await sheet(b).getByLabel("Amount a month").fill("90"); await save(); await closed(); await rows("budgets", "amount_cents", "9000");
  await b.getByRole("button", { name: "Edit categories" }).click(); await b.getByRole("button", { name: "New category" }).click(); await name("Garden"); await save(); await rows("categories", "name", "Garden");
  await b.goto("/app/transactions"); await b.getByRole("button", { name: "Add a transaction" }).click(); await sheet(b).getByLabel("Amount").fill("12.34"); await sheet(b).getByLabel("Merchant").fill("Corner cafe"); await sheet(b).getByRole("button", { name: /^(Add|Save)/ }).last().click(); await closed(); await rows("transactions", "merchant", "Corner cafe");
  await b.getByRole("button", { name: "Rules" }).click(); await b.getByRole("button", { name: /new rule|add a rule/i }).click(); await sheet(b).getByLabel("This text").fill("cafe"); await sheet(b).getByLabel("Set the category to").selectOption({ index: 1 }); await save(); await rows("transaction_rules", "pattern", "cafe");
  await expect.poll(async () => (await admin.from("transactions").select("category_id").eq("merchant", "Corner cafe").single()).data?.category_id).not.toBeNull();
});
test("everything can be exported", async () => {
  await a.goto("/app/settings/data"); const [d] = await Promise.all([a.waitForEvent("download"), a.getByRole("button", { name: /everything|all/i }).first().click()]);
  const s = (await import("node:fs")).readFileSync((await d.path())!, "utf8"); expect(s).toContain("Electric"); expect(s).toContain("Emergency fund"); expect(s).not.toMatch(/access-sandbox|token_hash|ciphertext/);
});
test("the built-in advisor answers from the same figures", async () => {
  await a.goto("/app/advisor"); await a.getByRole("button", { name: /Which subscriptions/ }).click(); await expect(a.getByText(/subscription/i).nth(1)).toBeVisible(); await accessible(a, "advisor");
});
test("signing in with an emailed code works", async () => {
  await ca.clearCookies(); await a.goto("/login"); await a.getByRole("button", { name: /code/i }).click(); await a.getByLabel("Email").fill(A.email); await a.getByRole("button", { name: /send|email/i }).first().click(); await expect(a.getByLabel("6-digit code")).toBeVisible();
  let code = ""; await expect.poll(async () => { const l = await (await a.request.get(`http://127.0.0.1:54324/api/v1/search?query=${encodeURIComponent(`to:"${A.email}"`)}`)).json(); if (!l.messages?.length) return ""; const m = await (await a.request.get(`http://127.0.0.1:54324/api/v1/message/${l.messages[0].ID}`)).json(); return (code = /\b\d{6}\b/.exec(m.Text)?.[0] ?? ""); }).toMatch(/^\d{6}$/);
  await a.getByLabel("6-digit code").fill(code); await a.getByRole("button", { name: "Continue" }).click(); await a.waitForURL("**/app**"); await expect(a.getByRole("heading", { name: /Alex/ })).toBeVisible();
});
test("two-step sign-in protects the data itself, not just the screen", async () => {
  await b.goto("/app/settings/security"); await b.getByRole("button", { name: "Set up" }).click(); const secret = await sheet(b).locator("code").innerText(); await accessible(b, "two-step setup");
  await sheet(b).getByRole("textbox").fill(totp(secret)); await sheet(b).getByRole("button", { name: "Turn on" }).click(); await expect(b.getByText("On", { exact: true })).toBeVisible();
  await b.goto("/app/settings"); await b.getByRole("button", { name: "Sign out" }).click(); await b.waitForURL("**/login**");
  await b.getByLabel("Email").fill(B.email); await b.getByLabel("Password").fill(B.pw); await b.getByRole("button", { name: "Sign in", exact: true }).click(); await expect(b.getByRole("heading", { name: "Two-step sign-in" })).toBeVisible();
  const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } }); await db.auth.signInWithPassword({ email: B.email, password: B.pw }); expect((await db.from("accounts").select("id")).data).toEqual([]); // password alone
  await b.getByLabel("6-digit code").fill(totp(secret, Date.now() + 30000)); await b.getByRole("button", { name: "Continue" }).click(); await b.waitForURL("**/app**"); await expect(b.getByRole("heading", { name: /Sam/ })).toBeVisible();
});
test("disconnecting a bank revokes it and can erase what it brought in", async () => {
  await b.goto("/app/accounts"); await expect(b.getByText("Mock Bank").first()).toBeVisible(); await expect(b.getByRole("button", { name: "Disconnect" })).toHaveCount(0); // only the person who connected it can
  await a.goto("/app/accounts"); await a.getByRole("button", { name: "Disconnect" }).click(); await sheet(a).getByText("Also delete its accounts").click(); await sheet(a).getByRole("button", { name: "Disconnect and delete" }).click(); await expect(a.locator("dialog[open]")).toHaveCount(0);
  expect([...plaid.state.items.values()].every((i: { removed: boolean }) => i.removed)).toBe(true); expect((await admin.from("bank_connection_secrets").select("connection_id")).data).toEqual([]); expect((await admin.from("transactions").select("id").eq("source", "plaid")).data).toEqual([]); await expect(b.getByText(/Plaid Checking/)).toHaveCount(0);
});
test("no screen logged an error along the way", async () => { // 401 and 403 lines come from the sign-in checks above
  const real = [...errA, ...errB].filter((e) => !/status of 40\d/.test(e)); expect(real).toEqual([]);
});
test("deleting the household needs the password and leaves nothing behind", async () => {
  await a.goto("/app/settings/data"); await a.getByRole("button", { name: "Delete everything" }).click(); await sheet(a).getByLabel(/to confirm/).fill("Test home"); await sheet(a).getByLabel("Your password").fill("not-my-password-1"); await sheet(a).getByRole("button", { name: "Delete permanently" }).click(); await expect(sheet(a).getByRole("alert").or(sheet(a).getByText(/password/i).last())).toBeVisible();
  expect((await admin.from("households").select("id")).data).toHaveLength(1);
  await sheet(a).getByLabel("Your password").fill(A.pw); await sheet(a).getByRole("button", { name: "Delete permanently" }).click(); await a.waitForURL("**/login**");
  for (const t of ["households", "transactions", "financial_goals", "audit_logs", "profiles"]) expect((await admin.from(t).select("*")).data, t).toEqual([]); expect((await admin.auth.admin.listUsers()).data.users).toEqual([]);
});

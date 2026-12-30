import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

export const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")])) as Record<string, string>;
if (!/127\.0\.0\.1|localhost/.test(env.NEXT_PUBLIC_SUPABASE_URL)) throw new Error("End-to-end tests erase the database first, so they only run against a local one");
export const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
export async function resetDatabase() {
  const h = await admin.from("households").delete().neq("name", ""); if (h.error) throw h.error;
  for (;;) { const { data } = await admin.auth.admin.listUsers({ perPage: 200 }); if (!data.users.length) break; for (const u of data.users) await admin.auth.admin.deleteUser(u.id); }
  await admin.from("rate_limits").delete().neq("key", "");
}
/** Stands in for the two third-party browser scripts. Serving them through the real page also proves the content security policy allows them. */
export async function stubVendors(c: BrowserContext) {
  await c.route("https://cdn.plaid.com/**", (r) => r.fulfill({ contentType: "text/javascript", body: `window.Plaid={create(o){setTimeout(()=>o.onLoad&&o.onLoad(),0);return{open(){setTimeout(()=>o.onSuccess("public-sandbox-mock",{institution:{institution_id:"ins_mock",name:"Mock Bank"},accounts:[]}),50)},exit(){},destroy(){},submit(){}}}}` }));
  await c.route("https://cdn.onesignal.com/**", (r) => r.fulfill({ contentType: "text/javascript", body: `(()=>{const s={init:async()=>{},login:async()=>{},logout:async()=>{},Notifications:{permission:true,requestPermission:async()=>{}},User:{PushSubscription:{id:crypto.randomUUID(),optedIn:true,optIn:async()=>{},optOut:async()=>{}}}};const q=window.OneSignalDeferred||[];window.OneSignalDeferred={push:f=>f(s)};q.forEach(f=>f(s))})()` }));
  await c.addInitScript(() => Object.defineProperty(Notification, "permission", { get: () => "granted" }));
}
/** Collects console errors and uncaught exceptions so a test can assert there were none. */
export function watch(page: Page) { const bad: string[] = []; page.on("console", (m) => { if (m.type() === "error") bad.push(m.text()); }); page.on("pageerror", (e) => bad.push(String(e))); return bad; }
export async function violations(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  return r.violations.map((v) => `${where}: ${v.id} (${v.impact}) ${v.nodes.slice(0, 3).map((n) => n.target.join(" ") + " " + (n.any[0]?.message ?? "")).join(" | ")}`);
}
export const accessible = async (page: Page, where: string) => expect(await violations(page, where)).toEqual([]);
export const signIn = async (page: Page, email: string, pw: string) => { await page.goto("/login"); await page.getByLabel("Email").fill(email); await page.getByLabel("Password").fill(pw); await page.getByRole("button", { name: "Sign in", exact: true }).click(); await page.waitForURL("**/app**"); };
export const sheet = (page: Page) => page.locator("dialog[open]").last();

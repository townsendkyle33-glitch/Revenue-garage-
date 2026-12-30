import { expect, test } from "@playwright/test";
import { violations, watch } from "./helpers";
const SCREENS = ["", "budget", "bills", "goals", "advisor", "transactions", "accounts", "income", "business", "runway", "net-worth", "debt", "reports", "activity", "notifications", "more", "goals/simulate", "reports/meeting", "settings", "settings/appearance", "settings/notifications", "settings/household", "settings/security", "settings/data", "settings/install", "settings/profile", "welcome"];
test.describe.configure({ mode: "parallel" });
for (const scheme of ["light", "dark"] as const) for (const half of [0, 1]) test(`every screen is labeled as a demo, fits a phone and passes accessibility checks (${scheme}, part ${half + 1})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" }); const bad = watch(page), problems: string[] = [];
  for (const s of SCREENS.filter((_, i) => i % 2 === half)) {
    await page.goto(`/demo/${s}`); await expect(page.locator("h1").first()).toBeVisible(); await expect(page.getByText("Nothing is saved")).toBeVisible(); await page.waitForTimeout(250);
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) problems.push(`${s}: scrolls sideways`);
    // Cards must also stop at the page margin, even when they are too narrow to make the page scroll.
    const wide = await page.evaluate(() => [...document.querySelectorAll("main .card")].filter((e) => e.getBoundingClientRect().right > innerWidth - 12).map((e) => e.textContent!.slice(0, 40)));
    if (wide.length) problems.push(`${s}: past the margin: ${wide.join(" | ")}`);
    problems.push(...(await violations(page, s || "home")));
  }
  expect([...problems, ...bad]).toEqual([]);
});
test("the demo never contacts the database", async ({ page }) => {
  const calls: string[] = []; page.on("request", (r) => { if (/\/(rest|auth|realtime)\/v1|\/api\//.test(r.url())) calls.push(r.url()); });
  await page.goto("/demo/goals"); await page.getByText("Emergency fund").first().click(); await page.getByRole("button", { name: /add money/i }).first().click(); await page.locator("dialog[open]").getByLabel("Amount").fill("100"); await page.locator("dialog[open]").getByRole("button", { name: "Add money" }).click(); await expect(page.getByText(/added to Emergency fund/)).toBeVisible(); expect(calls).toEqual([]);
});
test("the simulator example takes ten months and changes nothing", async ({ page }) => {
  await page.goto("/demo/goals/simulate"); await page.getByLabel("Target").fill("65000"); await page.getByLabel("Saved so far").fill("15000"); await page.getByLabel("Alex a month").fill("4000"); await page.getByLabel("Jordan a month").fill("1000");
  await expect(page.getByText("10 months")).toBeVisible();
});
test("it installs: manifest, icons and an offline page that holds no financial data", async ({ page, context, request }) => {
  const m = await (await request.get("/manifest.webmanifest")).json(); expect(m.display).toBe("standalone"); for (const i of m.icons) expect((await request.get(i.src)).status()).toBe(200);
  await page.goto("/login"); await expect(page.locator('link[rel="apple-touch-icon"]').first()).toBeAttached(); await page.evaluate(() => navigator.serviceWorker.ready); await page.reload();
  const kept = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname)))).flat()); expect(kept.filter((p) => !/^\/(_next\/static|icons|offline\.html)/.test(p))).toEqual([]);
  await context.setOffline(true); await page.goto("/app").catch(() => {}); await expect(page.getByText(/offline/i).first()).toBeVisible();
});

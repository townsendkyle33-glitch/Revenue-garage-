import { defineConfig, devices } from "@playwright/test";
/** Runs the production build against the local Supabase stack. `npm run test:e2e` builds and prepares everything. */
export default defineConfig({
  testDir: "tests/e2e", workers: 4, timeout: 45_000, expect: { timeout: 10_000 }, reporter: [["list"]], outputDir: "test-results",
  use: { actionTimeout: 8_000, baseURL: "http://localhost:3000", trace: "retain-on-failure", screenshot: "only-on-failure", ...devices["Desktop Chrome"], viewport: { width: 393, height: 852 }, hasTouch: true, deviceScaleFactor: 1 },
  webServer: { command: "npm run start", url: "http://localhost:3000/login", reuseExistingServer: true, timeout: 30_000 },
});

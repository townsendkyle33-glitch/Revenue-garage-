// Writes .env.local for the local Supabase stack with throwaway secrets. Pass --mocks to point Plaid and OneSignal at tests/mocks. Never used for a deployment.
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
if (existsSync(".env.local") && !process.argv.includes("--force")) { console.error(".env.local already exists. Use --force to replace it."); process.exit(1); }
const s = JSON.parse(execFileSync("npx", ["supabase", "status", "--output", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })), hex = () => randomBytes(24).toString("hex"), mocks = process.argv.includes("--mocks"), port = process.env.PORT ?? "3000";
const e = { NEXT_PUBLIC_SUPABASE_URL: s.API_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: s.PUBLISHABLE_KEY, SUPABASE_SECRET_KEY: s.SECRET_KEY, APP_URL: `http://localhost:${port}`, SETUP_TOKEN: hex(), CRON_SECRET: hex(), TOKEN_ENCRYPTION_KEY: `k1:${randomBytes(32).toString("base64")}` };
if (mocks) Object.assign(e, { ALLOW_LOCAL_MOCKS: "true", PLAID_CLIENT_ID: "mock", PLAID_SECRET: "mock", PLAID_ENV: "sandbox", PLAID_BASE_URL: "http://127.0.0.1:8555", NEXT_PUBLIC_ONESIGNAL_APP_ID: "00000000-0000-4000-8000-000000000000", ONESIGNAL_REST_API_KEY: "mock", ONESIGNAL_BASE_URL: "http://127.0.0.1:8556", ONESIGNAL_IDENTITY_PRIVATE_KEY: generateKeyPairSync("ec", { namedCurve: "P-256", privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey.replace(/\n/g, "\\n") });
writeFileSync(".env.local", Object.entries(e).map(([k, v]) => `${k}="${v}"`).join("\n") + "\n", { mode: 0o600 });
console.log(".env.local written. Your setup code is SETUP_TOKEN in that file.");

import "server-only";
const v = (k: string) => process.env[k]?.trim() || undefined;
export function must(k: string): string { const x = v(k); if (!x) throw new Error(`Missing environment variable ${k}. See .env.example.`); return x; }
const local = () => process.env.NODE_ENV !== "production" || v("ALLOW_LOCAL_MOCKS") === "true";

export const env = {
  supabaseUrl: () => must("NEXT_PUBLIC_SUPABASE_URL"),
  publishableKey: () => must("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
  secretKey: () => must("SUPABASE_SECRET_KEY"),
  setupToken: () => v("SETUP_TOKEN"),
  cronSecret: () => v("CRON_SECRET"),
  appUrl: () => v("APP_URL"),
  plaid() {
    const clientId = v("PLAID_CLIENT_ID"), secret = v("PLAID_SECRET"), e = v("PLAID_ENV") ?? "sandbox";
    if (!clientId || !secret || !v("TOKEN_ENCRYPTION_KEY")) return null;
    if (e !== "sandbox" && e !== "production") throw new Error("PLAID_ENV must be sandbox or production");
    // Real bank connections need a second, deliberate switch.
    if (e === "production" && v("PLAID_PRODUCTION_APPROVED") !== "true") return null;
    const baseUrl = (local() && v("PLAID_BASE_URL")) || (e === "production" ? "https://production.plaid.com" : "https://sandbox.plaid.com");
    return { clientId, secret, environment: e as "sandbox" | "production", baseUrl, redirectUri: v("PLAID_REDIRECT_URI"), mocked: !baseUrl.endsWith(".plaid.com") };
  },
  onesignal() {
    const appId = v("NEXT_PUBLIC_ONESIGNAL_APP_ID"), key = v("ONESIGNAL_REST_API_KEY");
    return appId && key ? { appId, key, baseUrl: (local() && v("ONESIGNAL_BASE_URL")) || "https://api.onesignal.com", identityKey: v("ONESIGNAL_IDENTITY_PRIVATE_KEY") } : null;
  },
  anthropic: () => (v("ANTHROPIC_API_KEY") ? { model: v("ADVISOR_MODEL") ?? "claude-opus-5-6" } : null),
};

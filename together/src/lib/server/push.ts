import "server-only";
import { importPKCS8, SignJWT } from "jose";
import { env } from "./env";
import { adminClient } from "./supabase";

type Claimed = { id: string; user_id: string; title: string; body: string; link: string | null; attempts: number; has_device: boolean };
const MAX_ATTEMPTS = 5;
/** Sends whatever is due. The delivery id is the provider's idempotency key, so a retry after a lost response cannot notify twice. */
export async function flushDeliveries(householdId?: string) {
  const db = adminClient(), os = env.onesignal(), tally = { sent: 0, skipped: 0, retry: 0, failed: 0 };
  const { data, error } = await db.rpc("svc_claim_deliveries", { p_limit: 50, p_household: householdId ?? null });
  if (error) throw error;
  await Promise.all((data as Claimed[]).map(async (d) => {
    const set = (v: object) => db.from("notification_deliveries").update({ updated_at: new Date().toISOString(), ...v }).eq("id", d.id);
    if (!os) { tally.skipped++; return set({ status: "skipped", error: "push_not_configured" }); }
    if (!d.has_device) { tally.skipped++; return set({ status: "skipped", error: "no_registered_device" }); }
    let err = "network", retryAfter = 0;
    try {
      const r = await fetch(`${os.baseUrl}/notifications`, {
        method: "POST", signal: AbortSignal.timeout(10_000), headers: { "Content-Type": "application/json", Authorization: `Key ${os.key}` },
        body: JSON.stringify({ app_id: os.appId, target_channel: "push", include_aliases: { external_id: [d.user_id] }, headings: { en: d.title }, contents: { en: d.body }, idempotency_key: d.id, ...(env.appUrl() ? { web_url: `${env.appUrl()}/app${d.link === "/" ? "" : d.link ?? ""}` } : {}) }),
      });
      const j = (await r.json().catch(() => ({}))) as { id?: string; errors?: unknown };
      if (r.ok && j.id) { tally.sent++; return set({ status: "sent", provider_message_id: j.id, error: null }); }
      if (r.ok) { tally.skipped++; return set({ status: "skipped", error: "no_subscribed_device" }); } // accepted, but nobody to deliver to
      err = `http_${r.status}`; retryAfter = Number(r.headers.get("retry-after")) || 0;
      if (r.status < 500 && r.status !== 429) { tally.failed++; return set({ status: "failed", error: err }); }
    } catch { /* retry below */ }
    if (d.attempts >= MAX_ATTEMPTS) { tally.failed++; return set({ status: "failed", error: err }); }
    tally.retry++;
    return set({ status: "pending", error: err, next_attempt_at: new Date(Date.now() + Math.max(retryAfter, 60 * 2 ** d.attempts) * 1000).toISOString() });
  }));
  return tally;
}
/** Proves to OneSignal that this browser really is this user. Used only when Identity Verification is switched on. */
export async function identityToken(userId: string) {
  const os = env.onesignal();
  if (!os?.identityKey) return null;
  const key = await importPKCS8(os.identityKey.replace(/\\n/g, "\n"), "ES256");
  return new SignJWT({ identity: { external_id: userId } }).setProtectedHeader({ alg: "ES256", typ: "JWT" }).setIssuer(os.appId).setIssuedAt().setExpirationTime("1h").sign(key);
}

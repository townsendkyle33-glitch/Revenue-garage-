import { after, type NextRequest } from "next/server";
import { evaluateNotifications } from "@/lib/server/jobs";
import { flushDeliveries } from "@/lib/server/push";
import { env } from "@/lib/server/env";
import { verifyWebhook } from "@/lib/server/plaid";
import { clientIp, errorResponse, fail, ok, rateLimit } from "@/lib/server/route";
import { adminClient } from "@/lib/server/supabase";
import { markError, syncConnection } from "@/lib/server/sync";

export const maxDuration = 60;
export async function POST(req: NextRequest) {
  try {
    if (!env.plaid()) throw fail(404, "not_found", "Not found.");
    await rateLimit(`webhook:${clientIp(req)}`, 120, 60);
    const body = await req.text();
    if (body.length > 100_000 || !(await verifyWebhook(body, req.headers.get("plaid-verification")))) throw fail(401, "bad_signature", "Signature check failed.");
    const w = JSON.parse(body) as { webhook_type: string; webhook_code: string; item_id?: string; error?: { error_code?: string } | null };
    const { data } = await adminClient().from("bank_connection_secrets").select("connection_id, bank_connections(household_id)").eq("item_id", w.item_id ?? "").maybeSingle();
    if (data) after(async () => { // answer Plaid first; it retries anything slower than 10 seconds
      const hid = (data.bank_connections as unknown as { household_id: string }).household_id;
      if (w.webhook_type === "TRANSACTIONS" && w.webhook_code === "SYNC_UPDATES_AVAILABLE") await syncConnection(data.connection_id, "webhook");
      else if (w.webhook_type === "ITEM" && w.webhook_code === "ERROR") await markError(data.connection_id, w.error?.error_code ?? "ITEM_ERROR");
      else if (w.webhook_type === "ITEM" && ["PENDING_EXPIRATION", "PENDING_DISCONNECT", "USER_PERMISSION_REVOKED"].includes(w.webhook_code)) await markError(data.connection_id, w.webhook_code);
      else if (w.webhook_type === "ITEM" && w.webhook_code === "LOGIN_REPAIRED") await syncConnection(data.connection_id, "webhook");
      else return;
      await evaluateNotifications(hid); await flushDeliveries(hid);
    });
    return ok({ received: true });
  } catch (e) { return errorResponse(e, "plaid webhook"); }
}

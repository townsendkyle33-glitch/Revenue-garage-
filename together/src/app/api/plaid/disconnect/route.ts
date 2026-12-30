import { z } from "zod";
import { ownConnection, revoke } from "@/lib/server/connections";
import { plaidErrorCode } from "@/lib/server/plaid";
import { fail, ok, requireMember, route } from "@/lib/server/route";
import { adminClient } from "@/lib/server/supabase";

/** Revokes the bank's permission, then either keeps the history as manual accounts or deletes it for good. */
export const POST = route(z.object({ connectionId: z.uuid(), deleteData: z.boolean() }), async ({ connectionId, deleteData }) => {
  const me = await requireMember(), db = adminClient();
  await ownConnection(me, connectionId);
  try { await revoke(connectionId); } catch (e) {
    if (!["ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN"].includes(plaidErrorCode(e) ?? "")) throw fail(502, "revoke_failed", "The bank connection couldn't be revoked, so nothing was changed. Try again shortly.");
  }
  const steps = deleteData
    ? [db.from("accounts").delete().eq("connection_id", connectionId), db.from("bank_connections").delete().eq("id", connectionId)]
    : [db.from("bank_connection_secrets").delete().eq("connection_id", connectionId), db.from("accounts").update({ source: "manual" }).eq("connection_id", connectionId), db.from("bank_connections").update({ status: "disconnected", error_code: null }).eq("id", connectionId)];
  for (const s of steps) { const { error } = await s; if (error) throw error; }
  return ok();
});

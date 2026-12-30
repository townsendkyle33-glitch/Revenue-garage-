import "server-only";
import { decrypt } from "./crypto";
import { plaid } from "./plaid";
import { fail, type Me } from "./route";
import { adminClient } from "./supabase";

/** Only the person who connected a bank may refresh its login or remove it. Their partner can still ask for a sync. */
export async function ownConnection(me: Me, id: string, opts: { partnerOk?: boolean } = {}) {
  const { data } = await adminClient().from("bank_connections").select("*").eq("id", id).eq("household_id", me.householdId).maybeSingle();
  if (!data) throw fail(404, "not_found", "That connection no longer exists.");
  if (!opts.partnerOk && data.user_id !== me.userId) throw fail(403, "not_yours", "Only the person who connected this bank can do that.");
  return data as { id: string; user_id: string; household_id: string; status: string; environment: string };
}
export async function accessToken(id: string) {
  const { data } = await adminClient().from("bank_connection_secrets").select("access_token_encrypted").eq("connection_id", id).maybeSingle();
  return data ? decrypt(data.access_token_encrypted, id) : null;
}
/** Revokes access at the bank. The caller deletes our copy of the token only after this succeeds. */
export async function revoke(id: string) {
  const token = await accessToken(id);
  if (token) await plaid().api.item.remove({ access_token: token });
}

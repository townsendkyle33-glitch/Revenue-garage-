import { z } from "zod";
import { randomToken, sha256 } from "@/lib/server/crypto";
import { fail, ok, rateLimit, requireMember, route } from "@/lib/server/route";
import { adminClient } from "@/lib/server/supabase";

/** Returns the link once; only its hash is stored. */
export const POST = route(z.object({ email: z.email("Enter a valid email.").transform((e) => e.toLowerCase()) }), async ({ email }) => {
  const me = await requireMember(), db = adminClient();
  await rateLimit(`invite:${me.userId}`, 10, 3600);
  const [{ data: h }, { count }] = await Promise.all([db.from("households").select("max_members").eq("id", me.householdId).single(), db.from("household_members").select("user_id", { count: "exact", head: true }).eq("household_id", me.householdId)]);
  if ((count ?? 0) >= h!.max_members) throw fail(409, "household_full", "Your household is already complete.");
  const now = new Date().toISOString();
  await db.from("household_invitations").update({ revoked_at: now }).eq("household_id", me.householdId).is("accepted_at", null).is("revoked_at", null);
  const token = randomToken();
  const r = await db.from("household_invitations").insert({ household_id: me.householdId, email, token_hash: sha256(token), invited_by: me.userId, expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString() });
  if (r.error) throw r.error;
  return ok({ path: `/invite#${token}` }); // after the #, so the secret never reaches a server log
});
export const DELETE = route(z.object({ id: z.uuid() }), async ({ id }) => {
  const me = await requireMember();
  await adminClient().from("household_invitations").update({ revoked_at: new Date().toISOString() }).eq("id", id).eq("household_id", me.householdId).is("accepted_at", null);
  return ok();
});

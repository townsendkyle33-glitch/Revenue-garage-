import { z } from "zod";
import { sha256 } from "@/lib/server/crypto";
import { clientIp, fail, ok, password, rateLimit, route, timezone } from "@/lib/server/route";
import { adminClient } from "@/lib/server/supabase";

export const POST = route(z.object({ token: z.string().min(20).max(100), password, displayName: z.string().trim().min(1, "Enter your name.").max(40), timezone }), async (b, req) => {
  await rateLimit(`invite-accept:${clientIp(req)}`, 10, 900);
  const db = adminClient(), hash = sha256(b.token), bad = () => fail(404, "invitation_invalid", "This invitation has expired or was already used. Ask for a new one.");
  const { data: inv } = await db.from("household_invitations").select("email, expires_at, accepted_at, revoked_at").eq("token_hash", hash).maybeSingle();
  if (!inv || inv.accepted_at || inv.revoked_at || inv.expires_at < new Date().toISOString()) throw bad();
  const u = await db.auth.admin.createUser({ email: inv.email, password: b.password, email_confirm: true });
  if (u.error) throw fail(400, "cannot_create", u.error.message);
  // Re-checks everything under a row lock, so one link can only ever create one member.
  const r = await db.rpc("svc_accept_invitation", { p_token_hash: hash, p_user: u.data.user.id, p_email: inv.email, p_display: b.displayName, p_tz: b.timezone });
  if (r.error) { await db.auth.admin.deleteUser(u.data.user.id); throw /INVITATION_INVALID|HOUSEHOLD_FULL/.test(r.error.message) ? bad() : r.error; }
  return ok({ email: inv.email });
});

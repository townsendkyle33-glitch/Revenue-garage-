import { z } from "zod";
import { sha256 } from "@/lib/server/crypto";
import { clientIp, fail, ok, rateLimit, route } from "@/lib/server/route";
import { adminClient } from "@/lib/server/supabase";

export const POST = route(z.object({ token: z.string().min(20).max(100) }), async ({ token }, req) => {
  await rateLimit(`invite-lookup:${clientIp(req)}`, 20, 900);
  const { data } = await adminClient().from("household_invitations").select("email, expires_at, accepted_at, revoked_at, households(name), profiles(display_name)").eq("token_hash", sha256(token)).maybeSingle();
  if (!data || data.accepted_at || data.revoked_at || data.expires_at < new Date().toISOString()) throw fail(404, "invitation_invalid", "This invitation has expired or was already used. Ask for a new one.");
  return ok({ email: data.email, household: (data.households as unknown as { name: string }).name, from: (data.profiles as unknown as { display_name: string } | null)?.display_name ?? "Your partner" });
});

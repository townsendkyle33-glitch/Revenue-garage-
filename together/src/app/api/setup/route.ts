import { z } from "zod";
import { safeEqual } from "@/lib/server/crypto";
import { env } from "@/lib/server/env";
import { clientIp, fail, ok, password, rateLimit, route, timezone } from "@/lib/server/route";
import { adminClient } from "@/lib/server/supabase";

/** Creates the one household and its first member. Needs the setup token, and stops working once a household exists. */
export const POST = route(z.object({ token: z.string().max(200), email: z.email("Enter a valid email."), password, displayName: z.string().trim().min(1, "Enter your name.").max(40), householdName: z.string().trim().min(1, "Name your household.").max(80), timezone }), async (b, req) => {
  await rateLimit(`setup:${clientIp(req)}`, 5, 900);
  const expected = env.setupToken();
  if (!expected || expected.length < 20) throw fail(503, "setup_disabled", "Set SETUP_TOKEN (20+ characters) on the server first.");
  if (!safeEqual(b.token, expected)) throw fail(403, "bad_token", "That setup code isn't right.");
  const db = adminClient();
  const { count } = await db.from("households").select("id", { count: "exact", head: true });
  if (count) throw fail(409, "already_set_up", "This app already has a household. Ask your partner for an invitation.");
  const u = await db.auth.admin.createUser({ email: b.email, password: b.password, email_confirm: true });
  if (u.error) throw fail(400, "cannot_create", u.error.message);
  const r = await db.rpc("svc_create_household", { p_user: u.data.user.id, p_name: b.householdName, p_display: b.displayName, p_tz: b.timezone });
  if (r.error) { await db.auth.admin.deleteUser(u.data.user.id); throw r.error.message.includes("HOUSEHOLD_EXISTS") ? fail(409, "already_set_up", "This app already has a household.") : r.error; }
  return ok();
});

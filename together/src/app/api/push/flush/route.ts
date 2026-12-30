import { z } from "zod";
import { evaluateNotifications } from "@/lib/server/jobs";
import { flushDeliveries } from "@/lib/server/push";
import { ok, rateLimit, requireMember, route } from "@/lib/server/route";
import { adminClient } from "@/lib/server/supabase";

/** Called after someone saves a change, so their partner hears about it now rather than at the next scheduler tick. */
export const POST = route(z.object({ test: z.boolean().optional() }), async ({ test }) => {
  const me = await requireMember();
  await rateLimit(`flush:${me.userId}`, 60, 300);
  if (test) await adminClient().rpc("svc_notify", { p_user: me.userId, p_category: "test", p_title: "Notifications are working", p_body: "You'll hear about bills, goals and budgets here.", p_private: "You'll hear about bills, goals and budgets here.", p_link: "/notifications", p_key: `test:${Date.now()}` });
  else await evaluateNotifications(me.householdId);
  return ok(await flushDeliveries(me.householdId));
});

import { z } from "zod";
import { accessToken, ownConnection } from "@/lib/server/connections";
import { evaluateNotifications } from "@/lib/server/jobs";
import { plaid } from "@/lib/server/plaid";
import { ok, rateLimit, requireMember, route } from "@/lib/server/route";
import { syncConnection } from "@/lib/server/sync";

export const maxDuration = 60;
export const POST = route(z.object({ connectionId: z.uuid() }), async ({ connectionId }) => {
  const me = await requireMember();
  await ownConnection(me, connectionId, { partnerOk: true });
  await rateLimit(`sync:${connectionId}`, 6, 900);
  // Asking the bank for brand-new data is a paid Plaid add-on, so it is off unless switched on.
  if (process.env.PLAID_ENABLE_REFRESH === "true") { const t = await accessToken(connectionId); if (t) await plaid().api.transactions.refresh({ access_token: t }).catch(() => {}); }
  const sync = await syncConnection(connectionId, "manual");
  if (sync.status === "synced") await evaluateNotifications(me.householdId);
  return ok({ sync });
});

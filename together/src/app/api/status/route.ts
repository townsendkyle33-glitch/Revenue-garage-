import { z } from "zod";
import { env } from "@/lib/server/env";
import { ok, requireMember, route } from "@/lib/server/route";
/** Which optional services are switched on, so the app can label the rest honestly. */
export const POST = route(z.object({}), async () => {
  await requireMember();
  const p = env.plaid(), o = env.onesignal();
  return ok({ plaid: p ? { environment: p.environment, mocked: p.mocked } : null, push: !!o, ai: !!env.anthropic(), cron: !!env.cronSecret() });
});

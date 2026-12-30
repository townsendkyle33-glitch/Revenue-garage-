import { z } from "zod";
import { brand } from "@/config";
import { accessToken, ownConnection } from "@/lib/server/connections";
import { env } from "@/lib/server/env";
import { LINK_COUNTRIES, LINK_PRODUCTS, plaid } from "@/lib/server/plaid";
import { fail, ok, rateLimit, requireMember, route } from "@/lib/server/route";

export const POST = route(z.object({ connectionId: z.uuid().optional() }), async ({ connectionId }) => {
  const me = await requireMember();
  await rateLimit(`link:${me.userId}`, 20, 3600);
  const p = plaid(), base = { client_name: brand.name.slice(0, 30), language: "en" as const, country_codes: LINK_COUNTRIES, user: { client_user_id: me.userId }, ...(env.appUrl()?.startsWith("https") ? { webhook: `${env.appUrl()}/api/plaid/webhook` } : {}), ...(p.redirectUri ? { redirect_uri: p.redirectUri } : {}) };
  if (connectionId) { // update mode: repairs an existing login, no new token is issued
    await ownConnection(me, connectionId);
    const access_token = await accessToken(connectionId);
    if (!access_token) throw fail(409, "disconnected", "This bank was disconnected. Connect it again.");
    return ok({ linkToken: (await p.api.link.createToken({ ...base, access_token })).link_token, environment: p.environment });
  }
  return ok({ linkToken: (await p.api.link.createToken({ ...base, products: LINK_PRODUCTS, transactions: { days_requested: 180 } })).link_token, environment: p.environment });
});

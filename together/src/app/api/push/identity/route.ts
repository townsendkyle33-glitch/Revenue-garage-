import { z } from "zod";
import { identityToken } from "@/lib/server/push";
import { ok, requireMember, route } from "@/lib/server/route";
export const POST = route(z.object({}), async () => { const me = await requireMember(); return ok({ externalId: me.userId, token: await identityToken(me.userId) }); });

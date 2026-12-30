import { randomUUID } from "node:crypto";
import { z } from "zod";
import { encrypt } from "@/lib/server/crypto";
import { plaid } from "@/lib/server/plaid";
import { ok, rateLimit, requireMember, route } from "@/lib/server/route";
import { adminClient } from "@/lib/server/supabase";
import { syncConnection } from "@/lib/server/sync";

export const maxDuration = 60;
export const POST = route(z.object({ publicToken: z.string().min(10).max(300), institution: z.object({ id: z.string().max(100), name: z.string().max(120) }).nullish() }), async (b) => {
  const me = await requireMember(), p = plaid(), db = adminClient();
  await rateLimit(`exchange:${me.userId}`, 10, 3600);
  const { access_token, item_id } = await p.api.item.exchangePublicToken({ public_token: b.publicToken });
  const id = randomUUID();
  try {
    let institution_id: string | null = null;
    if (b.institution) institution_id = (await db.from("financial_institutions").upsert({ plaid_institution_id: b.institution.id, name: b.institution.name }, { onConflict: "plaid_institution_id" }).select("id").single()).data?.id ?? null;
    const c = await db.from("bank_connections").insert({ id, household_id: me.householdId, user_id: me.userId, institution_id, institution_name: b.institution?.name ?? "Bank", environment: p.environment, status: "syncing" });
    if (c.error) throw c.error;
    const s = await db.from("bank_connection_secrets").insert({ connection_id: id, item_id, access_token_encrypted: encrypt(access_token, id) });
    if (s.error) throw s.error;
  } catch (e) { // never leave a live bank grant we have no record of
    await db.from("bank_connections").delete().eq("id", id);
    await p.api.item.remove({ access_token }).catch(() => {});
    throw e;
  }
  return ok({ connectionId: id, sync: await syncConnection(id, "initial") });
});

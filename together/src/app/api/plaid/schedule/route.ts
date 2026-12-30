import { z } from "zod";
import { ownConnection } from "@/lib/server/connections";
import { ok, requireMember, route } from "@/lib/server/route";
import { adminClient } from "@/lib/server/supabase";
export const POST = route(z.object({ connectionId: z.uuid(), hours: z.union([z.literal(4), z.literal(6), z.literal(12), z.literal(24)]) }), async ({ connectionId, hours }) => {
  await ownConnection(await requireMember(), connectionId);
  const { error } = await adminClient().from("bank_connections").update({ sync_every_hours: hours }).eq("id", connectionId);
  if (error) throw error;
  return ok();
});

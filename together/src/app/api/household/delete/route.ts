import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { revoke } from "@/lib/server/connections";
import { env } from "@/lib/server/env";
import { fail, ok, rateLimit, requireMember, route } from "@/lib/server/route";
import { adminClient } from "@/lib/server/supabase";

/** Permanently erases the household: bank grants, files, records and both logins. */
export const POST = route(z.object({ password: z.string().max(200), confirm: z.string().max(100) }), async (b) => {
  const me = await requireMember(), db = adminClient();
  await rateLimit(`delete:${me.userId}`, 5, 900);
  const { data: h } = await db.from("households").select("name").eq("id", me.householdId).single();
  if (b.confirm !== h?.name) throw fail(400, "confirm", "Type the household name exactly.");
  const check = await createClient(env.supabaseUrl(), env.publishableKey(), { auth: { persistSession: false } }).auth.signInWithPassword({ email: me.email, password: b.password });
  if (check.error) throw fail(403, "bad_password", "That password isn't right.");
  const { data: conns } = await db.from("bank_connections").select("id").eq("household_id", me.householdId).neq("status", "disconnected");
  for (const c of conns ?? []) try { await revoke(c.id); } catch { throw fail(502, "revoke_failed", "A bank connection couldn't be revoked. Disconnect it first, then try again."); }
  for (const dir of ["avatars", "goals", "receipts"]) for (;;) {
    const { data: files } = await db.storage.from("household-files").list(`${me.householdId}/${dir}`, { limit: 100 });
    if (!files?.length) break;
    const r = await db.storage.from("household-files").remove(files.map((f) => `${me.householdId}/${dir}/${f.name}`));
    if (r.error) throw r.error;
  }
  const { data: members } = await db.from("household_members").select("user_id").eq("household_id", me.householdId);
  const del = await db.from("households").delete().eq("id", me.householdId);
  if (del.error) throw del.error;
  for (const m of members ?? []) await db.auth.admin.deleteUser(m.user_id);
  return ok();
});

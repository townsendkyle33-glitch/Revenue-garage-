import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { env } from "./env";

/** Acts as the signed-in person. Row-level security applies. */
export async function userClient() {
  const jar = await cookies();
  return createServerClient(env.supabaseUrl(), env.publishableKey(), {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (list) => { try { list.forEach(({ name, value, options }) => jar.set(name, value, options)); } catch { /* Server Components cannot write cookies; proxy.ts refreshes them. */ } },
    },
  });
}
let admin: SupabaseClient | undefined;
/** Bypasses row-level security. Only for the setup, invitation, bank and scheduler routes. */
export const adminClient = () => (admin ??= createClient(env.supabaseUrl(), env.secretKey(), { auth: { persistSession: false, autoRefreshToken: false } }));

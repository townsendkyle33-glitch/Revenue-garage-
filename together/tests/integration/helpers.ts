import { execSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
const s = JSON.parse(execSync("npx supabase status --output json 2>/dev/null", { encoding: "utf8" }).match(/\{[\s\S]*\}/)![0]);
Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: s.API_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: s.PUBLISHABLE_KEY, SUPABASE_SECRET_KEY: s.SECRET_KEY, TOKEN_ENCRYPTION_KEY: `k1:${randomBytes(32).toString("base64")}`, PLAID_CLIENT_ID: "mock", PLAID_SECRET: "mock-secret", PLAID_ENV: "sandbox" });
if (!/127\.0\.0\.1|localhost/.test(s.API_URL)) throw new Error("Integration tests only run against a local database");
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
export const admin = createClient(s.API_URL, s.SECRET_KEY, opts);
export const anon = () => createClient(s.API_URL, s.PUBLISHABLE_KEY, opts);
export const sha = (x: string) => createHash("sha256").update(x).digest("hex");
export type Person = { id: string; email: string; password: string; db: SupabaseClient };
export async function person(name: string): Promise<Person> {
  const email = `${name}-${randomUUID().slice(0, 8)}@example.test`, password = "correct-horse-9-battery";
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const db = anon(); const r = await db.auth.signInWithPassword({ email, password }); if (r.error) throw r.error;
  return { id: data.user.id, email, password, db };
}
/** Removes every household from the LOCAL test database, then builds one with two members. */
export async function couple(names = ["Alex", "Sam"]) {
  await admin.from("households").delete().neq("name", "");
  const a = await person("a"), b = await person("b");
  const h = await admin.rpc("svc_create_household", { p_user: a.id, p_name: "Test home", p_display: names[0], p_tz: "America/New_York" });
  if (h.error) throw h.error;
  const token = randomUUID();
  await admin.from("household_invitations").insert({ household_id: h.data, email: b.email, token_hash: sha(token), invited_by: a.id, expires_at: new Date(Date.now() + 1e6).toISOString() });
  const r = await admin.rpc("svc_accept_invitation", { p_token_hash: sha(token), p_user: b.id, p_email: b.email, p_display: names[1], p_tz: "America/New_York" });
  if (r.error) throw r.error;
  return { a, b, household: h.data as string, token };
}
/** A second household. Created directly because the app itself allows only one per deployment. */
export async function stranger() {
  const x = await person("x");
  const h = await admin.from("households").insert({ name: "Other home" }).select().single(); if (h.error) throw h.error;
  await admin.from("profiles").insert({ id: x.id, display_name: "Mallory" });
  const m = await admin.from("household_members").insert({ household_id: h.data.id, user_id: x.id }); if (m.error) throw m.error;
  await admin.from("user_preferences").insert({ user_id: x.id });
  return { x, household: h.data.id as string };
}
export async function ok<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<NonNullable<T>> { const { data, error } = await p; if (error) throw new Error(error.message); return data as NonNullable<T>; }

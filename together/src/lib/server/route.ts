import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { sha256 } from "./crypto";
import { env } from "./env";
import { adminClient, userClient } from "./supabase";

export class HttpError extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }
export const fail = (status: number, code: string, message: string) => new HttpError(status, code, message);
const noStore = { "Cache-Control": "private, no-store" };
export const ok = (data: unknown = { ok: true }, status = 200) => NextResponse.json(data, { status, headers: noStore });

export type Me = { userId: string; householdId: string; email: string };
/** Verifies the session with the auth server, then the household through RLS (which also enforces MFA). */
export async function requireMember(): Promise<Me> {
  const db = await userClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) throw fail(401, "signed_out", "Sign in to continue.");
  const { data } = await db.from("household_members").select("household_id").eq("user_id", user.id).maybeSingle();
  if (!data) throw fail(403, "not_a_member", "This account has no access to a household, or two-step verification is still needed.");
  return { userId: user.id, householdId: data.household_id, email: user.email ?? "" };
}
export const clientIp = (req: NextRequest) => req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
export async function rateLimit(key: string, limit: number, windowSeconds: number) {
  const { data, error } = await adminClient().rpc("svc_rate_limit", { p_key: sha256(key), p_limit: limit, p_window_seconds: windowSeconds });
  if (error) throw error;
  if (!data) throw fail(429, "too_many_requests", "Too many attempts. Wait a few minutes and try again.");
}
/** Cookies authenticate these routes, so a browser request must come from our own pages. */
function sameOrigin(req: NextRequest) {
  const o = req.headers.get("origin"), site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  if (!o) return site === "same-origin";
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  return new URL(o).host === host || (!!env.appUrl() && new URL(env.appUrl()!).origin === o);
}
export function route<T extends z.ZodType>(schema: T, fn: (body: z.infer<T>, req: NextRequest) => Promise<Response>) {
  return async (req: NextRequest) => {
    try {
      if (!sameOrigin(req)) throw fail(403, "bad_origin", "This request did not come from the app.");
      const text = await req.text();
      if (text.length > 200_000) throw fail(413, "too_large", "That request is too large.");
      let json: unknown = {};
      if (text) try { json = JSON.parse(text); } catch { throw fail(400, "bad_json", "That request could not be read."); }
      const p = schema.safeParse(json);
      if (!p.success) throw fail(400, "invalid", p.error.issues[0]?.message ?? "Check the form and try again.");
      return await fn(p.data, req);
    } catch (e) { return errorResponse(e, req.nextUrl.pathname); }
  };
}
export function errorResponse(e: unknown, where: string) {
  if (e instanceof HttpError) return ok({ error: { code: e.code, message: e.message } }, e.status);
  // Log the kind of failure, never request bodies, tokens or amounts.
  console.error(`[${where}]`, e instanceof Error ? `${e.name}: ${e.message}` : (e as { code?: string })?.code ?? "unknown error");
  return ok({ error: { code: "server_error", message: "Something went wrong on our side. Try again in a moment." } }, 500);
}
export const password = z.string().min(12, "Use at least 12 characters.").max(72, "Use 72 characters or fewer.").regex(/[A-Za-z]/, "Include a letter.").regex(/\d/, "Include a number.");
export const timezone = z.string().max(64).refine((t) => { try { new Intl.DateTimeFormat("en", { timeZone: t }); return true; } catch { return false; } }, "Unknown time zone.");

import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/server/env";
import { userClient } from "@/lib/server/supabase";
/** For email links. Codes typed into the app don't come through here. */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code"), to = (p: string) => NextResponse.redirect(new URL(p, env.appUrl()));
  if (!code) return to("/login?link=failed");
  const { error } = await (await userClient()).auth.exchangeCodeForSession(code);
  return to(error ? "/login?link=failed" : req.nextUrl.searchParams.get("reset") ? "/login?reset=1" : "/app");
}

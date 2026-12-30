import type { NextRequest } from "next/server";
import { safeEqual } from "@/lib/server/crypto";
import { env } from "@/lib/server/env";
import { tick } from "@/lib/server/jobs";
import { errorResponse, fail, ok } from "@/lib/server/route";

export const maxDuration = 300;
async function run(req: NextRequest) {
  try {
    const secret = env.cronSecret(), given = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
    if (!secret || secret.length < 20 || !safeEqual(given, secret)) throw fail(401, "unauthorized", "Unauthorized.");
    return ok(await tick());
  } catch (e) { return errorResponse(e, "cron"); }
}
export const POST = run; // Supabase Cron
export const GET = run; // Vercel Cron sends GET

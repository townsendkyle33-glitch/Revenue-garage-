import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

function csp(nonce: string) {
  const dev = process.env.NODE_ENV === "development";
  const sb = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const push = process.env.NEXT_PUBLIC_ONESIGNAL_APP_ID ? { s: " https://cdn.onesignal.com https://api.onesignal.com", c: " https://cdn.onesignal.com https://api.onesignal.com https://onesignal.com" } : { s: "", c: "" };
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://cdn.plaid.com${push.s}${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'unsafe-inline'${push.s}`, // charts and themes set inline styles
    `img-src 'self' blob: data: ${sb}${push.c}`, "font-src 'self'",
    `connect-src 'self' ${sb} ${sb.replace(/^http/, "ws")} https://production.plaid.com https://sandbox.plaid.com${push.c}${dev ? " ws:" : ""}`,
    "frame-src https://cdn.plaid.com", "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
    ...(sb.startsWith("https") ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}
export async function proxy(req: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64"), policy = csp(nonce);
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce); headers.set("Content-Security-Policy", policy);
  let res = NextResponse.next({ request: { headers } });
  const path = req.nextUrl.pathname, isPrivate = path === "/app" || path.startsWith("/app/");
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && !path.startsWith("/demo")) {
    const db = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll(list, extra) {
          list.forEach(({ name, value }) => req.cookies.set(name, value));
          headers.set("cookie", req.cookies.toString());
          res = NextResponse.next({ request: { headers } });
          list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
          Object.entries(extra ?? {}).forEach(([k, v]) => res.headers.set(k, v));
        },
      },
    });
    const { data } = await db.auth.getClaims();
    // A convenience redirect only. Every query is authorized again by the database.
    if (isPrivate && !data?.claims) { const u = req.nextUrl.clone(); u.pathname = "/login"; u.search = ""; const r = NextResponse.redirect(u); res.cookies.getAll().forEach((c) => r.cookies.set(c)); return r; }
  }
  res.headers.set("Content-Security-Policy", policy);
  if (isPrivate) res.headers.set("Cache-Control", "private, no-store");
  return res;
}
export const config = { matcher: ["/((?!api/|_next/static|_next/image|icons/|push/|sw.js|offline.html|manifest.webmanifest|favicon.ico|robots.txt).*)"] };

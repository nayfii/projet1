import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy, createNonce } from "@/lib/csp";

// "/api/version": the running version, read by the launch and check workflows (no data).
// "/api/health": up or not, for uptime checks (no data).
// "/api/cron/" and "/api/workflows/hooks/": called by our clock and by outside services with no session;
// each checks its own secret (CRON_SECRET; the workflow's webhook secret) before doing anything.
const PUBLIC_PREFIXES = ["/login", "/forgot-password", "/auth/", "/invite/", "/api/version", "/api/health", "/api/cron/", "/api/workflows/hooks/"];

/** Pages for one record, and the table whose RLS says whether the person may open it. */
const GUARDED_TABLES = { chat: "conversations", clients: "clients", memory: "memory_spaces" } as const;

/**
 * The frame of an HTML artifact sends its own policy (`artifactFramePolicy`, src/lib/csp.ts: sandboxed, no network,
 * framed by our pages only): the page's policy must not replace it. This route only.
 */
const OWN_POLICY_ROUTE =/^\/api\/messages\/[0-9a-f-]{36}\/artifacts\/\d{1,2}\/frame$/i;

/**
 * Runs before every page: refreshes the Supabase session cookie and sends signed-out
 * visitors to the sign-in page. Authorisation itself is checked again in every page,
 * server action and route handler (see src/lib/auth/guards.ts) and by RLS.
 * It also gives every response its Content Security Policy with a fresh nonce (src/lib/csp.ts):
 * the request carries it to the rendering (Next.js and the root layout put it on their scripts).
 */
export async function proxy(request: NextRequest) {
  const nonce = createNonce();
  const policy = contentSecurityPolicy(nonce, { dev: process.env.NODE_ENV !== "production" });
  request.headers.set("x-nonce", nonce);
  request.headers.set("content-security-policy", policy);
  const ownPolicy = OWN_POLICY_ROUTE.test(request.nextUrl.pathname);
  const secured = <T extends NextResponse>(res: T): T => {
    if (!ownPolicy) res.headers.set("Content-Security-Policy", policy);
    return res;
  };

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
          Object.entries(headers).forEach(([key, value]) => response.headers.set(key, value));
        },
      },
    },
  );

  // Verifies the session's token (locally with the project's signing keys, without a round trip to the
  // Auth server when it can) and refreshes it when it is about to expire.
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims?.sub ? { id: data.claims.sub } : null;

  const { pathname, search } = request.nextUrl;
  const isPublic = PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p));

  // A conversation, a client or a memory the person may not open: a real 404, decided before the page
  // starts streaming (pages show a loading shape at once, after which the status can no longer change).
  // Same RLS check as the page itself; link prefetches only fetch the loading shape and are skipped.
  const guarded = /^\/(chat|clients|memory)\/([0-9a-f-]{36})$/i.exec(pathname);
  if (user && guarded && !request.headers.get("next-router-prefetch")) {
    const { data: visible } = await supabase
      .from(GUARDED_TABLES[guarded[1].toLowerCase() as keyof typeof GUARDED_TABLES])
      .select("id")
      .eq("id", guarded[2])
      .maybeSingle();
    if (!visible) return secured(NextResponse.rewrite(new URL("/_not-found", request.url), { status: 404, request }));
  }

  if (!user && !isPublic) {
    if (pathname.startsWith("/api/")) {
      return secured(NextResponse.json({ error: "not_authenticated" }, { status: 401 }));
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    return secured(NextResponse.redirect(url));
  }

  return secured(response);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt)$).*)"],
};

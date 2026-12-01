import "server-only";
import { logEvent } from "@/lib/log";
import { createClient, type UserClient } from "@/lib/supabase/server";
import { RATE_LIMITS, type RateBucket, type RateLimited } from "../rate-limits";
import { logBlockedRequest } from "./record";

export type RateDecision = { ok: true } | { ok: false; retryAfter: number };

/**
 * Counts one request of the signed-in person in `bucket` (one short trip to the database, with their
 * own session) and says whether it may go on. The first refusal of a window goes to the company's
 * activity log ("blocked request", no content). If the counter cannot be read, the request goes on:
 * credits and quotas still apply, and an outage of the counter must not stop everyone's work.
 */
export async function takeRateLimit(bucket: RateBucket, who: { companyId: string; userId: string }, supabase?: UserClient): Promise<RateDecision> {
  const limit = RATE_LIMITS[bucket];
  const client = supabase ?? (await createClient());
  const { data, error } = await client.rpc("take_rate_limit", { p_bucket: bucket, p_max: limit.max, p_window_seconds: limit.windowSeconds });
  const row = data?.[0];
  if (error || !row) {
    // A name the database does not know (RATE_LIMITS changed without its migration): an error, not an outage. Still let
    // through like any failure of the counter; the unit test that compares both lists should have stopped this first.
    if (error?.message === "unknown_rate_bucket") logEvent("error", "rate_limit.unknown_bucket", { bucket });
    else logEvent("warn", "rate_limit.unavailable", { bucket, code: error?.code ?? null });
    return { ok: true };
  }
  if (row.allowed) return { ok: true };
  if (row.first_refusal) {
    logEvent("info", "rate_limit.refused", { bucket, user: who.userId });
    await logBlockedRequest(who.companyId, who.userId, "rate_limited").catch(() => undefined);
  }
  return { ok: false, retryAfter: row.retry_after };
}

/** The HTTP answer to a refused request: 429, the seconds to wait (body and `Retry-After`). */
export function rateLimitedResponse(retryAfter: number, extra: Record<string, unknown> = {}): Response {
  const body: RateLimited & Record<string, unknown> = { ...extra, error: "rate_limited", retryAfter };
  return Response.json(body, { status: 429, headers: { "Retry-After": String(retryAfter), "Cache-Control": "no-store" } });
}

/** The same refusal for a server action: the code, and the seconds to wait in `fields.retryAfter`. */
export function rateLimitedResult(retryAfter: number): { ok: false; error: "rate_limited"; fields: { retryAfter: string } } {
  return { ok: false, error: "rate_limited", fields: { retryAfter: String(retryAfter) } };
}

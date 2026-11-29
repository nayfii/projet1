import { z } from "zod";
import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { detectSensitive } from "@/modules/hide/detect";
import { loadDetectionLists } from "@/modules/hide/server/masker";
import { rateLimitedResponse, takeRateLimit } from "@/modules/usage/server/rate-limit";

const schema = z.object({ text: z.string().max(20_000) });

/**
 * Manual mode: where the message being typed looks sensitive, so the input can underline it in red.
 * Runs on our server (company lists included); returns positions and categories only, logs nothing.
 * Rate-limited per person (the answer tells whether a word is on the company's lists: risk 23 in
 * docs/SECURITY.md), counted while the lists load.
 */
export async function POST(request: Request) {
  const ctx = await memberOrNull();
  if (!ctx) return Response.json({ error: "forbidden" }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "validation" }, { status: 400 });
  const supabase = await createClient();
  const [lists, limit] = await Promise.all([loadDetectionLists(supabase, ctx), takeRateLimit("hide_detect", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase)]);
  if (!limit.ok) return rateLimitedResponse(limit.retryAfter);
  return Response.json({ spans: detectSensitive(parsed.data.text, lists) }, { headers: { "Cache-Control": "no-store" } });
}

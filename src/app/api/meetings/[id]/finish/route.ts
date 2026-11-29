import { after } from "next/server";
import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { partError } from "@/modules/meetings/server/http";
import { runMeetingJobs } from "@/modules/meetings/server/jobs";
import { rateLimitedResponse, takeRateLimit } from "@/modules/usage/server/rate-limit";

export const maxDuration = 300;

const json = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * "Terminer": the browser calls this once every part it recorded has been acknowledged (it keeps the
 * parts and sends them again after a network cut first). The rest of the transcription and the report
 * run after the answer; ending twice is harmless.
 */
export async function POST(_request: Request, ctx: RouteContext<"/api/meetings/[id]/finish">) {
  const member = await memberOrNull();
  if (!member) return json({ ok: false, error: "forbidden" }, 403);
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ ok: false, error: "not_found" }, 404);
  const supabase = await createClient();
  const limit = await takeRateLimit("meeting", { companyId: member.active.companyId, userId: member.user.id }, supabase);
  if (!limit.ok) return rateLimitedResponse(limit.retryAfter, { ok: false });
  const { data: status, error } = await supabase.rpc("finish_meeting", { p_meeting: id });
  if (error) {
    const failure = partError(error.message);
    return json({ ok: false, error: failure.code }, failure.status);
  }
  after(() => runMeetingJobs({ meetingId: id }));
  return json({ ok: true, status });
}

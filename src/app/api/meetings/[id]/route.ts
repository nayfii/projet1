import { after } from "next/server";
import { memberOrNull } from "@/lib/auth/guards";
import { getMeetingStatus } from "@/modules/meetings/server/queries";
import { runMeetingJobs } from "@/modules/meetings/server/jobs";

export const maxDuration = 300;

/**
 * Where a meeting's background work is, for the page that follows it (every few seconds while it runs).
 * When nobody is working on it (a server that stopped, a clock that has not come yet), the page's visit
 * starts the next pass after answering — the same fallback as a memory's documents (Mission 07).
 * Read with the person's session: no content, and nothing for a meeting they may not read.
 */
export async function GET(_request: Request, ctx: RouteContext<"/api/meetings/[id]">) {
  const member = await memberOrNull();
  if (!member) return Response.json({ error: "forbidden" }, { status: 403 });
  const { id } = await ctx.params;
  const status = /^[0-9a-f-]{36}$/i.test(id) ? await getMeetingStatus(member, id) : null;
  if (!status) return Response.json({ error: "not_found" }, { status: 404 });
  if (status.idle && (status.status === "transcribing" || status.status === "summarizing")) after(() => runMeetingJobs({ meetingId: id }));
  return Response.json(
    { status: status.status, errorCode: status.errorCode, durationMs: status.durationMs, mine: status.mine, parts: status.parts },
    { headers: { "Cache-Control": "no-store" } },
  );
}

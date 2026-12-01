import { after } from "next/server";
import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { refuseUploadSize } from "@/lib/upload-size";
import { sniffAudioType } from "@/modules/dictation/files";
import { MEETING_LIMITS } from "@/modules/meetings/rules";
import { partError, partExtension } from "@/modules/meetings/server/http";
import { runMeetingJobs } from "@/modules/meetings/server/jobs";
import { rateLimitedResponse, takeRateLimit } from "@/modules/usage/server/rate-limit";

export const maxDuration = 300;

const json = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * One recorded part of a meeting (about a minute of audio), sent by the browser as soon as it is cut,
 * and again after a network cut until this answers: a part already here is acknowledged as it is, so
 * nothing is lost and nothing is counted twice. The file goes into the meeting's folder of the private
 * bucket with the person's own session (storage rules: its creator, while recording); the database then
 * registers it after checking the stored object. Its transcription starts after the answer.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/meetings/[id]/parts">) {
  const member = await memberOrNull();
  if (!member) return json({ ok: false, error: "forbidden" }, 403);
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ ok: false, error: "not_found" }, 404);
  const tooLarge = refuseUploadSize(request, MEETING_LIMITS.partMaxBytes, "too_large", { ok: false });
  if (tooLarge) return tooLarge;

  const supabase = await createClient();
  const [form, limit] = await Promise.all([
    request.formData().catch(() => null),
    takeRateLimit("meeting", { companyId: member.active.companyId, userId: member.user.id }, supabase),
  ]);
  if (!limit.ok) return rateLimitedResponse(limit.retryAfter, { ok: false });
  const file = form?.get("audio");
  const seq = Number(form?.get("seq"));
  const durationMs = Math.round(Number(form?.get("durationMs")));
  if (!(file instanceof File) || !Number.isInteger(seq) || seq < 0 || seq > 9999 || !Number.isFinite(durationMs) || durationMs < 0 || durationMs > MEETING_LIMITS.partMaxMs) {
    return json({ ok: false, error: "validation" }, 400);
  }
  if (file.size === 0 || file.size > MEETING_LIMITS.partMaxBytes) return json({ ok: false, error: "too_large" }, 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffAudioType(bytes);
  if (!mime) return json({ ok: false, error: "invalid_audio" }, 415);

  const path = `${id}/parts/${String(seq).padStart(5, "0")}.${partExtension(mime)}`;
  // Already stored (a part sent again after its answer was lost): the database decides below.
  await supabase.storage.from("meeting-media").upload(path, bytes, { contentType: mime, upsert: false });
  const { data: added, error } = await supabase.rpc("meeting_add_part", {
    p_meeting: id,
    p_seq: seq,
    p_duration_ms: durationMs,
    p_size: bytes.length,
    p_mime: mime,
    p_path: path,
  });
  if (error) {
    const failure = partError(error.message);
    return json({ ok: false, error: failure.code }, failure.status);
  }
  // Transcribed while the meeting goes on: the transcript is nearly ready when it ends.
  after(() => runMeetingJobs({ meetingId: id }));
  return json({ ok: true, seq, duplicate: added === false });
}

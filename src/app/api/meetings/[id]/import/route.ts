import { after } from "next/server";
import { z } from "zod";
import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { refuseUploadSize } from "@/lib/upload-size";
import { sniffAudioType } from "@/modules/dictation/files";
import { extensionOf, MEETING_LIMITS, sniffVideoType, TRANSCRIPT_EXTENSIONS, type TranscriptExtension } from "@/modules/meetings/rules";
import { partError, readTranscriptFile } from "@/modules/meetings/server/http";
import { runMeetingJobs } from "@/modules/meetings/server/jobs";
import { rateLimitedResponse, takeRateLimit } from "@/modules/usage/server/rate-limit";

export const maxDuration = 300;

const json = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const mediaSchema = z.object({
  path: z.string().max(300),
  size: z.number().int().min(1).max(MEETING_LIMITS.mediaMaxBytes),
  durationMs: z.number().int().min(0).max(36_000_000).nullable(),
});

/**
 * An imported meeting, once its meeting row exists (`createMeetingAction`):
 * - an existing transcript (text, Markdown, WebVTT, SubRip, Word) sent here, read on our server, cut into
 *   passages and saved with the person's session; the report follows;
 * - an audio or video file the browser has just put in the meeting's folder of the private bucket (its
 *   own session): checked here (its first bytes, its stored size), then transcribed (short audio) or left
 *   to the render worker, which extracts the audio with FFmpeg and cuts it (video, long audio).
 */
export async function POST(request: Request, ctx: RouteContext<"/api/meetings/[id]/import">) {
  const member = await memberOrNull();
  if (!member) return json({ ok: false, error: "forbidden" }, 403);
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ ok: false, error: "not_found" }, 404);
  const supabase = await createClient();
  const limit = await takeRateLimit("meeting", { companyId: member.active.companyId, userId: member.user.id }, supabase);
  if (!limit.ok) return rateLimitedResponse(limit.retryAfter, { ok: false });

  if ((request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const tooLarge = refuseUploadSize(request, MEETING_LIMITS.transcriptMaxBytes, "too_large", { ok: false });
    if (tooLarge) return tooLarge;
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) return json({ ok: false, error: "validation" }, 400);
    const ext = extensionOf(file.name);
    if (!(TRANSCRIPT_EXTENSIONS as readonly string[]).includes(ext)) return json({ ok: false, error: "invalid_file" }, 415);
    if (file.size === 0 || file.size > MEETING_LIMITS.transcriptMaxBytes) return json({ ok: false, error: "too_large" }, 413);
    const passages = await readTranscriptFile(new Uint8Array(await file.arrayBuffer()), ext as TranscriptExtension).catch(() => []);
    if (!passages.length) return json({ ok: false, error: "meeting_empty" }, 422);
    const last = passages.findLast((p) => p.end !== null)?.end ?? 0;
    const { error } = await supabase.rpc("meeting_import_transcript", {
      p_meeting: id,
      // A passage's speaker when the file names one (WebVTT voices).
      p_segments: passages.slice(0, 30_000).map((p) => ({ text: p.text, start: p.start, end: p.end, ...(p.speaker ? { speaker: p.speaker } : {}) })),
      p_duration_ms: Math.min(last, MEETING_LIMITS.meetingMaxMs),
    });
    if (error) {
      const failure = partError(error.message);
      return json({ ok: false, error: failure.code }, failure.status);
    }
    after(() => runMeetingJobs({ meetingId: id }));
    return json({ ok: true, status: "summarizing", passages: passages.length });
  }

  const parsed = mediaSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !parsed.data.path.startsWith(`${id}/source/`)) return json({ ok: false, error: "validation" }, 400);
  const { path, size, durationMs } = parsed.data;
  const bucket = supabase.storage.from("meeting-media");
  const { data: meeting } = await supabase.from("meetings").select("source, status").eq("id", id).maybeSingle();
  if (!meeting || meeting.status !== "uploading" || (meeting.source !== "audio" && meeting.source !== "video")) return json({ ok: false, error: "not_found" }, 404);
  // The file's first bytes, read with the person's session (their own folder): never its name or claimed type.
  const { data: signed } = await bucket.createSignedUrl(path, 60);
  const head = signed?.signedUrl
    ? new Uint8Array(await (await fetch(signed.signedUrl, { headers: { Range: "bytes=0-31" } })).arrayBuffer().catch(() => new ArrayBuffer(0)))
    : new Uint8Array();
  const audio = sniffAudioType(head);
  const video = sniffVideoType(head);
  if (!audio && !video) {
    await bucket.remove([path]);
    return json({ ok: false, error: "invalid_file" }, 415);
  }
  // Short audio is transcribed as it is; video, or audio too long for one transcription, waits for FFmpeg.
  const direct =
    meeting.source === "audio" && audio !== null && size <= MEETING_LIMITS.directAudioMaxBytes && durationMs !== null && durationMs <= MEETING_LIMITS.directAudioMaxMs;
  const { data: status, error } = await supabase.rpc("meeting_import_media", {
    p_meeting: id,
    p_path: path,
    p_size: size,
    p_mime: audio ?? video ?? "",
    p_duration_ms: durationMs ?? 0,
    p_direct: direct,
  });
  if (error) {
    const failure = partError(error.message);
    return json({ ok: false, error: failure.code }, failure.status);
  }
  if (status === "transcribing") after(() => runMeetingJobs({ meetingId: id }));
  return json({ ok: true, status });
}

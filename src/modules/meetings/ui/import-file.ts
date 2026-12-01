"use client";

import { extensionOf, importKind, MEETING_LIMITS } from "../rules";
import { createMeetingAction, deleteMeetingAction } from "../server/actions";

/**
 * Imports a meeting from a file (docs/MEETINGS.md "Import"): the meeting is created, then
 * - a transcript (text, subtitles, Word) is sent to our server, which reads it;
 * - an audio or video file goes straight to the meeting's folder of the private bucket with the
 *   person's own session (storage rules: its creator), then our server checks it and starts the work.
 * Returns the meeting's id, or the reason it could not be imported.
 */
export type ImportFailure = "unsupported" | "too_large" | "upload_failed" | "invalid_file" | "meeting_empty" | "rate_limited" | "failed";

/** The length of an audio or video file, read by the browser (indicative: our server and FFmpeg read the file itself). */
function mediaDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const element = document.createElement(file.type.startsWith("video/") ? "video" : "audio");
    let settled = false;
    const done = (ms: number | null) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      resolve(ms);
    };
    element.preload = "metadata";
    element.onloadedmetadata = () => done(Number.isFinite(element.duration) && element.duration > 0 ? Math.round(element.duration * 1000) : null);
    element.onerror = () => done(null);
    setTimeout(() => done(null), 8000);
    element.src = url;
  });
}

/** The type the private bucket accepts for this file (its extension decides when the browser gives none). */
function storedType(file: File, kind: "audio" | "video"): string {
  const ext = extensionOf(file.name);
  const known: Record<string, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", mp4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", mp4: "video/mp4", mov: "video/quicktime" };
  if (ext === "webm") return kind === "video" ? "video/webm" : "audio/webm";
  return known[ext] ?? (file.type || (kind === "video" ? "video/mp4" : "audio/mpeg"));
}

export async function importMeetingFile(file: File): Promise<{ ok: true; id: string } | { ok: false; error: ImportFailure }> {
  const kind = importKind(file.name, file.type);
  if (!kind) return { ok: false, error: "unsupported" };
  const limit = kind === "transcript" ? MEETING_LIMITS.transcriptMaxBytes : MEETING_LIMITS.mediaMaxBytes;
  if (file.size === 0 || file.size > limit) return { ok: false, error: "too_large" };
  const durationMs = kind === "transcript" ? null : await mediaDuration(file);
  const created = await createMeetingAction({ source: kind, media: { name: file.name.slice(0, 255), size: file.size, type: file.type.slice(0, 100), durationMs } });
  if (!created.ok || !created.data) return { ok: false, error: !created.ok && created.error === "rate_limited" ? "rate_limited" : "failed" };
  const id = created.data.id;
  // A file that did not go through leaves no empty meeting behind.
  const fail = async (error: ImportFailure) => {
    await deleteMeetingAction({ meetingId: id }).catch(() => undefined);
    return { ok: false as const, error };
  };

  let response: Response | null;
  if (kind === "transcript") {
    const form = new FormData();
    form.append("file", file, file.name);
    response = await fetch(`/api/meetings/${id}/import`, { method: "POST", body: form }).catch(() => null);
  } else {
    const path = `${id}/source/${crypto.randomUUID()}.${extensionOf(file.name) || (kind === "video" ? "mp4" : "mp3")}`;
    // Loaded when a file is imported, not with the page.
    const { createBrowserSupabase } = await import("@/lib/supabase/client");
    // A file is stored with its own type (the `contentType` option applies to raw bytes only): sent with ours, not the
    // browser's guess, which can be empty or another name for the format and would be refused by the bucket's list.
    const typed = file.slice(0, file.size, storedType(file, kind));
    const { error } = await createBrowserSupabase().storage.from("meeting-media").upload(path, typed, { upsert: false });
    if (error) return fail("upload_failed");
    response = await fetch(`/api/meetings/${id}/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, size: file.size, durationMs }),
    }).catch(() => null);
  }
  if (!response) return fail("upload_failed");
  if (response.ok) return { ok: true, id };
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  const code = body?.error;
  return fail(code === "invalid_file" || code === "meeting_empty" || code === "too_large" || code === "rate_limited" ? code : "failed");
}

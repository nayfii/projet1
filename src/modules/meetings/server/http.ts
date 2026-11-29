import "server-only";
import type { DictationType } from "@/modules/dictation/files";
import { decodeText, extractDocument } from "@/modules/documents/server/extract";
import { transcriptPassages, type Passage, type TranscriptExtension } from "../rules";

/**
 * Small pieces shared by the meetings routes. What the browser is told: a stable code and an HTTP
 * status that says whether sending again can help (5xx, 429) or not (4xx).
 */

/** The meetings' error codes the browser knows (messages/*.json → meetings.errors). */
export type MeetingRouteError =
  | "forbidden"
  | "not_found"
  | "validation"
  | "too_large"
  | "invalid_audio"
  | "invalid_file"
  | "meeting_not_recording"
  | "meeting_too_long"
  | "meeting_empty"
  | "upload_failed"
  | "rate_limited"
  | "server_error";

/** A database refusal → what the browser does about it. `upload_failed` is worth sending again. */
export function partError(message: string): { code: MeetingRouteError; status: number } {
  switch (message) {
    case "not_found":
    case "forbidden":
      return { code: "not_found", status: 404 };
    case "meeting_not_recording":
      return { code: "meeting_not_recording", status: 409 };
    case "meeting_too_long":
      return { code: "meeting_too_long", status: 413 };
    case "meeting_empty":
      return { code: "meeting_empty", status: 409 };
    case "validation":
      return { code: "validation", status: 400 };
    case "upload_failed":
      return { code: "upload_failed", status: 502 };
    default:
      return { code: "server_error", status: 500 };
  }
}

/** The file extension a part is stored with. */
export function partExtension(mime: DictationType): string {
  return { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/wav": "wav", "audio/mpeg": "mp3" }[mime];
}

/** An imported transcript's text → its passages (Word through the documents' reader; text and subtitles decoded). */
export async function readTranscriptFile(bytes: Uint8Array, ext: TranscriptExtension): Promise<Passage[]> {
  const text = ext === "docx" ? (await extractDocument(bytes, "docx", 1_000_000)).text : decodeText(bytes);
  return transcriptPassages(text, ext);
}

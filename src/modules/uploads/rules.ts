/**
 * Direct uploads (docs/SECURITY.md "Direct uploads", docs/DEPLOY.md "Taille des envois"). A file people add — a chat
 * attachment, a memory document, a Studio image — goes from the browser straight to its private bucket, never through
 * our functions (Vercel refuses a request body above about 4.5 MB):
 *  1. `upload-url`: our server checks the person's right with their own session, the file's name (its extension) and
 *     announced size against the app's limits, chooses the path, opens a ticket and returns a signed upload URL for that
 *     one object (made with the person's session: the bucket's storage policy is checked again before signing);
 *  2. the browser sends the file typed with the type our server chose (the bucket's list of types and its size limit
 *     apply there);
 *  3. `confirm`: our server claims the ticket (once, the person's own, recent enough), checks the right again, the
 *     stored object (size and type as announced, within the limit), its first bytes, reads its text and writes the row
 *     exactly as before; any refusal removes the object.
 * Tickets never confirmed are swept by our clock (`sweepUploads`). Shared by the browser and our server: no runtime
 * dependency here.
 */

export const UPLOAD_BUCKETS = ["chat-attachments", "memory-documents", "scale-files"] as const;
export type UploadBucket = (typeof UPLOAD_BUCKETS)[number];

/** What `upload-url` answers: send the file to `path` in `bucket` with `token`, typed `contentType`, then confirm `uploadId`. */
export type UploadTicket = { uploadId: string; bucket: UploadBucket; path: string; token: string; contentType: string };

export const UPLOAD_LIMITS = {
  /** Tickets (signed upload URLs) one person may open in an hour: far more than anyone adds by hand. */
  perHour: 200,
  /**
   * A ticket must be confirmed within this many minutes of being opened; later, its confirmation is refused and the sweep
   * removes what was sent. The storage's signed upload URL lives 2 hours.
   */
  confirmMinutes: 150,
  /** Tickets older than this are swept: their object removed unless something registered it, then the ticket deleted. */
  sweepHours: 24,
  /** Tickets one pass of the sweep handles at most (the clock comes back every few minutes). */
  sweepBatch: 200,
} as const;

/** The first bytes our server reads back from a stored object to check what it really is (text formats: the first KB). */
export const UPLOAD_HEAD_BYTES = 1024;

/** A file's name as stored on a row: no control characters, at most 255 characters, `fallback` when nothing is left. */
export function storedFilename(name: string, fallback: string): string {
  return name.replace(/[\u0000-\u001f]/g, "").slice(0, 255) || fallback;
}

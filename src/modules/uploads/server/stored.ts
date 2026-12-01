import "server-only";
import type { UserClient } from "@/lib/supabase/server";
import { UPLOAD_HEAD_BYTES } from "../rules";
import type { ClaimedUpload } from "./tickets";

/**
 * What a confirmation reads of a directly uploaded object (`../rules.ts`), with the person's own session: the storage's
 * record of it (size and type as stored, never the browser's claims), its first bytes by a `Range` request, and, for a
 * document whose text our server reads, the whole file. Nothing here writes or removes.
 */

export type Inspected = { ok: true; head: Uint8Array } | { ok: false; error: "missing" | "size" | "too_large" | "type" };

/**
 * The object at the ticket's path: present, stored with exactly the announced size (never above `maxBytes`) and the type
 * our server chose, and its first bytes (to be checked by the caller against the extension).
 */
export async function inspectUpload(client: UserClient, upload: ClaimedUpload, maxBytes: number): Promise<Inspected> {
  const bucket = client.storage.from(upload.bucket);
  const { data: info, error } = await bucket.info(upload.path);
  if (error || !info) return { ok: false, error: "missing" };
  const size = Number(info.size);
  if (!Number.isFinite(size)) return { ok: false, error: "missing" };
  if (size > maxBytes) return { ok: false, error: "too_large" };
  if (size !== upload.size) return { ok: false, error: "size" };
  // The type the storage keeps and serves the object with (its parameters, if any, aside).
  if ((info.contentType ?? "").split(";")[0].trim().toLowerCase() !== upload.contentType) return { ok: false, error: "type" };
  const head = await readObjectHead(client, upload.bucket, upload.path, UPLOAD_HEAD_BYTES);
  return head ? { ok: true, head } : { ok: false, error: "missing" };
}

/**
 * The first `length` bytes of a stored object, read with the caller's session through a one-minute signed link and a
 * `Range` request (never the whole file); null when it cannot be read. What a file really is is decided from these,
 * never from its name or the type a browser claimed. Shared with the meeting import and the video clips' checks.
 */
export async function readObjectHead(client: UserClient, bucket: string, path: string, length: number): Promise<Uint8Array | null> {
  const { data: signed } = await client.storage.from(bucket).createSignedUrl(path, 60);
  if (!signed?.signedUrl) return null;
  const response = await fetch(signed.signedUrl, { headers: { Range: `bytes=0-${length - 1}` } }).catch(() => null);
  if (!response?.ok) return null;
  const head = new Uint8Array(await response.arrayBuffer().catch(() => new ArrayBuffer(0)));
  // A server that ignored the range sends the whole file: only its beginning is kept.
  return head.subarray(0, Math.min(head.length, length));
}

/** The whole object (a document whose text our server reads), or null; its length must be the announced size. */
export async function downloadUpload(client: UserClient, upload: ClaimedUpload): Promise<Uint8Array | null> {
  const { data, error } = await client.storage.from(upload.bucket).download(upload.path);
  if (error || !data) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  return bytes.length === upload.size ? bytes : null;
}

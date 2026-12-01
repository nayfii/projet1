"use client";

import type { UploadTicket } from "../rules";

/**
 * The browser's part of a direct upload (`../rules.ts`, docs/SECURITY.md "Direct uploads"): the file goes straight to
 * the private bucket with the ticket our server gave, never through our functions (no request size limit of the
 * hosting applies to it), then our server confirms it. Today's states only: no progress bar (the storage client sends
 * the file in one request).
 */

export type DirectUploadResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

/**
 * Sends the file to the ticket's path. Typed with the type our server chose for its extension (`file.slice(…, type)`:
 * the storage keeps a `File`'s own type, which the browser may leave empty or name otherwise; the bucket's list of
 * types would refuse it).
 */
export async function sendToStorage(file: File, ticket: UploadTicket): Promise<boolean> {
  // Loaded when a file is sent, not with the pages that can send one.
  const { createBrowserSupabase } = await import("@/lib/supabase/client");
  const typed = file.slice(0, file.size, ticket.contentType);
  const { error } = await createBrowserSupabase()
    .storage.from(ticket.bucket)
    .uploadToSignedUrl(ticket.path, ticket.token, typed)
    .catch(() => ({ error: true }));
  return !error;
}

async function postJson<T>(url: string, body: unknown): Promise<DirectUploadResult<T>> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const data = (await response?.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response?.ok || !data || typeof data.error === "string") {
    return { ok: false, status: response?.status ?? 0, error: (data && typeof data.error === "string" && data.error) || "upload_failed" };
  }
  return { ok: true, data };
}

/**
 * The three steps through one of our routes, `base` being the former upload route (`/api/conversations/<id>/attachments`,
 * `/api/memory/<space>/documents`): `<base>/upload-url`, the storage, `<base>/confirm`. Answers what the former route
 * answered: its body on success, its error code otherwise ("upload_failed" when the storage refused the file or the
 * connection dropped).
 */
export async function uploadThrough<T>(base: string, file: File): Promise<DirectUploadResult<T>> {
  // The storage client loads while our server checks the file (the same module promise is awaited when sending).
  void import("@/lib/supabase/client").catch(() => undefined);
  const started = await postJson<UploadTicket>(`${base}/upload-url`, { name: file.name, size: file.size });
  if (!started.ok) return started;
  if (!(await sendToStorage(file, started.data))) return { ok: false, status: 0, error: "upload_failed" };
  return postJson<T>(`${base}/confirm`, { uploadId: started.data.uploadId });
}

import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { logEvent } from "@/lib/log";
import type { UserClient } from "@/lib/supabase/server";
import { UPLOAD_LIMITS, type UploadBucket, type UploadTicket } from "../rules";

/**
 * AUDITED service-role module (docs/ARCHITECTURE.md §5): the upload tickets of direct uploads (`../rules.ts`). Tickets
 * are a table people cannot reach at all; this module opens one for a right our caller has already checked with the
 * person's own session, claims it once for that same person, and removes an object only at a ticket's own path (a path
 * our server chose). The signed upload URL itself is made with the person's session, never with our key, so the
 * bucket's storage policy is checked again before signing. Reads no file and no content; logs carry counts and codes.
 */

const db = () => createAdminClient();

export type OpenUpload = {
  bucket: UploadBucket;
  /** The conversation, memory space or Studio document the object is for (already checked by the caller). */
  targetId: string;
  userId: string;
  /** Chosen by our server: `<target>/<uuid>.<ext>` (Studio: `doc/<document>/<uuid>.<ext>`). */
  path: string;
  filename: string;
  size: number;
  /** The type the object must be stored with (from the app's own list for its extension). */
  contentType: string;
};

export type OpenResult = { ok: true; ticket: UploadTicket } | { ok: false; error: "rate_limited"; retryAfter: number } | { ok: false; error: "forbidden" | "upload_failed" };

/**
 * Opens a ticket and returns the signed upload URL's token for its path. `client` is the person's own session: the
 * storage refuses to sign (403) when its policy refuses them that folder.
 */
export async function openUpload(client: UserClient, input: OpenUpload): Promise<OpenResult> {
  const admin = db();
  const since = new Date(Date.now() - 3_600_000).toISOString();
  const { data: recent, error: countError } = await admin
    .from("upload_tickets")
    .select("created_at")
    .eq("user_id", input.userId)
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(UPLOAD_LIMITS.perHour);
  if (countError) {
    logEvent("error", "upload.ticket_failed", { step: "count", code: countError.code });
    return { ok: false, error: "upload_failed" };
  }
  if ((recent ?? []).length >= UPLOAD_LIMITS.perHour) {
    // Free again once the oldest ticket of the hour leaves it.
    const oldest = Date.parse(recent![0].created_at);
    return { ok: false, error: "rate_limited", retryAfter: Math.max(1, Math.ceil((oldest + 3_600_000 - Date.now()) / 1000)) };
  }

  const { data: row, error } = await admin
    .from("upload_tickets")
    .insert({
      bucket: input.bucket,
      path: input.path,
      target_id: input.targetId,
      user_id: input.userId,
      filename: input.filename,
      size_bytes: input.size,
      content_type: input.contentType,
    })
    .select("id")
    .single();
  if (error || !row) {
    logEvent("error", "upload.ticket_failed", { step: "insert", code: error?.code ?? null });
    return { ok: false, error: "upload_failed" };
  }

  const { data: signed, error: signError } = await client.storage.from(input.bucket).createSignedUploadUrl(input.path);
  if (signError || !signed?.token) {
    await admin.from("upload_tickets").delete().eq("id", row.id);
    const status = (signError as { statusCode?: string | number } | null)?.statusCode;
    const refused = String(status) === "403" || /row-level security/i.test(signError?.message ?? "");
    if (!refused) logEvent("error", "upload.sign_failed", { bucket: input.bucket });
    return { ok: false, error: refused ? "forbidden" : "upload_failed" };
  }
  return { ok: true, ticket: { uploadId: row.id, bucket: input.bucket, path: input.path, token: signed.token, contentType: input.contentType } };
}

export type ClaimedUpload = {
  id: string;
  bucket: UploadBucket;
  path: string;
  targetId: string;
  filename: string;
  size: number;
  contentType: string;
  /** The path's extension (lower case), chosen by our server when the ticket was opened. */
  ext: string;
};

/**
 * Claims a ticket for its confirmation: only the person who opened it, for the same bucket and target, once, and while
 * it is recent enough. Null otherwise (another person's ticket, a second confirmation, an expired one): nothing is
 * removed then — the object, if any, is not this request's to remove; the sweep takes care of it.
 */
export async function claimUpload(input: { id: string; userId: string; bucket: UploadBucket; targetId: string }): Promise<ClaimedUpload | null> {
  if (!/^[0-9a-f-]{36}$/i.test(input.id)) return null;
  const freshSince = new Date(Date.now() - UPLOAD_LIMITS.confirmMinutes * 60_000).toISOString();
  const { data, error } = await db()
    .from("upload_tickets")
    .update({ claimed_at: new Date().toISOString() })
    .eq("id", input.id)
    .eq("user_id", input.userId)
    .eq("bucket", input.bucket)
    .eq("target_id", input.targetId)
    .is("claimed_at", null)
    .gt("created_at", freshSince)
    .select("id, bucket, path, target_id, filename, size_bytes, content_type")
    .maybeSingle();
  if (error) logEvent("error", "upload.claim_failed", { code: error.code });
  if (!data) return null;
  return {
    id: data.id,
    bucket: data.bucket as UploadBucket,
    path: data.path,
    targetId: data.target_id,
    filename: data.filename,
    size: Number(data.size_bytes),
    contentType: data.content_type,
    ext: data.path.slice(data.path.lastIndexOf(".") + 1).toLowerCase(),
  };
}

/** The object was accepted and registered: the sweep keeps it. */
export async function confirmUpload(upload: ClaimedUpload): Promise<void> {
  const { error } = await db().from("upload_tickets").update({ confirmed_at: new Date().toISOString() }).eq("id", upload.id);
  if (error) logEvent("warn", "upload.confirm_mark_failed", { code: error.code });
}

/**
 * A refusal: the object at the ticket's own path is removed with our key (a participant who is not the conversation's
 * owner may not remove objects there with their session). The ticket stays claimed until the sweep, which removes again
 * whatever was sent to that path meanwhile with the same signed URL.
 */
export async function discardUpload(upload: ClaimedUpload, reason: string): Promise<void> {
  const { error } = await db().storage.from(upload.bucket).remove([upload.path]);
  logEvent(error ? "warn" : "info", "upload.refused", { bucket: upload.bucket, reason, removed: !error });
}

/**
 * Our clock's sweep (`runMaintenance`): tickets older than a day, a batch at a time. Each one's object is removed unless
 * something registered it — an attachment or a document row at that path, or, for Studio, a confirmed ticket whose
 * document still exists — then the ticket is deleted. Returns how many objects were removed.
 */
export async function sweepUploads(options: { limit?: number; olderThanHours?: number } = {}): Promise<number> {
  const admin = db();
  const before = new Date(Date.now() - (options.olderThanHours ?? UPLOAD_LIMITS.sweepHours) * 3_600_000).toISOString();
  const { data: tickets, error } = await admin
    .from("upload_tickets")
    .select("id, bucket, path, target_id, confirmed_at")
    .lt("created_at", before)
    .order("created_at", { ascending: true })
    .limit(options.limit ?? UPLOAD_LIMITS.sweepBatch);
  if (error) {
    // A database without the table yet (a preview before the migration): nothing to sweep.
    if (error.code !== "42P01" && error.code !== "PGRST205") logEvent("error", "lifecycle.uploads_sweep_failed", { code: error.code });
    return 0;
  }
  if (!tickets?.length) return 0;

  const paths = (bucket: UploadBucket) => tickets.filter((t) => t.bucket === bucket).map((t) => t.path);
  const studio = tickets.filter((t) => t.bucket === "scale-files" && t.confirmed_at);
  // Looked up a few dozen at a time (the list travels in the request's address).
  const lookUp = async (values: string[], read: (part: string[]) => PromiseLike<{ data: Record<string, string>[] | null; error: { code: string } | null }>, key: string) => {
    const found: string[] = [];
    for (let i = 0; i < values.length; i += 50) {
      const { data, error: readError } = await read(values.slice(i, i + 50));
      if (readError) return null;
      found.push(...(data ?? []).map((row) => row[key]));
    }
    return found;
  };
  const [attachments, documents, studioDocs] = await Promise.all([
    lookUp(paths("chat-attachments"), (part) => admin.from("conversation_attachments").select("storage_path").eq("bucket", "chat-attachments").in("storage_path", part), "storage_path"),
    lookUp(paths("memory-documents"), (part) => admin.from("documents").select("storage_path").in("storage_path", part), "storage_path"),
    lookUp([...new Set(studio.map((t) => t.target_id))], (part) => admin.from("scale_documents").select("id").in("id", part), "id"),
  ]);
  if (!attachments || !documents || !studioDocs) {
    // Never remove an object without knowing whether something registered it.
    logEvent("error", "lifecycle.uploads_sweep_failed", { step: "registered" });
    return 0;
  }
  const registered = new Set<string>([...attachments.map((p) => `chat-attachments/${p}`), ...documents.map((p) => `memory-documents/${p}`)]);
  const liveDocs = new Set(studioDocs);
  for (const t of studio) if (liveDocs.has(t.target_id)) registered.add(`scale-files/${t.path}`);

  let removed = 0;
  const done: string[] = [];
  for (const bucket of ["chat-attachments", "memory-documents", "scale-files"] as const) {
    const mine = tickets.filter((t) => t.bucket === bucket);
    const stale = mine.filter((t) => !registered.has(`${bucket}/${t.path}`)).map((t) => t.path);
    if (stale.length) {
      const gone = await admin.storage.from(bucket).remove(stale);
      if (gone.error) {
        logEvent("warn", "lifecycle.uploads_remove_failed", { bucket, count: stale.length });
        continue;
      }
      removed += gone.data?.length ?? 0;
    }
    done.push(...mine.map((t) => t.id));
  }
  for (let i = 0; i < done.length; i += 50) {
    const { error: deleteError } = await admin.from("upload_tickets").delete().in("id", done.slice(i, i + 50));
    if (deleteError) logEvent("warn", "lifecycle.uploads_tickets_kept", { code: deleteError.code });
  }
  if (removed) logEvent("info", "lifecycle.uploads_removed", { count: removed });
  return removed;
}

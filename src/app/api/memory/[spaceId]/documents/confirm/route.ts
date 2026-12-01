import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { DOCUMENT_EXTENSIONS, MAX_DOCUMENT_BYTES, type AttachmentExtension } from "@/modules/documents/file-types";
import { contentMatchesExtension } from "@/modules/documents/server/extract";
import { recordDocument, spaceForUpload } from "@/modules/memory/server/document-upload";
import { readUploadConfirm, uploadJson } from "@/modules/uploads/server/http";
import { downloadUpload, inspectUpload } from "@/modules/uploads/server/stored";
import { claimUpload, confirmUpload, discardUpload } from "@/modules/uploads/server/tickets";

// The document is read and indexed after the response, in this same function (as the former route).
export const maxDuration = 300;

/**
 * Step 3 of adding a document to a memory (docs/SECURITY.md "Direct uploads"), once the browser has sent it straight to
 * the private bucket: the ticket claimed once, by the person who opened it, for this memory; their right and quota
 * checked again; the stored object checked — its size and type as announced and within the limit, its first bytes
 * against its extension; then the same row and the same reading as the former route (`../route.ts`), from storage.
 * Any refusal removes the object.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/memory/[spaceId]/documents/confirm">) {
  const member = await memberOrNull();
  if (!member) return uploadJson({ error: "forbidden" }, 403);
  const { spaceId } = await ctx.params;
  const body = await readUploadConfirm(request);
  if (!body) return uploadJson({ error: "validation" }, 400);
  const upload = await claimUpload({ id: body.uploadId, userId: member.user.id, bucket: "memory-documents", targetId: spaceId });
  if (!upload) return uploadJson({ error: "not_found" }, 404);
  const refuse = async (error: string, status: number) => {
    await discardUpload(upload, error);
    return uploadJson({ error }, status);
  };

  const supabase = await createClient();
  const right = await spaceForUpload(supabase, member, spaceId);
  if (!right.ok) return refuse(right.error, right.status);
  const ext = upload.ext as AttachmentExtension;
  if (!(DOCUMENT_EXTENSIONS as readonly string[]).includes(ext) || !upload.path.startsWith(`${spaceId}/`)) return refuse("validation", 400);

  const stored = await inspectUpload(supabase, upload, MAX_DOCUMENT_BYTES);
  if (!stored.ok) {
    if (stored.error === "too_large") return refuse("document_too_large", 413);
    if (stored.error === "type") return refuse("attachment_type", 415);
    return refuse("upload_failed", 400);
  }
  if (!contentMatchesExtension(stored.head, ext)) return refuse("attachment_type", 415);
  const bytes = await downloadUpload(supabase, upload);
  if (!bytes) return refuse("upload_failed", 400);
  if (!contentMatchesExtension(bytes, ext)) return refuse("attachment_type", 415);

  const reply = await recordDocument(supabase, member, {
    spaceId,
    ext,
    filename: upload.filename,
    sizeBytes: upload.size,
    storagePath: upload.path,
    bytes,
  });
  if (!reply) return refuse("upload_failed", 500);
  await confirmUpload(upload);
  return uploadJson(reply);
}

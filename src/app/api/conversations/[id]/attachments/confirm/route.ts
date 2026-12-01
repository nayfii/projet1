import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES, type AttachmentExtension } from "@/modules/documents/file-types";
import { contentMatchesExtension } from "@/modules/documents/server/extract";
import { attachmentText, conversationForUpload, recordAttachment } from "@/modules/conversations/server/attachment-upload";
import { readUploadConfirm, uploadJson } from "@/modules/uploads/server/http";
import { downloadUpload, inspectUpload } from "@/modules/uploads/server/stored";
import { claimUpload, confirmUpload, discardUpload } from "@/modules/uploads/server/tickets";

/**
 * Step 3 of adding a file to a conversation (docs/SECURITY.md "Direct uploads"), once the browser has sent it straight
 * to the private bucket: the ticket claimed once, by the person who opened it, for this conversation; their right
 * checked again (they may have lost it meanwhile); the stored object checked — its size and type as announced and within
 * the limit, its first bytes against its extension — and a document's text read on our server from storage; then the
 * same row and the same answer as the former route (`../route.ts`). Any refusal removes the object.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/conversations/[id]/attachments/confirm">) {
  const member = await memberOrNull();
  if (!member) return uploadJson({ error: "forbidden" }, 403);
  const { id: conversationId } = await ctx.params;
  const body = await readUploadConfirm(request);
  if (!body) return uploadJson({ error: "validation" }, 400);
  const upload = await claimUpload({ id: body.uploadId, userId: member.user.id, bucket: "chat-attachments", targetId: conversationId });
  if (!upload) return uploadJson({ error: "not_found" }, 404);
  const refuse = async (error: string, status: number) => {
    await discardUpload(upload, error);
    return uploadJson({ error }, status);
  };

  const supabase = await createClient();
  const right = await conversationForUpload(supabase, member, conversationId);
  if (!right.ok) return refuse(right.error, right.status);
  const ext = upload.ext as AttachmentExtension;
  if (!Object.hasOwn(ATTACHMENT_TYPES, ext) || !upload.path.startsWith(`${conversationId}/`)) return refuse("validation", 400);

  const stored = await inspectUpload(supabase, upload, MAX_ATTACHMENT_BYTES);
  if (!stored.ok) {
    if (stored.error === "too_large") return refuse("attachment_too_large", 413);
    if (stored.error === "type") return refuse("attachment_type", 415);
    return refuse("upload_failed", 400);
  }
  if (!contentMatchesExtension(stored.head, ext)) return refuse("attachment_type", 415);

  // A document's text is read here, from storage (no request body to limit); an image is not read.
  let extracted = { text: "", truncated: false };
  if (ATTACHMENT_TYPES[ext].kind === "document") {
    const bytes = await downloadUpload(supabase, upload);
    if (!bytes) return refuse("upload_failed", 400);
    if (!contentMatchesExtension(bytes, ext)) return refuse("attachment_type", 415);
    const read = await attachmentText(bytes, ext);
    if (!read) return refuse("attachment_unreadable", 422);
    extracted = read;
  }

  const reply = await recordAttachment(supabase, member, {
    conversationId,
    ext,
    filename: upload.filename,
    sizeBytes: upload.size,
    storagePath: upload.path,
    extracted,
  });
  if (!reply) return refuse("upload_failed", 500);
  await confirmUpload(upload);
  return uploadJson(reply);
}

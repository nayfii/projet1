import { randomUUID } from "node:crypto";
import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { refuseUploadSize } from "@/lib/upload-size";
import { ATTACHMENT_TYPES, extensionOf, MAX_ATTACHMENT_BYTES } from "@/modules/documents/file-types";
import { contentMatchesExtension } from "@/modules/documents/server/extract";
import { attachmentText, conversationForUpload, recordAttachment } from "@/modules/conversations/server/attachment-upload";
import { storedFilename } from "@/modules/uploads/rules";

/**
 * FORMER DOOR, kept one version for tabs opened before the direct upload (2026-12-01): the app now sends files straight
 * to storage (`./upload-url`, then `./confirm`, docs/SECURITY.md "Direct uploads"); remove this route with the next
 * version. On Vercel it cannot receive a file above about 4.5 MB.
 *
 * Uploads one file to a conversation. Checks type, size and content on our server, extracts the
 * text of documents here (nothing is sent to an AI to read the file), then stores the file in the
 * private bucket with the user's own session (Storage RLS: conversation participants who may post).
 * The declared size is checked before the form is read (a body without one, or too long, is never read).
 */
export async function POST(request: Request, ctx: RouteContext<"/api/conversations/[id]/attachments">) {
  const member = await memberOrNull();
  if (!member) return Response.json({ error: "forbidden" }, { status: 403 });
  const { id: conversationId } = await ctx.params;
  const tooLarge = refuseUploadSize(request, MAX_ATTACHMENT_BYTES, "attachment_too_large");
  if (tooLarge) return tooLarge;

  const supabase = await createClient();
  const right = await conversationForUpload(supabase, member, conversationId);
  if (!right.ok) return Response.json({ error: right.error }, { status: right.status });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return Response.json({ error: "validation" }, { status: 400 });
  const ext = extensionOf(file.name);
  if (!ext) return Response.json({ error: "attachment_type" }, { status: 415 });
  if (file.size === 0 || file.size > MAX_ATTACHMENT_BYTES) return Response.json({ error: "attachment_too_large" }, { status: 413 });

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!contentMatchesExtension(bytes, ext)) return Response.json({ error: "attachment_type" }, { status: 415 });
  const extracted = await attachmentText(bytes, ext);
  if (!extracted) return Response.json({ error: "attachment_unreadable" }, { status: 422 });

  const storagePath = `${conversationId}/${randomUUID()}.${ext}`;
  const upload = await supabase.storage
    .from("chat-attachments")
    .upload(storagePath, bytes, { contentType: ATTACHMENT_TYPES[ext].mime, upsert: false });
  if (upload.error) return Response.json({ error: "upload_failed" }, { status: 500 });

  const reply = await recordAttachment(supabase, member, {
    conversationId,
    ext,
    filename: storedFilename(file.name, `file.${ext}`),
    sizeBytes: file.size,
    storagePath,
    extracted,
  });
  if (!reply) {
    await supabase.storage.from("chat-attachments").remove([storagePath]);
    return Response.json({ error: "upload_failed" }, { status: 500 });
  }
  return Response.json(reply);
}

import { randomUUID } from "node:crypto";
import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { refuseUploadSize } from "@/lib/upload-size";
import { ATTACHMENT_TYPES, DOCUMENT_EXTENSIONS, extensionOf, MAX_DOCUMENT_BYTES } from "@/modules/documents/file-types";
import { contentMatchesExtension } from "@/modules/documents/server/extract";
import { recordDocument, spaceForUpload } from "@/modules/memory/server/document-upload";
import { storedFilename } from "@/modules/uploads/rules";

export const maxDuration = 300;

/**
 * FORMER DOOR, kept one version for tabs opened before the direct upload (2026-12-01): the app now sends documents
 * straight to storage (`./upload-url`, then `./confirm`, docs/SECURITY.md "Direct uploads"); remove this route with the
 * next version. On Vercel it cannot receive a file above about 4.5 MB.
 *
 * Adds a document to a memory. Requires write rights on the memory (checked here and by RLS).
 * The file is stored right away; reading, splitting and indexing run after the response.
 * The declared size is checked before the form is read (a body without one, or too long, is never read).
 */
export async function POST(request: Request, ctx: RouteContext<"/api/memory/[spaceId]/documents">) {
  const member = await memberOrNull();
  if (!member) return Response.json({ error: "forbidden" }, { status: 403 });
  const { spaceId } = await ctx.params;
  const tooLarge = refuseUploadSize(request, MAX_DOCUMENT_BYTES, "document_too_large");
  if (tooLarge) return tooLarge;

  const supabase = await createClient();
  const right = await spaceForUpload(supabase, member, spaceId);
  if (!right.ok) return Response.json({ error: right.error }, { status: right.status });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return Response.json({ error: "validation" }, { status: 400 });
  const ext = extensionOf(file.name);
  if (!ext || !(DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)) return Response.json({ error: "attachment_type" }, { status: 415 });
  if (file.size === 0 || file.size > MAX_DOCUMENT_BYTES) return Response.json({ error: "document_too_large" }, { status: 413 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!contentMatchesExtension(bytes, ext)) return Response.json({ error: "attachment_type" }, { status: 415 });

  const storagePath = `${spaceId}/${randomUUID()}.${ext}`;
  const upload = await supabase.storage.from("memory-documents").upload(storagePath, bytes, { contentType: ATTACHMENT_TYPES[ext].mime, upsert: false });
  if (upload.error) return Response.json({ error: "upload_failed" }, { status: 500 });

  const reply = await recordDocument(supabase, member, {
    spaceId,
    ext,
    filename: storedFilename(file.name, `document.${ext}`),
    sizeBytes: file.size,
    storagePath,
    bytes,
  });
  if (!reply) {
    await supabase.storage.from("memory-documents").remove([storagePath]);
    return Response.json({ error: "upload_failed" }, { status: 500 });
  }
  return Response.json(reply);
}

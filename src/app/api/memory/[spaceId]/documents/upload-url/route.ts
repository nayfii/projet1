import { randomUUID } from "node:crypto";
import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { ATTACHMENT_TYPES, DOCUMENT_EXTENSIONS, extensionOf, MAX_DOCUMENT_BYTES } from "@/modules/documents/file-types";
import { spaceForUpload } from "@/modules/memory/server/document-upload";
import { storedFilename } from "@/modules/uploads/rules";
import { readUploadStart, ticketResponse, uploadJson } from "@/modules/uploads/server/http";
import { openUpload } from "@/modules/uploads/server/tickets";

/**
 * Step 1 of adding a document to a memory (docs/SECURITY.md "Direct uploads"): the person's right to write in this
 * memory and their quota, the document's extension and announced size against the app's limits, then a ticket and a
 * signed upload URL for one object at a path our server chooses (`<memory>/<uuid>.<ext>`), made with the person's own
 * session (the storage policy is checked again). The file itself never comes here.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/memory/[spaceId]/documents/upload-url">) {
  const member = await memberOrNull();
  if (!member) return uploadJson({ error: "forbidden" }, 403);
  const { spaceId } = await ctx.params;
  const start = await readUploadStart(request);
  if (!start) return uploadJson({ error: "validation" }, 400);
  const ext = extensionOf(start.name);
  if (!ext || !(DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)) return uploadJson({ error: "attachment_type" }, 415);
  if (start.size === 0 || start.size > MAX_DOCUMENT_BYTES) return uploadJson({ error: "document_too_large" }, 413);

  const supabase = await createClient();
  const right = await spaceForUpload(supabase, member, spaceId);
  if (!right.ok) return uploadJson({ error: right.error }, right.status);

  return ticketResponse(
    await openUpload(supabase, {
      bucket: "memory-documents",
      targetId: spaceId,
      userId: member.user.id,
      path: `${spaceId}/${randomUUID()}.${ext}`,
      filename: storedFilename(start.name, `document.${ext}`),
      size: start.size,
      contentType: ATTACHMENT_TYPES[ext].mime,
    }),
  );
}

import { randomUUID } from "node:crypto";
import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { ATTACHMENT_TYPES, extensionOf, MAX_ATTACHMENT_BYTES } from "@/modules/documents/file-types";
import { conversationForUpload } from "@/modules/conversations/server/attachment-upload";
import { storedFilename } from "@/modules/uploads/rules";
import { readUploadStart, ticketResponse, uploadJson } from "@/modules/uploads/server/http";
import { openUpload } from "@/modules/uploads/server/tickets";

/**
 * Step 1 of adding a file to a conversation (docs/SECURITY.md "Direct uploads"): the person's right (a participant who
 * may post, in their active company), the file's extension and announced size against the app's limits, then a ticket
 * and a signed upload URL for one object at a path our server chooses (`<conversation>/<uuid>.<ext>`), made with the
 * person's own session (the storage policy is checked again). The file itself never comes here.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/conversations/[id]/attachments/upload-url">) {
  const member = await memberOrNull();
  if (!member) return uploadJson({ error: "forbidden" }, 403);
  const { id: conversationId } = await ctx.params;
  const start = await readUploadStart(request);
  if (!start) return uploadJson({ error: "validation" }, 400);
  const ext = extensionOf(start.name);
  if (!ext) return uploadJson({ error: "attachment_type" }, 415);
  if (start.size === 0 || start.size > MAX_ATTACHMENT_BYTES) return uploadJson({ error: "attachment_too_large" }, 413);

  const supabase = await createClient();
  const right = await conversationForUpload(supabase, member, conversationId);
  if (!right.ok) return uploadJson({ error: right.error }, right.status);

  return ticketResponse(
    await openUpload(supabase, {
      bucket: "chat-attachments",
      targetId: conversationId,
      userId: member.user.id,
      path: `${conversationId}/${randomUUID()}.${ext}`,
      filename: storedFilename(start.name, `file.${ext}`),
      size: start.size,
      contentType: ATTACHMENT_TYPES[ext].mime,
    }),
  );
}

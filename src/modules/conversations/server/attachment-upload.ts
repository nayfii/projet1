import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";
import { ATTACHMENT_TYPES, type AttachmentExtension } from "@/modules/documents/file-types";
import { extractText } from "@/modules/documents/server/extract";
import type { Span } from "@/modules/hide/categories";
import { detectSensitive } from "@/modules/hide/detect";
import { neutralizePlaceholders } from "@/modules/hide/mask";
import { loadDetectionLists } from "@/modules/hide/server/masker";

/**
 * A file added to a conversation (chat composer, an app's run form), shared by the direct upload's two steps
 * (`/api/conversations/[id]/attachments/upload-url` and `…/confirm`, docs/SECURITY.md "Direct uploads") and by the
 * former route that received the file itself (kept one version for open tabs). The right, the text read on our server,
 * the row written with the person's own session (RLS: a participant who may post, in this conversation's folder) and
 * what Hide sees in the text: the same for every door.
 */

export type AttachmentReply = {
  id: string;
  filename: string;
  kind: "image" | "document" | "video";
  sizeBytes: number;
  truncated: boolean;
  hasText: boolean;
  text: string;
  spans: Span[];
};

export type Refusal = { ok: false; status: number; error: string };

/**
 * The conversation, if this person may add a file there: it is theirs to read in their active company (404 otherwise)
 * and they may post in it (403 for a participant who may only read). Their own session: RLS decides what they see.
 */
export async function conversationForUpload(supabase: UserClient, member: MemberContext, conversationId: string): Promise<{ ok: true } | Refusal> {
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return { ok: false, status: 404, error: "not_found" };
  const [{ data: conversation }, { data: me }] = await Promise.all([
    supabase.from("conversations").select("id, company_id").eq("id", conversationId).maybeSingle(),
    supabase.from("conversation_participants").select("role").eq("conversation_id", conversationId).eq("user_id", member.user.id).maybeSingle(),
  ]);
  if (!conversation || conversation.company_id !== member.active.companyId) return { ok: false, status: 404, error: "not_found" };
  if (!me || me.role === "reader") return { ok: false, status: 403, error: "forbidden" };
  return { ok: true };
}

/** A document's text, read on our server (nothing is sent to an AI to read a file); null when it cannot be read. */
export async function attachmentText(bytes: Uint8Array, ext: AttachmentExtension): Promise<{ text: string; truncated: boolean } | null> {
  if (ATTACHMENT_TYPES[ext].kind !== "document") return { text: "", truncated: false };
  try {
    return await extractText(bytes, ext);
  } catch {
    return null;
  }
}

/**
 * The attachment's row, with the person's own session, then the file's text and what looks sensitive in it, so the
 * person can check it before sending (detection runs here, on our server; the decision is taken again when the message
 * is sent). Null when the row could not be written (the caller removes the stored file).
 */
export async function recordAttachment(
  supabase: UserClient,
  member: MemberContext,
  input: { conversationId: string; ext: AttachmentExtension; filename: string; sizeBytes: number; storagePath: string; extracted: { text: string; truncated: boolean } },
): Promise<AttachmentReply | null> {
  const type = ATTACHMENT_TYPES[input.ext];
  const { data, error } = await supabase
    .from("conversation_attachments")
    .insert({
      conversation_id: input.conversationId,
      filename: input.filename,
      mime_type: type.mime,
      size_bytes: input.sizeBytes,
      storage_path: input.storagePath,
      kind: type.kind,
      // Placeholder-shaped text in a file is made inert: only our masker writes placeholders.
      extracted_text: type.kind === "document" ? neutralizePlaceholders(input.extracted.text) : null,
      text_truncated: input.extracted.truncated,
    })
    .select("id, filename, kind, size_bytes, text_truncated, extracted_text")
    .single();
  if (error || !data) return null;
  const text = data.extracted_text ?? "";
  const spans = text ? detectSensitive(text, await loadDetectionLists(supabase, member)) : [];
  return {
    id: data.id,
    filename: data.filename,
    kind: data.kind as AttachmentReply["kind"],
    sizeBytes: data.size_bytes,
    truncated: data.text_truncated,
    hasText: data.kind === "image" || Boolean(data.extracted_text),
    text,
    spans,
  };
}

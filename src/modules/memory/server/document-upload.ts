import "server-only";
import { after } from "next/server";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";
import { ATTACHMENT_TYPES, type AttachmentExtension } from "@/modules/documents/file-types";
import { getMyQuota } from "@/modules/usage/server/quota";
import { processDocument } from "./indexer";
import { myMemorySpaces } from "./retrieval";

/**
 * A document added to a memory, shared by the direct upload's two steps (`/api/memory/[spaceId]/documents/upload-url`
 * and `…/confirm`, docs/SECURITY.md "Direct uploads") and by the former route that received the file itself (kept one
 * version for open tabs): the same right, quota, row and reading for every door.
 */

export type DocumentReply = { id: string; filename: string; status: string; createdAt: string };

/**
 * The memory, if this person may add a document there: one of their memories in their active company (404), with the
 * right to write (403; RLS checks it again on the row and in storage), and the quota not used up (402: indexing costs
 * credits). Their own session.
 */
export async function spaceForUpload(supabase: UserClient, member: MemberContext, spaceId: string): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(spaceId)) return { ok: false, status: 404, error: "not_found" };
  const space = (await myMemorySpaces(supabase, member.active.companyId)).find((s) => s.spaceId === spaceId);
  if (!space) return { ok: false, status: 404, error: "not_found" };
  if (!space.canWrite) return { ok: false, status: 403, error: "forbidden" };
  const quota = await getMyQuota(member.active.companyId);
  if (quota?.state.state === "blocked") {
    return { ok: false, status: 402, error: quota.state.scope === "user" ? "quota_exceeded_user" : "quota_exceeded_company" };
  }
  return { ok: true };
}

/**
 * The document's row (`processing`), with the person's own session; its reading, splitting and indexing run after the
 * response (`processDocument`, from `bytes`). Null when the row could not be written (the caller removes the file).
 */
export async function recordDocument(
  supabase: UserClient,
  member: MemberContext,
  input: { spaceId: string; ext: AttachmentExtension; filename: string; sizeBytes: number; storagePath: string; bytes: Uint8Array },
): Promise<DocumentReply | null> {
  const { data, error } = await supabase
    .from("documents")
    .insert({ space_id: input.spaceId, filename: input.filename, mime_type: ATTACHMENT_TYPES[input.ext].mime, size_bytes: input.sizeBytes, storage_path: input.storagePath })
    .select("id, filename, status, created_at")
    .single();
  if (error || !data) return null;
  after(() => processDocument(supabase, member, { id: data.id, spaceId: input.spaceId }, input.bytes, input.ext));
  return { id: data.id, filename: data.filename, status: data.status, createdAt: data.created_at };
}

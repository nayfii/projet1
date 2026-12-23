import { DOCUMENT_EXTENSIONS, extensionOf, MAX_DOCUMENT_BYTES } from "@/modules/documents/file-types";

const KNOWN_ERRORS = ["attachment_type", "document_too_large", "upload_failed", "quota_exceeded_user", "quota_exceeded_company", "forbidden"] as const;
export type DocumentUploadError = (typeof KNOWN_ERRORS)[number];

/**
 * Sends one document to a memory: straight to storage, then checked, read and indexed by our server (no size limit
 * of the hosting on the way). The sending code is loaded when a document is added, not with the pages that offer it.
 */
export async function uploadMemoryDocument(spaceId: string, file: File): Promise<{ ok: true } | { ok: false; error: DocumentUploadError }> {
  const ext = extensionOf(file.name);
  if (!ext || !(DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)) return { ok: false, error: "attachment_type" };
  if (file.size > MAX_DOCUMENT_BYTES) return { ok: false, error: "document_too_large" };
  const sent = await import("@/modules/uploads/ui/direct-upload")
    .then(({ uploadThrough }) => uploadThrough(`/api/memory/${spaceId}/documents`, file))
    .catch(() => ({ ok: false as const, status: 0, error: "upload_failed" }));
  if (sent.ok) return { ok: true };
  return { ok: false, error: (KNOWN_ERRORS as readonly string[]).includes(sent.error) ? (sent.error as DocumentUploadError) : "upload_failed" };
}

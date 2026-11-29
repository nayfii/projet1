import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { logEvent } from "@/lib/log";
import { DOCUMENT_EXTENSIONS, type AttachmentExtension } from "@/modules/documents/file-types";
import { processDocument } from "@/modules/memory/server/indexer";
import { PENDING_DAYS } from "@/modules/knowledge-import/server/queries";
import { STATE_TTL_MS } from "@/modules/integrations/server/store";
import { sweepMeetings } from "@/modules/meetings/server/job-data";
import { DOCUMENT_LEASE_MINUTES, INTERRUPTED_ANSWER_MINUTES, SWEEP_BATCH } from "../rules";

/**
 * AUDITED service-role module (docs/ARCHITECTURE.md §5): the data lifecycle work that must not depend
 * on somebody opening a page (Mission 07, §A6.2 R3). Called by our clock (`/api/cron/workflows`) and,
 * for a memory's documents, when that memory's page is opened. Reads no content for anyone: it finishes
 * reading a document that was already accepted, and applies retention rules already decided
 * (`../rules.ts`). Logs carry counts only.
 */

export type MaintenanceResult = {
  /** Documents read again after an interrupted reading (ready or failed now). */
  documents: number;
  /** Answers left "streaming" by a server that stopped, now stored as stopped. */
  answers: number;
  /** Import proposals past their review period, deleted. */
  proposals: number;
  /** Connection sign-in states past their lifetime, deleted. */
  oauthStates: number;
  /** Meeting audio files left without their meeting (a removal that failed), removed. */
  meetingFiles: number;
  /** Meeting imports whose file never arrived, marked failed. */
  meetingUploads: number;
};

/**
 * Documents whose reading was interrupted (the function that read them after the upload stopped):
 * claimed again once their lease ran out (`claim_stale_documents`: never twice at once, three times at
 * most, then marked failed), their partial passages removed, then read and indexed like at upload and
 * charged to their uploader. `spaceId`: only that memory's (the page's fallback).
 */
export async function recoverStuckDocuments(options: { spaceId?: string; limit?: number } = {}): Promise<number> {
  const admin = createAdminClient();
  const { data: claimed, error } = await admin.rpc("claim_stale_documents", {
    p_limit: options.limit ?? 3,
    p_stale_minutes: DOCUMENT_LEASE_MINUTES,
    ...(options.spaceId ? { p_space: options.spaceId } : {}),
  });
  if (error) {
    // A database without this function yet (a preview before the migration): nothing to recover.
    if (error.code !== "PGRST202" && error.code !== "42883") logEvent("error", "lifecycle.documents_claim_failed", { code: error.code });
    return 0;
  }
  let done = 0;
  for (const doc of claimed ?? []) {
    const failed = (code: string) => admin.from("documents").update({ status: "failed", error_code: code }).eq("id", doc.id);
    const ext = doc.storage_path.slice(doc.storage_path.lastIndexOf(".") + 1).toLowerCase();
    // An uploader whose account is gone cannot be charged: the document is marked failed (it can be uploaded again).
    if (!doc.uploaded_by || !(DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)) {
      await failed("processing_interrupted");
      done++;
      continue;
    }
    const file = await admin.storage.from("memory-documents").download(doc.storage_path);
    if (file.error || !file.data) {
      await failed("processing_interrupted");
      done++;
      continue;
    }
    // Passages written before the interruption are removed: the reading starts again from the start.
    const cleared = await admin.from("document_chunks").delete().eq("document_id", doc.id);
    if (cleared.error) continue;
    await processDocument(
      admin,
      { user: { id: doc.uploaded_by }, active: { companyId: doc.company_id } },
      { id: doc.id, spaceId: doc.space_id },
      new Uint8Array(await file.data.arrayBuffer()),
      ext as AttachmentExtension,
    );
    done++;
  }
  if (done) logEvent("info", "lifecycle.documents_recovered", { count: done, ...(options.spaceId ? { scope: "space" } : {}) });
  return done;
}

/** Returns 0 when the function is missing (a preview before the migration) or fails; logs the failure. */
async function sweep(name: "lifecycle_purge_import_proposals" | "lifecycle_purge_oauth_states" | "lifecycle_stop_interrupted_answers", args: Record<string, number>): Promise<number> {
  const { data, error } = await createAdminClient().rpc(name, args as never);
  if (error) {
    if (error.code !== "PGRST202" && error.code !== "42883") logEvent("error", "lifecycle.sweep_failed", { sweep: name, code: error.code });
    return 0;
  }
  return Number(data ?? 0);
}

/**
 * One pass of every sweep, each bounded (a batch per call; the clock comes back). A failing sweep never
 * stops the others, nor the workflows' clock that calls this.
 */
export async function runMaintenance(): Promise<MaintenanceResult> {
  const settle = async (work: () => Promise<number>) => {
    try {
      return await work();
    } catch (error) {
      logEvent("error", "lifecycle.sweep_crashed", { message: error instanceof Error ? error.name : "unknown" });
      return 0;
    }
  };
  const [answers, proposals, oauthStates, meetings] = await Promise.all([
    settle(() => sweep("lifecycle_stop_interrupted_answers", { p_minutes: INTERRUPTED_ANSWER_MINUTES, p_limit: SWEEP_BATCH })),
    settle(() => sweep("lifecycle_purge_import_proposals", { p_days: PENDING_DAYS, p_limit: SWEEP_BATCH })),
    settle(() => sweep("lifecycle_purge_oauth_states", { p_minutes: STATE_TTL_MS / 60_000, p_limit: SWEEP_BATCH })),
    sweepMeetings().catch(() => ({ orphanFiles: 0, abandoned: 0 })),
  ]);
  const documents = await settle(() => recoverStuckDocuments({ limit: 3 }));
  return { documents, answers, proposals, oauthStates, meetingFiles: meetings.orphanFiles, meetingUploads: meetings.abandoned };
}

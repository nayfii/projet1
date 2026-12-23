import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { logEvent } from "@/lib/log";
import { DOCUMENT_EXTENSIONS, type AttachmentExtension } from "@/modules/documents/file-types";
import { embedCharged, processDocument } from "@/modules/memory/server/indexer";
import { classifyPair, identical, orderedPair } from "@/modules/memory/maintenance-rules";
import type { ComparableAttributes } from "@/modules/memory/compare";
import { embeddingModelName, embeddingsAvailable } from "@/modules/providers/server/embeddings";
import { embeddingsConfig } from "@/lib/env";
import { PENDING_DAYS } from "@/modules/knowledge-import/server/queries";
import { STATE_TTL_MS } from "@/modules/integrations/server/store";
import { sweepMeetings } from "@/modules/meetings/server/job-data";
import { sweepUploads } from "@/modules/uploads/server/tickets";
import { drainStoragePurge, purgeDeletedCompanies, sweepDataExports } from "./erasure";
import {
  DOCUMENT_LEASE_MINUTES,
  INTERRUPTED_ANSWER_MINUTES,
  MEMORY_FLAG_SIMILARITY,
  MEMORY_REINDEX_BATCH,
  MEMORY_REINDEX_PAUSE_MINUTES,
  MEMORY_REINDEX_ROUNDS,
  MEMORY_SCAN_BATCH,
  SWEEP_BATCH,
} from "../rules";

/**
 * AUDITED service-role module (docs/ARCHITECTURE.md §5): the data lifecycle work that must not depend
 * on somebody opening a page (Mission 07, §A6.2 R3). Called by our clock (`/api/cron/workflows`) and,
 * for a memory's documents, when that memory's page is opened. Reads no content for anyone: it finishes
 * reading a document that was already accepted, and applies retention rules already decided
 * (`../rules.ts`). Logs carry counts only.
 *
 * Consciousness maintenance (Mission 12, docs/CONSCIOUSNESS.md §10) runs on the same clock: facts past
 * their "valid until" date become history; entries changed since the last pass are compared with their
 * closest neighbours in the same memory, on our server, and a duplicate or a contradiction is flagged for a
 * person who may write that memory (ids only), except two entries that say exactly the same thing, put together
 * here (`mergeTwins`: the other one stays as history); entries and passages
 * indexed with another embeddings model than the configured one are indexed again, in bounded batches,
 * charged to the company like any indexing (to the author, the uploader, else the owner), never for a memory
 * that keeps its content away from the embeddings provider. Compared texts never leave our server and
 * are never logged.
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
  /** Files sent straight to storage (attachments, memory documents, Studio images) but never confirmed, removed. */
  uploads: number;
  /** Consciousness: facts past their "valid until" date, now history. */
  factsExpired: number;
  /** Consciousness: flags closed because one of their entries is no longer current. */
  flagsClosed: number;
  /** Consciousness: entries compared with their neighbours, and the duplicates or contradictions flagged. */
  entriesCompared: number;
  flagsRaised: number;
  /** Consciousness: identical entries put together (the other one stays as history). */
  twinsMerged: number;
  /** Consciousness: entries and passages indexed again with the configured embeddings model. */
  reindexed: number;
  /** Exports interrupted (failed) or past their 24 hours (expired). */
  exports: number;
  /** Companies deleted for good after their grace period, and the accounts that went with them. */
  companiesDeleted: number;
  accountsDeleted: number;
  /** Stored files removed after their rows were deleted (accounts, companies, exports). */
  filesRemoved: number;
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
async function sweep(
  name: "lifecycle_purge_import_proposals" | "lifecycle_purge_oauth_states" | "lifecycle_stop_interrupted_answers" | "memory_expire_due" | "memory_close_flags",
  args: Record<string, number>,
): Promise<number> {
  const { data, error } = await createAdminClient().rpc(name, args as never);
  if (error) {
    if (error.code !== "PGRST202" && error.code !== "42883") logEvent("error", "lifecycle.sweep_failed", { sweep: name, code: error.code });
    return 0;
  }
  return Number(data ?? 0);
}

const missing = (code: string | undefined) => code === "PGRST202" || code === "42883" || code === "42P01" || code === "PGRST205";

/**
 * Compares entries changed since the last pass with their neighbours and flags duplicates and
 * contradictions for a person. One pass at a time (lease); `companyId`: only that company's entries.
 */
export async function scanMemoryFlags(options: { companyId?: string; limit?: number } = {}): Promise<{ compared: number; flagged: number; merged: number }> {
  const admin = createAdminClient();
  const lease = "memory.scan";
  const { data: claimed, error: claimError } = await admin.rpc("memory_maintenance_claim", { p_name: lease, p_minutes: 10 });
  if (claimError) {
    if (!missing(claimError.code)) logEvent("error", "lifecycle.memory_scan_failed", { code: claimError.code });
    return { compared: 0, flagged: 0, merged: 0 };
  }
  if (!claimed) return { compared: 0, flagged: 0, merged: 0 };
  let compared = 0;
  let flagged = 0;
  let merged = 0;
  try {
    const { data: pairs, error } = await admin.rpc("memory_flag_candidates", {
      p_limit: options.limit ?? MEMORY_SCAN_BATCH,
      p_min_similarity: MEMORY_FLAG_SIMILARITY,
      ...(options.companyId ? { p_company: options.companyId } : {}),
    });
    if (error) throw error;
    compared = new Set((pairs ?? []).map((p) => p.a_id)).size;
    const twins = new Set<string>();
    const flags = new Map<string, { company_id: string; space_id: string; kind: string; reason: string; entry_a: string; entry_b: string }>();
    for (const p of pairs ?? []) {
      const one = { id: p.a_id, kind: p.a_kind, key: p.a_key, title: p.a_title, content: p.a_content, attributes: (p.a_attributes ?? {}) as ComparableAttributes };
      const other = { id: p.b_id, kind: p.b_kind, key: p.b_key, title: p.b_title, content: p.b_content, attributes: (p.b_attributes ?? {}) as ComparableAttributes };
      const verdict = classifyPair(one, other, Number(p.similarity ?? 0));
      if (!verdict) continue;
      const [a, b] = orderedPair(p.a_id, p.b_id);
      if (verdict.kind === "duplicate" && identical(one, other)) twins.add(`${a}|${b}`);
      flags.set(`${a}|${b}`, { company_id: p.company_id, space_id: p.space_id, kind: verdict.kind, reason: verdict.reason, entry_a: a, entry_b: b });
    }
    if (flags.size > 0) {
      const { data: inserted, error: insertError } = await admin
        .from("memory_flags")
        .upsert([...flags.values()], { onConflict: "entry_a,entry_b", ignoreDuplicates: true })
        .select("id, entry_a, entry_b");
      if (insertError) throw insertError;
      flagged = inserted?.length ?? 0;
      for (const flag of (inserted ?? []).filter((f) => twins.has(`${f.entry_a}|${f.entry_b}`))) if (await mergeTwins(admin, flag)) merged++;
    }
  } catch (error) {
    logEvent("error", "lifecycle.memory_scan_failed", { code: (error as { code?: string }).code ?? "unknown" });
  } finally {
    await admin.rpc("memory_maintenance_finish", { p_name: lease, p_detail: { compared, flagged, merged } });
  }
  return { compared, flagged, merged };
}

/**
 * Puts two identical entries together: the one a person wrote or confirmed last stays, the other becomes history
 * (replaced by it), and the flag is settled with nobody's name — which is how the page says "J'ai réuni…". Only
 * while both are current; anything else leaves the flag for a person.
 */
async function mergeTwins(admin: ReturnType<typeof createAdminClient>, flag: { id: string; entry_a: string; entry_b: string }): Promise<boolean> {
  const { data } = await admin.from("memory_entries").select("id, space_id, company_id, status, source_type, updated_at, confirmed_at").in("id", [flag.entry_a, flag.entry_b]);
  if (data?.length !== 2 || data.some((e) => e.status !== "active")) return false;
  const weight = (e: (typeof data)[number]) => `${e.source_type === "auto" ? 0 : 1}|${e.confirmed_at && e.confirmed_at > e.updated_at ? e.confirmed_at : e.updated_at}`;
  const [keep, drop] = [...data].sort((x, y) => weight(y).localeCompare(weight(x)));
  const at = new Date().toISOString();
  const { data: moved } = await admin.from("memory_entries").update({ status: "superseded", superseded_by: keep.id, superseded_at: at }).eq("id", drop.id).eq("status", "active").select("id").maybeSingle();
  if (!moved) return false;
  await admin.from("memory_flags").update({ status: "resolved", resolution: keep.id === flag.entry_a ? "kept_a" : "kept_b", decided_at: at }).eq("id", flag.id);
  // In Conscience's journal, where a person can take it back (a database without that table yet: nothing to write).
  await admin.from("memory_care_log").insert({ space_id: drop.space_id, company_id: drop.company_id, action: "merged", entry_id: drop.id, kept_id: keep.id });
  await admin.from("memory_flags").update({ status: "resolved", resolution: "gone", decided_at: at }).eq("status", "open").neq("id", flag.id).or(`entry_a.eq.${drop.id},entry_b.eq.${drop.id}`);
  return true;
}

/**
 * Indexes again, with the configured embeddings model, what was indexed with another one (or not at all):
 * a few bounded batches per pass, charged like any indexing. A provider failure pauses the work for a while
 * (the next passes do not call it again and again). `companyId`: only that company.
 */
export async function reindexMemory(options: { companyId?: string; batch?: number; rounds?: number } = {}): Promise<number> {
  if (!embeddingsAvailable()) return 0;
  const admin = createAdminClient();
  const lease = "memory.reindex";
  const { data: claimed, error: claimError } = await admin.rpc("memory_maintenance_claim", { p_name: lease, p_minutes: 10 });
  if (claimError) {
    if (!missing(claimError.code)) logEvent("error", "lifecycle.memory_reindex_failed", { code: claimError.code });
    return 0;
  }
  if (!claimed) return 0;
  const model = embeddingModelName();
  const started = Date.now();
  let done = 0;
  let pause = 0;
  let failure: string | null = null;
  try {
    for (let round = 0; round < (options.rounds ?? MEMORY_REINDEX_ROUNDS) && Date.now() - started < 30_000; round++) {
      const { data: rows, error } = await admin.rpc("memory_reindex_candidates", {
        p_model: model,
        p_provider: embeddingsConfig().provider,
        p_limit: options.batch ?? MEMORY_REINDEX_BATCH,
        ...(options.companyId ? { p_company: options.companyId } : {}),
      });
      if (error) throw error;
      // Whom each call is charged to: one company and one person per call (exact token counts).
      const groups = new Map<string, NonNullable<typeof rows>>();
      for (const row of rows ?? []) {
        if (!row.charged_to) continue;
        const key = `${row.company_id}|${row.charged_to}`;
        groups.set(key, [...(groups.get(key) ?? []), row]);
      }
      if (groups.size === 0) break;
      const items: { id: string; item: string; v: string; at: string; document: string | null }[] = [];
      for (const group of groups.values()) {
        const result = await embedCharged({ user: { id: group[0].charged_to! }, active: { companyId: group[0].company_id } }, group.map((r) => r.body));
        if (!result.ok) {
          failure = result.code;
          break;
        }
        group.forEach((r, i) => items.push({ id: r.id, item: r.item, v: result.vectors[i], at: r.version, document: r.document_id }));
      }
      // A vector is ~15 KB of text: stored a few dozen at a time (bounded request bodies).
      for (let i = 0; i < items.length; i += 32) {
        const { data: stored, error: storeError } = await admin.rpc("memory_reindex_store", { p_items: items.slice(i, i + 32), p_model: model });
        if (storeError) throw storeError;
        done += Number(stored ?? 0);
      }
      if (failure) {
        pause = MEMORY_REINDEX_PAUSE_MINUTES;
        logEvent("warn", "lifecycle.memory_reindex_paused", { code: failure, minutes: pause });
        break;
      }
    }
  } catch (error) {
    logEvent("error", "lifecycle.memory_reindex_failed", { code: (error as { code?: string }).code ?? "unknown" });
  } finally {
    await admin.rpc("memory_maintenance_finish", { p_name: lease, p_detail: { reindexed: done, ...(failure ? { paused: 1 } : {}) }, p_pause_minutes: pause });
  }
  if (done) logEvent("info", "lifecycle.memory_reindexed", { count: done });
  return done;
}

/**
 * Facts past their "valid until" date become history, then the flags they leave behind are closed.
 * Recorded as one pass (the Control Center says when the maintenance last ran).
 */
export async function expireMemory(): Promise<{ expired: number; closed: number }> {
  const expired = await sweep("memory_expire_due", { p_limit: SWEEP_BATCH });
  const closed = await sweep("memory_close_flags", { p_limit: SWEEP_BATCH });
  const admin = createAdminClient();
  const { error } = await admin.rpc("memory_maintenance_claim", { p_name: "memory.expire", p_minutes: 1 });
  if (!error) await admin.rpc("memory_maintenance_finish", { p_name: "memory.expire", p_detail: { expired, closed } });
  return { expired, closed };
}

/**
 * One pass of every sweep, each bounded (a batch per call; the clock comes back). A failing sweep never
 * stops the others, nor the workflows' clock that calls this.
 */
export async function runMaintenance(): Promise<MaintenanceResult> {
  const settle = async <T,>(work: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      logEvent("error", "lifecycle.sweep_crashed", { message: error instanceof Error ? error.name : "unknown" });
      return fallback;
    }
  };
  // Consciousness, one step after the other: expiry first (an expired fact is not compared), then the
  // comparison, then the index. Beside the other sweeps; a failure in one never stops the others.
  const memory = (async () => {
    const expiry = await settle(expireMemory, { expired: 0, closed: 0 });
    const scanned = await settle(() => scanMemoryFlags(), { compared: 0, flagged: 0, merged: 0 });
    const reindexed = await settle(() => reindexMemory(), 0);
    return { factsExpired: expiry.expired, flagsClosed: expiry.closed, entriesCompared: scanned.compared, flagsRaised: scanned.flagged, twinsMerged: scanned.merged, reindexed };
  })();
  const [answers, proposals, oauthStates, memoryResult, meetings, exports, uploads] = await Promise.all([
    settle(() => sweep("lifecycle_stop_interrupted_answers", { p_minutes: INTERRUPTED_ANSWER_MINUTES, p_limit: SWEEP_BATCH }), 0),
    settle(() => sweep("lifecycle_purge_import_proposals", { p_days: PENDING_DAYS, p_limit: SWEEP_BATCH }), 0),
    settle(() => sweep("lifecycle_purge_oauth_states", { p_minutes: STATE_TTL_MS / 60_000, p_limit: SWEEP_BATCH }), 0),
    memory,
    // Cendr Meeting: files left without their meeting, imports whose file never arrived.
    settle(() => sweepMeetings(), { orphanFiles: 0, abandoned: 0 }),
    // Mission 07 part 2: exports interrupted or expired.
    settle(() => sweepDataExports(), 0),
    // Direct uploads (2026-12-01): files sent with a ticket a day ago or more and never registered.
    settle(() => sweepUploads(), 0),
  ]);
  const documents = await settle(() => recoverStuckDocuments({ limit: 3 }), 0);
  // Companies past their grace period, a bounded share of this pass; then the files their rows left queued.
  const purged = await settle(() => purgeDeletedCompanies(), { companies: 0, steps: 0, accounts: 0 });
  const filesRemoved = await settle(() => drainStoragePurge(), 0);
  return {
    documents,
    answers,
    proposals,
    oauthStates,
    ...memoryResult,
    meetingFiles: meetings.orphanFiles,
    meetingUploads: meetings.abandoned,
    uploads,
    exports,
    companiesDeleted: purged.companies,
    accountsDeleted: purged.accounts,
    filesRemoved,
  };
}

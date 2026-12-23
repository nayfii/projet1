"use server";

import { wouldReplace } from "./knowledge";
import type { MemoryKind } from "../types";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { memberOrNull } from "@/lib/auth/guards";
import { toErrorCode, type ActionResult } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { isMemoryTrace, toLearningState, type LearningState } from "../types";
import { freshness } from "../freshness";
import { indexEntry } from "./indexer";
import { runLearningJob } from "./learning";

/**
 * Cendr Consciousness in the chat: what an answer used from memory and what it taught it. Everything
 * is read with the viewer's own session (RLS): someone who may not read a memory sees nothing of it.
 */

const JOB_COLUMNS = "id, message_id, status, learned, confirmed, superseded, proposed, kept_private, forgotten_at";

/** The current state of an answer's learning (polled while it runs). */
export async function learningStatusAction(input: { jobId: string }): Promise<LearningState | null> {
  const ctx = await memberOrNull();
  const parsed = z.object({ jobId: z.uuid() }).safeParse(input);
  if (!ctx || !parsed.success) return null;
  const supabase = await createClient();
  const { data } = await supabase.from("memory_jobs").select(JOB_COLUMNS).eq("id", parsed.data.jobId).maybeSingle();
  return data ? toLearningState(data) : null;
}

/** "Try again" on a learning that failed (provider outage…): only the person whose turn it was. */
export async function retryLearningAction(input: { jobId: string }): Promise<LearningState | null> {
  const ctx = await memberOrNull();
  const parsed = z.object({ jobId: z.uuid() }).safeParse(input);
  if (!ctx || !parsed.success) return null;
  const supabase = await createClient();
  await runLearningJob(supabase, ctx, parsed.data.jobId);
  const { data } = await supabase.from("memory_jobs").select(JOB_COLUMNS).eq("id", parsed.data.jobId).maybeSingle();
  if (data?.learned) revalidatePath("/memory");
  return data ? toLearningState(data) : null;
}

export type LearnedFact = { id: string; title: string; content: string; kind: string; status: string; replaced: string | null; canWrite: boolean };
export type ProposedFact = {
  id: string;
  title: string;
  content: string;
  reason: string | null;
  /** A contradiction: the current fact it contradicts, and whether both may be kept (two subjects). */
  conflict?: { title: string; content: string; sameSubject: boolean } | null;
};

/** What a learning wrote (current versions) and what it proposes to confirm, as the viewer may see them. */
export async function learnedFactsAction(input: { jobId: string }): Promise<{ facts: LearnedFact[]; proposed: ProposedFact[]; clientName: string | null; spaceId: string } | null> {
  const ctx = await memberOrNull();
  const parsed = z.object({ jobId: z.uuid() }).safeParse(input);
  if (!ctx || !parsed.success) return null;
  const supabase = await createClient();
  const { data: job } = await supabase.from("memory_jobs").select("id, space_id, entry_ids").eq("id", parsed.data.jobId).maybeSingle();
  if (!job) return null;
  const [{ data: entries }, { data: replaced }, { data: suggestions }, { data: space }, { data: rights }] = await Promise.all([
    job.entry_ids.length
      ? supabase.from("memory_entries").select("id, title, content, kind, status").in("id", job.entry_ids)
      : Promise.resolve({ data: [] as { id: string; title: string; content: string; kind: string; status: string }[] }),
    job.entry_ids.length
      ? supabase.from("memory_entries").select("content, superseded_by").in("superseded_by", job.entry_ids)
      : Promise.resolve({ data: [] as { content: string; superseded_by: string | null }[] }),
    supabase
      .from("memory_suggestions")
      .select("id, space_id, title, content, reason, status, subject_key, conflict:memory_entries!memory_suggestions_conflicts_with_fkey(title, content, subject_key, status)")
      .eq("source_ref->>job_id", job.id)
      .eq("status", "pending"),
    supabase.from("memory_spaces").select("client:clients(name)").eq("id", job.space_id).maybeSingle(),
    // This memory's row only (a company with many clients has more memories than one request returns).
    supabase.rpc("my_memory_spaces", { p_company: ctx.active.companyId }).eq("space_id", job.space_id),
  ]);
  const canWrite = Boolean((rights ?? []).find((r) => r.space_id === job.space_id)?.can_write);
  const replacing = await wouldReplace(supabase, suggestions ?? []);
  const previous = new Map((replaced ?? []).map((r) => [r.superseded_by!, r.content]));
  return {
    facts: (entries ?? []).map((e) => ({ ...e, replaced: previous.get(e.id) ?? null, canWrite })),
    proposed: (suggestions ?? []).map((s) => ({
      id: s.id,
      title: s.title,
      content: s.content,
      reason: s.reason,
      conflict: replacing.get(s.id) ?? (s.conflict?.status === "active" ? { title: s.conflict.title, content: s.conflict.content, sameSubject: Boolean(s.subject_key) && s.subject_key === s.conflict.subject_key } : null),
    })),
    clientName: space?.client?.name ?? null,
    spaceId: job.space_id,
  };
}

/** "Forget": what this answer taught is removed (the previous versions come back). */
export async function forgetLearningAction(input: { jobId: string }): Promise<ActionResult<{ removed: number }>> {
  const ctx = await memberOrNull();
  const parsed = z.object({ jobId: z.uuid() }).safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("forget_memory_job", { p_job: parsed.data.jobId });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/memory");
  return { ok: true, data: { removed: data ?? 0 } };
}

/** "Correct": the right version replaces the wrong one, which stays as history. */
export async function correctFactAction(input: { entryId: string; title: string; content: string }): Promise<ActionResult<{ id: string }>> {
  const ctx = await memberOrNull();
  const parsed = z
    .object({ entryId: z.uuid(), title: z.string().trim().min(1).max(200), content: z.string().trim().min(1).max(20_000) })
    .safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { data: id, error } = await supabase.rpc("correct_memory_entry", {
    p_entry: parsed.data.entryId,
    p_title: parsed.data.title,
    p_content: parsed.data.content,
  });
  if (error || !id) return { ok: false, error: toErrorCode(error) };
  await indexEntry(supabase, ctx, { id, title: parsed.data.title, content: parsed.data.content });
  revalidatePath("/memory");
  return { ok: true, data: { id } };
}

/** "Don't learn from this message" (its author only), before or after the answer. */
export async function setMessageLearningAction(input: { messageId: string; learn: boolean }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  const parsed = z.object({ messageId: z.uuid(), learn: z.boolean() }).safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_message_learning", { p_message: parsed.data.messageId, p_learn: parsed.data.learn });
  return error ? { ok: false, error: toErrorCode(error) } : { ok: true };
}

export type UsedMemory = {
  id: string;
  type: "entry" | "document";
  title: string;
  excerpt: string;
  where: { kind: MemoryKind; clientName: string | null };
  date: string | null;
  reason: "brief" | "search";
  kind: string | null;
  /** Opens the memory (entries) or the document. */
  href: string;
  /** How the search found it (absent for a key fact, and on answers before Consciousness 2.0). */
  via?: "meaning" | "words" | "both";
  /** Entries: not changed nor confirmed for longer than their kind allows (now). */
  stale?: boolean;
  /** Entries learned automatically: their confidence (0–1). */
  confidence?: number | null;
};

/**
 * "Why this context?": the memories an answer received, resolved with the viewer's rights now. A
 * memory the viewer cannot read (any more) is not shown, and is not counted.
 */
export async function usedMemoryAction(input: { messageId: string }): Promise<{ items: UsedMemory[]; recent: number; waitedMs: number; pending: number; blocked: { kind: string; clientName: string | null }[] } | null> {
  const ctx = await memberOrNull();
  const parsed = z.object({ messageId: z.uuid() }).safeParse(input);
  if (!ctx || !parsed.success) return null;
  const supabase = await createClient();
  const { data: message } = await supabase.from("messages").select("context_meta").eq("id", parsed.data.messageId).maybeSingle();
  const trace = (message?.context_meta as { memory?: unknown } | null)?.memory;
  if (!isMemoryTrace(trace)) return null;
  const entryIds = trace.used.filter((u) => u.t === "e").map((u) => u.id);
  const chunkIds = trace.used.filter((u) => u.t === "d").map((u) => u.id);
  const [{ data: entries }, { data: chunks }, { data: spaces }] = await Promise.all([
    entryIds.length
      ? supabase.from("memory_entries").select("id, space_id, title, content, kind, effective_at, updated_at, confirmed_at, expires_at, confidence, source_type").in("id", entryIds)
      : Promise.resolve({
          data: [] as {
            id: string;
            space_id: string;
            title: string;
            content: string;
            kind: string;
            effective_at: string | null;
            updated_at: string;
            confirmed_at: string | null;
            expires_at: string | null;
            confidence: number | null;
            source_type: string;
          }[],
        }),
    chunkIds.length
      ? supabase.from("document_chunks").select("id, space_id, content, document:documents(id, filename, created_at)").in("id", chunkIds)
      : Promise.resolve({ data: [] as { id: string; space_id: string; content: string; document: { id: string; filename: string; created_at: string } | null }[] }),
    spacesWithOwners(supabase, [...new Set([...trace.used.map((u) => u.s), ...trace.blocked.map((b) => b.spaceId)])]),
  ]);
  const spaceById = new Map((spaces ?? []).map((s) => [s.id, { kind: s.kind, clientName: s.client?.name ?? s.team?.name ?? s.project?.name ?? null }]));
  const items: UsedMemory[] = [];
  for (const u of trace.used) {
    const where = spaceById.get(u.s);
    if (!where) continue;
    if (u.t === "e") {
      const e = (entries ?? []).find((x) => x.id === u.id);
      if (!e) continue;
      items.push({
        id: e.id,
        type: "entry",
        title: e.title,
        excerpt: e.content.slice(0, 280),
        where,
        date: e.effective_at ?? e.updated_at,
        reason: u.r,
        kind: e.kind,
        href: `/memory/${e.space_id}`,
        ...(u.v ? { via: u.v } : {}),
        stale: freshness({ kind: e.kind, updatedAt: e.updated_at, confirmedAt: e.confirmed_at, expiresAt: e.expires_at }).stale,
        confidence: e.source_type === "auto" ? e.confidence : null,
      });
    } else {
      const c = (chunks ?? []).find((x) => x.id === u.id);
      if (!c?.document) continue;
      items.push({
        id: c.id,
        type: "document",
        title: c.document.filename,
        excerpt: c.content.slice(0, 280),
        where,
        date: c.document.created_at,
        reason: u.r,
        kind: null,
        href: `/memory/documents/${c.document.id}`,
        ...(u.v ? { via: u.v } : {}),
      });
    }
  }
  return { items, recent: trace.recent, waitedMs: trace.waitedMs, pending: trace.pending, blocked: trace.blocked.flatMap((b) => spaceById.get(b.spaceId) ?? []) };
}

/** "Request access" from a link to a client someone cannot open. Says nothing about the client. */
export async function requestClientAccessAction(input: { clientId: string; reason?: string; days?: number | null }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  const parsed = z
    .object({ clientId: z.uuid(), reason: z.string().trim().max(300).optional(), days: z.number().int().min(1).max(365).nullable().optional() })
    .safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_client_access", {
    p_client: parsed.data.clientId,
    p_reason: parsed.data.reason || undefined,
    p_days: parsed.data.days ?? undefined,
  });
  return error ? { ok: false, error: toErrorCode(error) } : { ok: true };
}

/** Approve (for a duration, or without end) or refuse a request: Owner, client Admins, the requester's manager. */
export async function decideClientAccessAction(input: { requestId: string; approve: boolean; days?: number | null }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  const parsed = z.object({ requestId: z.uuid(), approve: z.boolean(), days: z.number().int().min(1).max(365).nullable().optional() }).safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("decide_client_access", {
    p_request: parsed.data.requestId,
    p_approve: parsed.data.approve,
    p_days: parsed.data.days ?? undefined,
  });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/memory");
  revalidatePath("/clients");
  return { ok: true };
}

export async function cancelClientAccessAction(input: { requestId: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  const parsed = z.object({ requestId: z.uuid() }).safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_client_access_request", { p_request: parsed.data.requestId });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/memory");
  return { ok: true };
}

/** Which AI providers a memory must never be sent to (Admins with the permissions scope). */
export async function setProviderPolicyAction(input: { spaceId: string; blocked: ("openai" | "anthropic" | "google")[] }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  const parsed = z.object({ spaceId: z.uuid(), blocked: z.array(z.enum(["openai", "anthropic", "google"])).max(3) }).safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_memory_provider_policy", { p_space: parsed.data.spaceId, p_blocked: parsed.data.blocked });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath(`/memory/${parsed.data.spaceId}`);
  return { ok: true };
}

/** Memories with the name of what they belong to; clients only on a database before the V1.1 migration. */
async function spacesWithOwners(supabase: Awaited<ReturnType<typeof createClient>>, ids: string[]) {
  const full = await supabase.from("memory_spaces").select("id, kind, client:clients(name), team:teams(name), project:projects(name)").in("id", ids);
  if (!full.error) return full;
  const basic = await supabase.from("memory_spaces").select("id, kind, client:clients(name)").in("id", ids);
  return { ...basic, data: basic.data as unknown as typeof full.data };
}

/** "Still true": a person who may write the memory confirms a current fact (its freshness starts again). */
export async function confirmFactAction(input: { entryId: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  const parsed = z.object({ entryId: z.uuid() }).safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("confirm_memory_entry", { p_entry: parsed.data.entryId });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/memory");
  return { ok: true };
}

/** "No longer true" (expired: kept as history, never given to a model) and its undo. */
export async function setFactExpiredAction(input: { entryId: string; expired: boolean }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  const parsed = z.object({ entryId: z.uuid(), expired: z.boolean() }).safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_memory_entry_expired", { p_entry: parsed.data.entryId, p_expired: parsed.data.expired });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/memory");
  return { ok: true };
}

/** A duplicate or a contradiction our maintenance found: keep one (the other becomes history) or keep both. */
export async function resolveFlagAction(input: { flagId: string; keep: string | null }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  const parsed = z.object({ flagId: z.uuid(), keep: z.uuid().nullable() }).safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("resolve_memory_flag", { p_flag: parsed.data.flagId, ...(parsed.data.keep ? { p_keep: parsed.data.keep } : {}) });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/memory");
  return { ok: true };
}

/**
 * A learned fact that contradicts a current one, decided by the person it was proposed to: the new one
 * replaces the old, both are kept (two subjects), or the current one stays.
 */
export async function decideConflictAction(input: { suggestionId: string; choice: "replace" | "both" | "keep" }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  const parsed = z.object({ suggestionId: z.uuid(), choice: z.enum(["replace", "both", "keep"]) }).safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { data: entryId, error } = await supabase.rpc("decide_memory_conflict", { p_suggestion: parsed.data.suggestionId, p_choice: parsed.data.choice });
  if (error) return { ok: false, error: toErrorCode(error) };
  if (entryId) {
    const { data: entry } = await supabase.from("memory_entries").select("id, title, content").eq("id", entryId).maybeSingle();
    if (entry) await indexEntry(supabase, ctx, entry);
  }
  revalidatePath("/memory");
  return { ok: true };
}

export type EntryVersion = { id: string; title: string; content: string; replacedAt: string; editor: string | null };

/** Earlier texts of an entry (each edit), as the viewer may read them; newest first, at most 20. */
export async function entryVersionsAction(input: { entryId: string }): Promise<EntryVersion[] | null> {
  const ctx = await memberOrNull();
  const parsed = z.object({ entryId: z.uuid() }).safeParse(input);
  if (!ctx || !parsed.success) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("memory_entry_versions")
    .select("id, title, content, replaced_at, editor:profiles!memory_entry_versions_edited_by_fkey(full_name, email)")
    .eq("entry_id", parsed.data.entryId)
    .order("replaced_at", { ascending: false })
    .limit(20);
  if (error) return null;
  return (data ?? []).map((v) => ({ id: v.id, title: v.title, content: v.content, replacedAt: v.replaced_at, editor: v.editor?.full_name ?? v.editor?.email ?? null }));
}

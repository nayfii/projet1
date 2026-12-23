import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";
import type { KnowledgePassage, MemoryTrace } from "../types";

export type { MemoryTrace };
import { embedQueryCharging } from "./indexer";
import { conversationScope, MAX_PASSAGES, myMemorySpaces, ownerNamesOf, searchSpaces, type MemorySpace } from "./retrieval";
import { freshness } from "../freshness";
import { originOf } from "../rerank";

/**
 * Cendr Context Gateway (docs/CONSCIOUSNESS.md §4): what a model receives from memory, whichever
 * model it is. Built for each request, with the requester's own session, in this order:
 *
 * 1. the authorised search space first: memories the person (in a group: every participant) may
 *    read, minus those the company keeps away from this provider;
 * 2. a learning still running in this client's memory (a fact told to another model seconds ago)
 *    is waited for, briefly — only when the question needs the memory (not for "merci", "ok"…);
 * 3. the client's key facts (decisions, commitments, budgets, dates, contacts), always given;
 * 4. passages found for the question (meaning + exact words), current facts only, ordered by a
 *    deterministic rerank (`rerank.ts`), each with why it was given (shown in Source Proof);
 * 5. the person's own recent messages about this client that learning has not processed yet;
 * 6. conflicts flagged: two current facts on one subject are given as such, never as settled.
 *
 * Nothing is cached between requests: every retrieval re-checks rights, so a removed member, an
 * expired access or a deleted fact is gone from the next answer. The trace lists exactly what was
 * given (ids only), and is shown under the answer.
 */

export const BRIEF_MAX_FACTS = 8;
const BRIEF_FACT_CHARS = 400;
const WAIT_FOR_LEARNING_MS = 2500;
const RECENT_WINDOW_MS = 30 * 60_000;



/**
 * `avoid`: providers that the memories given here are kept away from (their `blocked_providers`): a model that
 * stands in for the chosen one (failover, Mission 09) is never one of them.
 */
export type MemoryContext = { passages: KnowledgePassage[]; recent: string[]; trace: MemoryTrace; avoid: string[] };

const KIND_PRIORITY: Record<string, number> = { decision: 0, commitment: 0, task: 0, deadline: 0, fact: 1, contact: 1, preference: 2, procedure: 2, note: 3 };

/** Greetings and thanks need no search (the brief is still given to a client conversation). */
export function needsSearch(query: string): boolean {
  const words = query
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (words.length === 0) return false;
  const small = new Set(["merci", "thanks", "thank", "you", "ok", "okay", "super", "parfait", "bonjour", "hello", "hi", "salut", "top", "cool", "beaucoup", "great", "yes", "oui", "non", "no", "d", "accord"]);
  return words.length > 4 || words.some((w) => !small.has(w));
}

export async function buildMemoryContext(
  supabase: UserClient,
  ctx: MemberContext,
  options: {
    conversationId: string;
    clientId: string | null;
    query: string;
    /** Text sent to the embeddings provider (the masked question when Hide is on). */
    embeddingQuery?: string;
    /** Group conversation (intersection of permissions), or a tool limited to company memory. */
    restrictTo?: ReadonlySet<string>;
    /** Providers that will receive the context (Confronter: several). */
    providers: string[];
    /** The person's own recent messages may be given (never in a group). */
    ownRecent: boolean;
    /** The person's readable memories (`myMemorySpaces`), when the caller already read them in this request. */
    spaces?: MemorySpace[] | Promise<MemorySpace[]>;
    /** false: the search keeps the database's order (measured baseline; the chat always reranks). */
    rerank?: boolean;
  },
): Promise<MemoryContext> {
  const started = Date.now();
  const all = conversationScope(await (options.spaces ?? myMemorySpaces(supabase, ctx.active.companyId)), options.clientId).filter(
    (s) => !options.restrictTo || options.restrictTo.has(s.spaceId),
  );
  const blockedSpaces = all.filter((s) => s.blockedProviders.some((p) => options.providers.includes(p)));
  const scope = all.filter((s) => !blockedSpaces.includes(s));
  const clientSpace = options.clientId ? scope.find((s) => s.clientId === options.clientId) : undefined;
  const search = needsSearch(options.query);

  // Side by side: the owners' names, the question's vector, and — when the question needs the memory —
  // a learning in progress in this client's memory, waited for briefly (Mission 08, R6: a greeting no
  // longer waits up to 2.5 s for facts it will not use).
  // The question's vector is used as soon as it exists; its usage row is written meanwhile and awaited below.
  const [names, { vector: embedding, charged }, pending] = await Promise.all([
    ownerNamesOf(supabase, all),
    search && scope.some((s) => s.entryCount > 0 || s.documentCount > 0)
      ? embedQueryCharging(supabase, ctx, options.embeddingQuery?.trim() || options.query)
      : Promise.resolve({ vector: null, charged: Promise.resolve() }),
    clientSpace && search ? waitForLearning(supabase, clientSpace.spaceId, options.conversationId) : Promise.resolve({ waitedMs: 0, pending: 0 }),
  ]);
  const trace: MemoryTrace = {
    used: [],
    recent: 0,
    waitedMs: 0,
    pending: 0,
    blocked: blockedSpaces.map((s) => ({ spaceId: s.spaceId, kind: s.kind, clientName: names.get(s.spaceId) ?? null })),
    ms: 0,
  };
  trace.waitedMs = pending.waitedMs;
  trace.pending = pending.pending;

  // Side by side (Mission 13): the brief, the search and the person's own recent words. The search asks for
  // as many more as the brief may hold, so that once the brief's facts are left out six remain.
  const [brief, searched, recent] = await Promise.all([
    clientSpace ? clientBrief(supabase, clientSpace, names) : Promise.resolve([]),
    search
      ? searchSpaces(supabase, ctx, scope, {
          query: options.query,
          embedding,
          names,
          limit: MAX_PASSAGES + (clientSpace ? BRIEF_MAX_FACTS : 0),
          rerank: options.rerank,
        })
      : Promise.resolve([]),
    clientSpace && options.ownRecent ? ownRecentMessages(supabase, ctx, clientSpace.spaceId, options.conversationId) : Promise.resolve([]),
    charged,
  ]);
  const inBrief = new Set(brief.map((b) => b.id));
  const found = searched.filter((p) => !inBrief.has(p.id)).slice(0, MAX_PASSAGES);
  const passages = [...brief, ...found].map((p, i) => ({ ...p, position: i + 1 }));
  await flagConflicts(supabase, passages);
  trace.recent = recent.length;
  // Memory passages only here (a meeting's are added by the chat after the gateway): each has its memory.
  trace.used = passages.map((p) => ({
    t: p.sourceType === "document_chunk" ? "d" : "e",
    id: p.id,
    s: p.spaceId!,
    r: p.reason ?? "search",
    ...(p.why && p.why.via !== "brief" ? { v: p.why.via } : {}),
  }));
  trace.ms = Date.now() - started;
  const given = new Set(passages.map((p) => p.spaceId));
  if (recent.length && clientSpace) given.add(clientSpace.spaceId);
  const avoid = [...new Set(scope.filter((s) => given.has(s.spaceId)).flatMap((s) => s.blockedProviders))];
  return { passages, recent, trace, avoid };
}

/** Waits (briefly) for learnings still running in this memory, from other conversations. */
async function waitForLearning(supabase: UserClient, spaceId: string, conversationId: string): Promise<{ waitedMs: number; pending: number }> {
  const started = Date.now();
  let pending = 0;
  for (;;) {
    const { data } = await supabase.rpc("pending_memory_jobs", { p_spaces: [spaceId], p_except_conversation: conversationId });
    pending = data ?? 0;
    if (pending === 0 || Date.now() - started >= WAIT_FOR_LEARNING_MS) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { waitedMs: pending === 0 && Date.now() - started < 50 ? 0 : Date.now() - started, pending };
}

/**
 * The client's key facts: current, not expired, most important and most recent first. The facts they
 * replaced lately are read at the same time (Mission 13: one round trip instead of two). Also what Conscience
 * reads of a memory the person names (`assistant.ts`, any kind of memory).
 */
export async function clientBrief(supabase: UserClient, space: MemorySpace, names: Map<string, string>, max: number = BRIEF_MAX_FACTS): Promise<KnowledgePassage[]> {
  const since = new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString();
  const [{ data }, { data: older }] = await Promise.all([
    supabase
      .from("memory_entries")
      .select("id, title, content, kind, subject_key, effective_at, expires_at, updated_at, confirmed_at, confidence, source_type")
      .eq("space_id", space.spaceId)
      .eq("status", "active")
      .order("updated_at", { ascending: false })
      .limit(40),
    supabase
      .from("memory_entries")
      .select("content, superseded_by, superseded_at")
      .eq("space_id", space.spaceId)
      .eq("status", "superseded")
      .gte("superseded_at", since)
      .order("superseded_at", { ascending: false })
      .limit(60),
  ]);
  const now = new Date();
  const kept = (data ?? [])
    .filter((e) => !e.expires_at || new Date(e.expires_at).getTime() > now.getTime())
    .sort((a, b) => (KIND_PRIORITY[a.kind] ?? 3) - (KIND_PRIORITY[b.kind] ?? 3) || b.updated_at.localeCompare(a.updated_at))
    .slice(0, max);
  const replaced = recentlyReplaced(older ?? [], new Set(kept.map((e) => e.id)));
  return kept.map((e, i) => {
    const fresh = freshness({ kind: e.kind, updatedAt: e.updated_at, confirmedAt: e.confirmed_at, expiresAt: e.expires_at }, now);
    const origin = originOf(e.source_type);
    return {
      position: i + 1,
      sourceType: "memory_entry" as const,
      id: e.id,
      documentId: null,
      spaceId: space.spaceId,
      spaceKind: space.kind,
      clientName: names.get(space.spaceId) ?? null,
      title: e.title,
      content: e.content.length > BRIEF_FACT_CHARS ? `${e.content.slice(0, BRIEF_FACT_CHARS)}…` : e.content,
      page: null,
      charStart: null,
      charEnd: null,
      sourceDate: e.effective_at ?? e.updated_at,
      reason: "brief" as const,
      kind: e.kind,
      subjectKey: e.subject_key,
      why: {
        via: "brief" as const,
        terms: [],
        freshAt: fresh.freshAt,
        stale: fresh.stale,
        validUntil: e.expires_at,
        confidence: origin === "learned" && e.confidence !== null ? Math.round(e.confidence * 100) / 100 : null,
        origin,
      },
      ...(replaced.has(e.id) ? { replaced: replaced.get(e.id) } : {}),
    };
  });
}

/**
 * Facts that replaced an older value in the last 90 days: the model is told what changed and when,
 * so it says "the budget went from 15 000 € to 18 000 €" rather than taking an earlier answer for a
 * mistake (found with a real model).
 */
function recentlyReplaced(older: { content: string; superseded_by: string | null; superseded_at: string | null }[], ids: Set<string>): Map<string, { content: string; on: string }> {
  const notes = new Map<string, { content: string; on: string }>();
  // Newest replacement first: each current fact names the value it replaced last.
  for (const old of older) {
    if (!old.superseded_by || !old.superseded_at || !ids.has(old.superseded_by) || notes.has(old.superseded_by)) continue;
    const content = old.content.length > BRIEF_FACT_CHARS ? `${old.content.slice(0, BRIEF_FACT_CHARS)}…` : old.content;
    notes.set(old.superseded_by, { content, on: old.superseded_at.slice(0, 10) });
  }
  return notes;
}

/**
 * Two current facts about the same subject in one memory: both are flagged. The subject keys come with
 * the passages (brief and search), so one count is enough.
 */
async function flagConflicts(supabase: UserClient, passages: KnowledgePassage[]): Promise<void> {
  const keyed = passages.filter((p) => p.sourceType === "memory_entry" && p.subjectKey);
  if (keyed.length === 0) return;
  const { data: same } = await supabase
    .from("memory_entries")
    .select("id, space_id, subject_key")
    // Memory entries only here: each has its memory.
    .in("space_id", [...new Set(keyed.map((k) => k.spaceId!))])
    .in("subject_key", [...new Set(keyed.map((k) => k.subjectKey!))])
    .eq("status", "active")
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`);
  const count = new Map<string, number>();
  for (const s of same ?? []) count.set(`${s.space_id}|${s.subject_key}`, (count.get(`${s.space_id}|${s.subject_key}`) ?? 0) + 1);
  for (const p of keyed) {
    if ((count.get(`${p.spaceId}|${p.subjectKey}`) ?? 0) > 1) p.conflict = true;
  }
}

/**
 * Hot memory: what this person told an AI about this client in another conversation a moment ago,
 * while its learning is not done yet. Their own words only, to themselves only (others get the
 * facts once learned, never someone's raw messages). Messages Hide masked are left out: their
 * placeholders belong to the other conversation.
 */
async function ownRecentMessages(supabase: UserClient, ctx: MemberContext, spaceId: string, conversationId: string): Promise<string[]> {
  const since = new Date(Date.now() - RECENT_WINDOW_MS).toISOString();
  const { data: jobs } = await supabase
    .from("memory_jobs")
    .select("conversation_id, message_id")
    .eq("user_id", ctx.user.id)
    .eq("space_id", spaceId)
    .in("status", ["queued", "running", "failed"])
    .neq("conversation_id", conversationId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(3);
  // Up to three jobs, read side by side; their order (newest first) is kept.
  const questions = await Promise.all(
    (jobs ?? []).map(async (job) => {
      const { data: answer } = await supabase.from("messages").select("seq").eq("id", job.message_id).maybeSingle();
      if (!answer) return null;
      const { data: question } = await supabase
        .from("messages")
        .select("content, masked_content, no_memory, author_id")
        .eq("conversation_id", job.conversation_id)
        .eq("author_type", "user")
        .lt("seq", answer.seq)
        .is("superseded_at", null)
        .order("seq", { ascending: false })
        .limit(1)
        .maybeSingle();
      return question;
    }),
  );
  const out: string[] = [];
  for (const question of questions) {
    if (!question || question.no_memory || question.author_id !== ctx.user.id) continue;
    if (question.masked_content !== null && question.masked_content !== question.content) continue;
    if (question.content.trim()) out.push(question.content.trim().slice(0, 1500));
  }
  return out;
}

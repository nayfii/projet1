import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { API_MAX_ROWS, readPages } from "@/lib/supabase/pages";
import type { RoutingInfo, SuggestedColleague, WebSource } from "../stream-events";
import type { AttachmentKind, TimelineMessage } from "../types";
import type { PluginActionView, PluginSource } from "@/modules/integrations/chat";
import { toActionView } from "@/modules/integrations/server/chat-tools";
import type { PluginActionRow } from "@/modules/integrations/server/store";
import { isHideMode, type HideCounts, type Span } from "@/modules/hide/categories";
import { isMemoryTrace, toLearningState, type LearningState, type SourceProof } from "@/modules/memory/types";
import { isConfrontation } from "@/modules/confronter/types";
import { PROVIDER_IDS, type ProviderId } from "@/modules/providers/types";
import { agentRunOf } from "@/modules/agents/run-report";

const STALE_STREAM_MS = 5 * 60 * 1000;

/** The signed-in user's conversations (RLS: only those they take part in), most recent first. */
/**
 * How a conversation is held (CLAUDE.md §11): private by default, shared with colleagues, the
 * sender's own copy after a transfer, or received by transfer.
 */
export type ConversationKind = "private" | "shared" | "copy" | "received";

export async function listConversations(
  companyId: string,
  { limit = 50, clientId, meId }: { limit?: number; clientId?: string; meId?: string } = {},
) {
  const supabase = await createClient();
  let query = supabase
    .from("conversations")
    .select(
      "id, title, client_id, owner_id, model_choice, last_message_at, created_at, forked_from, client:clients(name), participants:conversation_participants(count), to:profiles!conversations_transferred_to_fkey(full_name, email), from:profiles!conversations_received_from_fkey(full_name, email)",
    )
    .eq("company_id", companyId)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (clientId) query = query.eq("client_id", clientId);
  // This person's own pins and archives (each participant has their own sidebar).
  const [{ data }, { data: mine }] = await Promise.all([
    query,
    meId ? supabase.from("conversation_participants").select("conversation_id, pinned_at, archived_at").eq("user_id", meId).eq("company_id", companyId) : Promise.resolve({ data: [] }),
  ]);
  const myRow = new Map((mine ?? []).map((m) => [m.conversation_id, m]));
  return (data ?? []).map((c) => {
    const people = c.participants?.[0]?.count ?? 1;
    const kind: ConversationKind = c.forked_from ? "copy" : people > 1 || (meId && c.owner_id !== meId) ? "shared" : c.from ? "received" : "private";
    return {
      id: c.id,
      title: c.title,
      clientId: c.client_id,
      clientName: c.client?.name ?? null,
      lastMessageAt: c.last_message_at ?? c.created_at,
      mine: !meId || c.owner_id === meId,
      kind,
      pinnedAt: myRow.get(c.id)?.pinned_at ?? null,
      archivedAt: myRow.get(c.id)?.archived_at ?? null,
      /** The colleague it was transferred to (copy) or received from. */
      otherName: kind === "copy" ? (c.to?.full_name ?? c.to?.email ?? null) : kind === "received" ? (c.from?.full_name ?? c.from?.email ?? null) : null,
    };
  });
}

export type ConversationListItem = Awaited<ReturnType<typeof listConversations>>[number];

/**
 * The sidebar's recent conversations (30), read once per request: the member layout and the home page
 * (Mission 26, "Reprendre") share this one query.
 */
export const recentConversations = cache((companyId: string, meId: string) => listConversations(companyId, { limit: 30, meId }));

/**
 * The newest answers holding an artifact (a document, a sheet, slides, code, an app) in the given
 * conversations — the person's recent ones —, read with their session (RLS: only messages they may see, from
 * their starting point in a group). Bounded: a few messages; the caller reads the artifacts' titles.
 */
export async function recentArtifactMessages(conversationIds: string[], limit = 6) {
  if (conversationIds.length === 0) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("messages")
    .select("id, conversation_id, content, created_at")
    .in("conversation_id", conversationIds.slice(0, 8))
    .eq("author_type", "assistant")
    .is("superseded_at", null)
    .like("content", "%```artifact-%")
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []).map((m) => ({ id: m.id, conversationId: m.conversation_id, content: m.content, createdAt: m.created_at }));
}

/** Loaded once per request (the page and its title both need it). */
export const getConversation = cache(async function getConversation(conversationId: string) {
  const supabase = await createClient();
  // The conversation and its messages are read together (RLS decides both: nothing of a conversation one may not
  // open is returned, and its messages are then dropped unread).
  const [{ data: conversation }, { rows, messages, olderNotLoaded }] = await Promise.all([
    supabase
      .from("conversations")
      .select("id, company_id, client_id, owner_id, title, model_choice, agent_id, created_at, forked_from, transferred_at, feed_memory, to:profiles!conversations_transferred_to_fkey(full_name, email)")
      .eq("id", conversationId)
      .maybeSingle(),
    loadTimeline(supabase, conversationId),
  ]);
  if (!conversation) return null;

  // Hide modes of the last message sent: the mode control starts from them.
  const lastHideModes = [...rows].reverse().find((r) => r.author_type === "user")?.hide_modes ?? [];
  return { ...conversation, messages, olderNotLoaded, lastHideModes: lastHideModes.filter(isHideMode) };
});

export type ConversationDetail = NonNullable<Awaited<ReturnType<typeof getConversation>>>;

type UserClientLike = Awaited<ReturnType<typeof createClient>>;

/**
 * A conversation page sends its newest TIMELINE_PAGE messages (the timeline draws the latest 20 of them first);
 * "Charger les messages précédents" asks for the page before the oldest one shown (`getEarlierTimelineMessages`),
 * as often as the person wants. Read newest first, then put back in order (an unranged read returned the oldest
 * 1,000 and lost the newest, docs/ARCHITECTURE.md §A6 R2). Older ones are counted, not loaded. Before Mission 28
 * pass 2 the page sent up to 1,000 messages (≈ 1 MB of HTML for 600) to draw 20 (PERFORMANCE_BASELINE §7.18).
 */
export const TIMELINE_PAGE = 100;

/**
 * Timeline messages as the viewer may see them (RLS: in a group, from the point the person may see; the count of
 * older ones too). `ids`: only these (real-time updates); `before`: the page of messages older than this `seq`.
 */
async function loadTimeline(supabase: UserClientLike, conversationId: string, { ids, before }: { ids?: string[]; before?: number } = {}) {
  // Real-time updates ask for a few messages: only those are read, not the whole conversation again.
  let messagesQuery = supabase
    .from("messages")
    .select(
      "id, seq, author_type, content, masked_content, hide_counts, hide_modes, hide_spans, status, error_code, created_at, provider, model_id, model_label, routing, context_meta, confrontation, author:profiles!messages_author_id_fkey(id, full_name), attachments:conversation_attachments!conversation_attachments_message_id_conversation_id_fkey(id, filename, kind, text_truncated, generated)",
    )
    .eq("conversation_id", conversationId)
    .is("superseded_at", null);
  if (ids) messagesQuery = messagesQuery.in("id", ids);
  if (before !== undefined) messagesQuery = messagesQuery.lt("seq", before);
  const { data: newestRows } = await messagesQuery.order("seq", { ascending: false }).limit(ids ? API_MAX_ROWS : TIMELINE_PAGE);
  const rows = (newestRows ?? []).reverse();
  // A conversation longer than the page: what is older is counted (the timeline offers to load it), and the
  // sources and learning below are read only for the messages loaded.
  const truncated = !ids && rows.length === TIMELINE_PAGE;
  // The newest page: everything from its oldest message on. An earlier page: its own messages only.
  const since = truncated && before === undefined ? rows[0].created_at : null;
  const only = ids ?? (before !== undefined ? rows.map((r) => r.id) : undefined);
  // Counted by an RPC that checks access once (through the table, every row pays the row-level checks). Read
  // beside the messages' sources, learning and app actions below (one wait for all of them).
  const olderRead: PromiseLike<number> = truncated
    ? supabase.rpc("conversation_older_messages", { p_conversation: conversationId, p_before: rows[0].seq }).then((r) => r.data ?? 0)
    : Promise.resolve(0);
  if (rows.length === 0) return { rows, messages: [] as TimelineMessage[], olderNotLoaded: await olderRead };

  // RLS shows a source only to participants who can still read its memory. An answer has a few
  // sources: a long conversation can have more than one request returns, so they are read by pages.
  const SOURCE_COLUMNS = "message_id, position, source_type, title, excerpt, page, source_date, space_id, document_id, entry_id, chunk_id, char_start, char_end";
  /** Null when the database lacks a column asked for (a preview older than the code). */
  const sources = async (select: string) => {
    let failed = false;
    const found = await readPages((from, to) => {
      let query = supabase.from("message_sources").select(select).eq("conversation_id", conversationId);
      if (only) query = query.in("message_id", only);
      if (since) query = query.gte("created_at", since);
      return query
        .order("position")
        .order("id")
        .range(from, to)
        .then((page) => {
          if (page.error) failed = true;
          return page;
        });
    });
    return failed ? null : (found as unknown as SourceRow[]);
  };
  type SourceRow = {
    message_id: string;
    position: number;
    source_type: string;
    title: string;
    excerpt: string;
    page: number | null;
    source_date: string | null;
    space_id: string | null;
    document_id: string | null;
    entry_id: string | null;
    chunk_id: string | null;
    char_start: number | null;
    char_end: number | null;
    /** Set when the memory entry or document was deleted: the quote was removed with it. */
    removed_at?: string | null;
    /** Cendr Meeting: the meeting and passage quoted. */
    meeting_id?: string | null;
    meeting_segment_id?: string | null;
    start_ms?: number | null;
    /** The passage's time is estimated within a recorded part (exact for subtitles). */
    segment?: { approximate: boolean } | null;
    /** Why the passage was given (Consciousness 2.0); absent on a database before it. */
    why?: SourceProof["why"];
    space: { kind: SourceProof["spaceKind"]; client: { name: string } | null; team?: { name: string } | null; project?: { name: string } | null } | null;
  };
  // A database without team and project memories yet (a preview before the V1.1 migration): clients only.
  const sourcesRead = (async () =>
    (await sources(
      `${SOURCE_COLUMNS}, removed_at, why, meeting_id, meeting_segment_id, start_ms, segment:meeting_segments(approximate), space:memory_spaces(kind, client:clients(name), team:teams(name), project:projects(name))`,
    )) ??
    // A database without Cendr Meeting yet (a preview before its migration).
    (await sources(`${SOURCE_COLUMNS}, removed_at, why, space:memory_spaces(kind, client:clients(name), team:teams(name), project:projects(name))`)) ??
    (await sources(`${SOURCE_COLUMNS}, removed_at, space:memory_spaces(kind, client:clients(name), team:teams(name), project:projects(name))`)) ??
    (await sources(`${SOURCE_COLUMNS}, space:memory_spaces(kind, client:clients(name), team:teams(name), project:projects(name))`)) ??
    (await sources(`${SOURCE_COLUMNS}, space:memory_spaces(kind, client:clients(name))`)) ??
    [])();
  // What each answer taught the client's memory (participants see it, like the answer): one job per
  // answer, so a long conversation has more than one request returns.
  // Writes an answer proposed through a connected app (Mission 18): RLS shows each one to the person who
  // asked only. A database without them yet (a preview before the migration) shows none.
  const jobsRead = readPages((from, to) => {
    let query = supabase
      .from("memory_jobs")
      .select("id, message_id, status, learned, confirmed, superseded, proposed, kept_private, forgotten_at")
      .eq("conversation_id", conversationId);
    if (only) query = query.in("message_id", only);
    if (since) query = query.gte("created_at", since);
    return query.order("id").range(from, to);
  });
  const actionsRead = (() => {
    let query = supabase
      .from("chat_plugin_actions")
      .select("id, company_id, conversation_id, message_id, requester_id, connection_id, provider, capability, input, spans, status, result, error, expires_at, created_at, connection:integration_connections(account_label)")
      .eq("conversation_id", conversationId);
    if (only) query = query.in("message_id", only);
    if (since) query = query.gte("created_at", since);
    return query
      .order("created_at")
      .limit(200)
      .then((r) => (r.error ? [] : (r.data ?? [])));
  })();
  const [sourceRows, jobRows, actionRows, olderNotLoaded] = await Promise.all([sourcesRead, jobsRead, actionsRead, olderRead]);
  const sourcesByMessage = new Map<string, SourceProof[]>();
  for (const r of sourceRows ?? []) {
    const list = sourcesByMessage.get(r.message_id) ?? [];
    list.push({
      position: r.position,
      sourceType: r.source_type as SourceProof["sourceType"],
      title: r.title,
      excerpt: r.excerpt,
      page: r.page,
      sourceDate: r.source_date,
      spaceId: r.space_id,
      spaceKind: r.space?.kind ?? null,
      clientName: r.space?.client?.name ?? r.space?.team?.name ?? r.space?.project?.name ?? null,
      documentId: r.document_id,
      entryId: r.entry_id,
      chunkId: r.chunk_id,
      charStart: r.char_start,
      charEnd: r.char_end,
      ...(r.removed_at ? { removed: true } : {}),
      ...(r.meeting_id ? { meeting: { id: r.meeting_id, segmentId: r.meeting_segment_id ?? null, startMs: r.start_ms ?? null, approximate: r.segment?.approximate ?? true } } : {}),
      ...(r.why && !r.removed_at ? { why: r.why } : {}),
    });
    sourcesByMessage.set(r.message_id, list);
  }

  const learningByMessage = new Map<string, LearningState>(jobRows.map((j) => [j.message_id, toLearningState(j)]));
  const actionsByMessage = new Map<string, PluginActionView[]>();
  for (const a of actionRows) {
    const row = a as unknown as PluginActionRow & { connection: { account_label: string | null } | null };
    if (!row.message_id) continue;
    actionsByMessage.set(row.message_id,[...(actionsByMessage.get(row.message_id) ?? []), toActionView(row, row.connection?.account_label ?? null)]);
  }

  const now = Date.now();
  const messages: TimelineMessage[] = rows.map((m) => ({
    id: m.id,
    seq: m.seq,
    role: m.author_type === "assistant" ? "assistant" : "user",
    content: m.content,
    // An answer still "streaming" long after it started was interrupted (server restart): show it as stopped.
    status:
      m.status === "streaming" && now - new Date(m.created_at).getTime() > STALE_STREAM_MS
        ? "stopped"
        : (m.status as TimelineMessage["status"]),
    errorCode: m.error_code,
    createdAt: m.created_at,
    author: m.author ? { id: m.author.id, name: m.author.full_name } : null,
    model: m.provider && m.model_id ? { id: m.model_id, provider: m.provider, label: m.model_label ?? m.model_id, ...fallbackFrom(m.context_meta) } : null,
    routing: (m.routing as RoutingInfo | null) ?? null,
    omittedMessages: Number((m.context_meta as { omitted_messages?: number } | null)?.omitted_messages ?? 0),
    attachments: (m.attachments ?? []).map((a) => ({
      id: a.id,
      filename: a.filename,
      kind: a.kind as AttachmentKind,
      truncated: a.text_truncated,
      generated: a.generated,
    })),
    sources: sourcesByMessage.get(m.id) ?? [],
    maskedContent: m.masked_content,
    hideCounts: (m.hide_counts as HideCounts | null) ?? null,
    hideSpans: Array.isArray(m.hide_spans) ? (m.hide_spans as Span[]) : [],
    contextLimited: Boolean((m.context_meta as { context_limited?: boolean } | null)?.context_limited),
    suggestedColleagues: ((m.context_meta as { suggested_colleagues?: SuggestedColleague[] } | null)?.suggested_colleagues ?? []).filter(
      (c) => typeof c?.userId === "string" && typeof c?.name === "string",
    ),
    webSources: ((m.context_meta as { web_sources?: WebSource[] } | null)?.web_sources ?? []).filter(
      (w) => typeof w?.url === "string" && /^https?:\/\//i.test(w.url),
    ),
    appSources: appSourcesOf(m.context_meta),
    appActions: actionsByMessage.get(m.id) ?? [],
    agentRun: agentRunOf(m.context_meta),
    confrontation: isConfrontation(m.confrontation) ? m.confrontation : null,
    memory: isMemoryTrace((m.context_meta as { memory?: unknown } | null)?.memory) ? (m.context_meta as { memory: TimelineMessage["memory"] }).memory : null,
    learning: learningByMessage.get(m.id) ?? null,
    scheduled: scheduledBy(m.context_meta),
  }));

  return { rows, messages, olderNotLoaded };
}

/** Some messages of a conversation, for real-time updates (a colleague's message, an answer they asked for). */
export async function getTimelineMessages(conversationId: string, ids: string[]): Promise<TimelineMessage[]> {
  return (await loadTimeline(await createClient(), conversationId, { ids })).messages;
}

/**
 * "Charger les messages précédents": the TIMELINE_PAGE messages before `before` (a `seq`), as the viewer may see them
 * (RLS; in a group, never before the point they may see), and how many are still older.
 */
export async function getEarlierTimelineMessages(conversationId: string, before: number): Promise<{ messages: TimelineMessage[]; olderNotLoaded: number }> {
  const { messages, olderNotLoaded } = await loadTimeline(await createClient(), conversationId, { before });
  return { messages, olderNotLoaded };
}

/** What an answer read from connected apps (`context_meta.app_sources`); anything unexpected is dropped. */
function appSourcesOf(meta: unknown): PluginSource[] {
  const list = (meta as { app_sources?: unknown } | null)?.app_sources;
  if (!Array.isArray(list)) return [];
  return list.flatMap((s) =>
    s && typeof s === "object" && Number.isInteger((s as PluginSource).n) && typeof (s as PluginSource).title === "string" && typeof (s as PluginSource).app === "string"
      ? [{ ...(s as PluginSource), link: typeof (s as PluginSource).link === "string" && /^https:\/\//i.test((s as PluginSource).link!) ? (s as PluginSource).link : null }]
      : [],
  );
}

/** The scheduled task that posted an answer (`context_meta.workflow`, written by our server only); anything else is none. */
function scheduledBy(meta: unknown): TimelineMessage["scheduled"] {
  const w = (meta as { workflow?: { id?: unknown; name?: unknown; test?: unknown } } | null)?.workflow;
  return w && typeof w.id === "string" && typeof w.name === "string" ? { workflowId: w.id, name: w.name, test: w.test === true } : null;
}

/** The model an answer was meant for, when another stood in (failover, `context_meta.fallback_from`). */
function fallbackFrom(meta: unknown): { fallbackFrom?: { provider: ProviderId; label: string } } {
  const from = (meta as { fallback_from?: { provider?: unknown; label?: unknown } } | null)?.fallback_from;
  return from && typeof from.label === "string" && (PROVIDER_IDS as readonly unknown[]).includes(from.provider) ? { fallbackFrom: { provider: from.provider as ProviderId, label: from.label } } : {};
}

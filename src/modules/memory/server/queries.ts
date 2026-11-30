import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { myMemorySpaces, ownerNamesOf, type MemorySpace } from "./retrieval";
import { DOCUMENT_LEASE_MINUTES } from "@/modules/lifecycle/rules";

const KIND_ORDER = { company: 0, team: 1, project: 2, client: 3 } as const;

/** `clientName`: the name of the client, team or project the memory belongs to. */
export type SpaceSummary = MemorySpace & { clientName: string | null; clientArchived: boolean };

/** Memories the user can read: company first, then their team, projects and clients by name (RLS + SQL rights). */
export async function listMemorySpaces(ctx: MemberContext): Promise<SpaceSummary[]> {
  const supabase = await createClient();
  const spaces = await myMemorySpaces(supabase, ctx.active.companyId);
  const clientIds = spaces.filter((s) => s.clientId).map((s) => s.clientId!);
  const [names, { data: clients }] = await Promise.all([
    ownerNamesOf(supabase, spaces),
    clientIds.length
      ? supabase.from("clients").select("id, archived_at").in("id", clientIds)
      : Promise.resolve({ data: [] as { id: string; archived_at: string | null }[] }),
  ]);
  const archived = new Set((clients ?? []).filter((c) => c.archived_at).map((c) => c.id));
  return spaces
    .map((s) => ({ ...s, clientName: names.get(s.spaceId) ?? null, clientArchived: s.clientId ? archived.has(s.clientId) : false }))
    .sort((a, b) => (a.kind === b.kind ? (a.clientName ?? "").localeCompare(b.clientName ?? "") : KIND_ORDER[a.kind] - KIND_ORDER[b.kind]));
}

/**
 * A memory page shows at most this many entries and documents (newest first), and says how many there
 * are in all: one database request returns at most 1,000 rows, and drawing thousands of cards would not
 * help anyone (docs/ARCHITECTURE.md §A6 R2). Search and the AI use the whole memory.
 */
export const MEMORY_LIST_LIMIT = 500;

/** How many current entries and documents a memory holds (asked only when a list reached its limit). */
export async function memoryTotals(spaceId: string, which: { entries: boolean; documents: boolean }) {
  const supabase = await createClient();
  const [entries, documents] = await Promise.all([
    which.entries ? supabase.from("memory_entries").select("id", { count: "exact", head: true }).eq("space_id", spaceId).eq("status", "active") : Promise.resolve({ count: null }),
    which.documents ? supabase.from("documents").select("id", { count: "exact", head: true }).eq("space_id", spaceId) : Promise.resolve({ count: null }),
  ]);
  return { entries: entries.count ?? null, documents: documents.count ?? null };
}

export async function listEntries(spaceId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("memory_entries")
    .select(
      "id, title, content, kind, source_type, source_ref, created_at, updated_at, confidence, confirmed_at, expires_at, attributes, author:profiles!memory_entries_author_id_fkey(full_name, email), editor:profiles!memory_entries_updated_by_fkey(full_name, email)",
    )
    .eq("space_id", spaceId)
    // Current facts; replaced versions are listed as history.
    .eq("status", "active")
    .order("updated_at", { ascending: false })
    .order("id")
    .limit(MEMORY_LIST_LIMIT);
  return (data ?? []).map((e) => ({
    id: e.id,
    title: e.title,
    content: e.content,
    sourceType: e.source_type as "manual" | "chat" | "ai_suggestion" | "promotion" | "auto" | "correction" | "import",
    kind: e.kind,
    conversationId: typeof (e.source_ref as { conversation_id?: unknown })?.conversation_id === "string" ? ((e.source_ref as { conversation_id: string }).conversation_id) : null,
    createdAt: e.created_at,
    updatedAt: e.updated_at,
    author: e.author?.full_name ?? e.author?.email ?? null,
    editor: e.editor?.full_name ?? e.editor?.email ?? null,
    // Consciousness 2.0: freshness and trust, shown on the entry.
    confidence: e.confidence,
    confirmedAt: e.confirmed_at,
    expiresAt: e.expires_at,
    attributes: (e.attributes ?? {}) as { due?: string; done?: boolean },
  }));
}
export type EntryRow = Awaited<ReturnType<typeof listEntries>>[number];

export async function listDocuments(spaceId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("documents")
    .select("id, filename, status, error_code, size_bytes, page_count, chunk_count, text_truncated, created_at, processing_started_at, uploader:profiles!documents_uploaded_by_fkey(full_name, email)")
    .eq("space_id", spaceId)
    .order("created_at", { ascending: false })
    .order("id")
    .limit(MEMORY_LIST_LIMIT);
  return (data ?? []).map((d) => ({
    id: d.id,
    filename: d.filename,
    status: d.status as "processing" | "ready" | "failed",
    errorCode: d.error_code,
    sizeBytes: d.size_bytes,
    pageCount: d.page_count,
    chunkCount: d.chunk_count,
    truncated: d.text_truncated,
    createdAt: d.created_at,
    /** Still "processing" past its lease: its reading was interrupted (our maintenance reads it again). */
    readingAbandoned: d.status === "processing" && Date.now() - Date.parse(d.processing_started_at ?? d.created_at) > DOCUMENT_LEASE_MINUTES * 60_000,
    uploader: d.uploader?.full_name ?? d.uploader?.email ?? null,
  }));
}
export type DocumentRow = Awaited<ReturnType<typeof listDocuments>>[number];

/** Pending suggestions for a memory (visible to people who can write it, and to the proposer). */
export async function listSuggestions(spaceId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("memory_suggestions")
    .select("id, kind, title, content, created_at, source_space_id, proposer:profiles!memory_suggestions_proposed_by_fkey(full_name, email)")
    .eq("space_id", spaceId)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(MEMORY_LIST_LIMIT);
  return (data ?? []).map((s) => ({
    id: s.id,
    kind: s.kind as "new_entry" | "promotion",
    title: s.title,
    content: s.content,
    createdAt: s.created_at,
    proposer: s.proposer?.full_name ?? s.proposer?.email ?? null,
  }));
}
export type SuggestionRow = Awaited<ReturnType<typeof listSuggestions>>[number];

export async function getDocument(documentId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("documents")
    .select("id, space_id, company_id, filename, status, extracted_text, text_truncated, page_count, created_at, uploader:profiles!documents_uploaded_by_fkey(full_name, email)")
    .eq("id", documentId)
    .maybeSingle();
  return data;
}

/** Projects exist in this database (false on a preview before the V1.1 migration: the section is hidden). */
export async function projectsAvailable(): Promise<boolean> {
  const { error } = await (await createClient()).from("projects").select("id", { head: true }).limit(1);
  return !error;
}

// ─── For the home page's daily view (Mission 26) ────────────────────────────────────────────────

type SpaceRef = {
  kind: "company" | "client" | "team" | "project";
  client: { name: string; archived_at: string | null } | null;
  team: { name: string } | null;
  project: { name: string; archived_at: string | null } | null;
} | null;

/** A task or a deadline (Consciousness 2.0 kinds, docs/CONSCIOUSNESS.md §10.1) from a memory this person may read. */
export type MemoryTodo = {
  id: string;
  kind: "task" | "deadline";
  title: string;
  owner: string | null;
  authoredByMe: boolean;
  due: string | null;
  createdAt: string;
  spaceId: string;
  where: { kind: "company" | "client" | "team" | "project"; name: string | null };
};

/**
 * Current tasks and deadlines that may concern this person, newest first, bounded: in the memories they may read
 * (RLS on every row), not done, not of an archived client or project, written by them or naming them
 * (`firstName`, matched loosely here; the caller keeps those that really concern them, `home/rules.ts`).
 */
export async function memoryTodosFor(ctx: MemberContext, firstName: string | null, limit = 40): Promise<MemoryTodo[]> {
  const supabase = await createClient();
  // A name goes into the filter only as letters (no PostgREST syntax can come from a profile).
  const word = (firstName ?? "").normalize("NFC").replace(/[^\p{L}'-]+/gu, "").slice(0, 40);
  const filter = word.length >= 2 ? `author_id.eq.${ctx.user.id},attributes->>owner.ilike.*${word}*` : `author_id.eq.${ctx.user.id}`;
  const { data } = await supabase
    .from("memory_entries")
    .select(
      "id, kind, title, attributes, author_id, created_at, space_id, space:memory_spaces!memory_entries_space_id_company_id_fkey(kind, client:clients(name, archived_at), team:teams(name), project:projects(name, archived_at))",
    )
    .eq("company_id", ctx.active.companyId)
    .in("kind", ["task", "deadline"])
    .eq("status", "active")
    .or(filter)
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []).flatMap((e) => {
    const attributes = (e.attributes ?? {}) as { owner?: unknown; due?: unknown; date?: unknown; done?: unknown };
    if (attributes.done === true) return [];
    const space = e.space as unknown as SpaceRef;
    if (space?.client?.archived_at || space?.project?.archived_at) return [];
    const due = typeof attributes.due === "string" ? attributes.due : typeof attributes.date === "string" ? attributes.date : null;
    return [
      {
        id: e.id,
        kind: e.kind as MemoryTodo["kind"],
        title: e.title,
        owner: typeof attributes.owner === "string" && attributes.owner.trim() ? attributes.owner.trim() : null,
        authoredByMe: e.author_id === ctx.user.id,
        due,
        createdAt: e.created_at,
        spaceId: e.space_id,
        where: { kind: space?.kind ?? "company", name: space?.client?.name ?? space?.team?.name ?? space?.project?.name ?? null },
      },
    ];
  });
}

/** Documents this person added whose reading failed in the last 30 days (newest first, bounded). */
export async function myFailedDocuments(ctx: MemberContext, limit = 5) {
  const supabase = await createClient();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { data } = await supabase
    .from("documents")
    .select("id, filename, space_id, error_code, updated_at")
    .eq("company_id", ctx.active.companyId)
    .eq("uploaded_by", ctx.user.id)
    .eq("status", "failed")
    .gte("updated_at", since)
    .order("updated_at", { ascending: false })
    .limit(limit);
  return (data ?? []).map((d) => ({ id: d.id, filename: d.filename, spaceId: d.space_id, errorCode: d.error_code, at: d.updated_at }));
}

/** The documents this person added lately and that are ready (to open again from the home). */
export async function myRecentDocuments(ctx: MemberContext, limit = 4) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("documents")
    .select("id, filename, space_id, created_at")
    .eq("company_id", ctx.active.companyId)
    .eq("uploaded_by", ctx.user.id)
    .eq("status", "ready")
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []).map((d) => ({ id: d.id, filename: d.filename, spaceId: d.space_id, at: d.created_at }));
}

/**
 * What the Conscience page asks this person to decide, counted: proposals waiting for them (their own
 * contradictions and suggestions, promotions into a memory they may write — RLS decides) and requests for
 * access to a client they may grant (not their own).
 */
export async function memoryDecisionsWaiting(ctx: MemberContext): Promise<{ proposals: number; accessRequests: number }> {
  const supabase = await createClient();
  const [proposals, requests] = await Promise.all([
    supabase.from("memory_suggestions").select("id", { count: "exact", head: true }).eq("company_id", ctx.active.companyId).eq("status", "pending"),
    supabase.from("client_access_requests").select("id", { count: "exact", head: true }).eq("company_id", ctx.active.companyId).eq("status", "pending").neq("requester_id", ctx.user.id),
  ]);
  return { proposals: proposals.count ?? 0, accessRequests: requests.count ?? 0 };
}

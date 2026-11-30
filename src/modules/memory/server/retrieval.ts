import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/database.types";
import { readPages } from "@/lib/supabase/pages";
import { keywordQuery } from "../keywords";
import type { KnowledgePassage, MemoryKind } from "../types";
import { embeddingModelName } from "@/modules/providers/server/embeddings";
import { embedQuery } from "./indexer";
import { rerank } from "../rerank";

export const MAX_PASSAGES = 6;
const PASSAGE_MAX_CHARS = 1_600;

export type MemorySpace = {
  spaceId: string;
  kind: MemoryKind;
  clientId: string | null;
  teamId: string | null;
  projectId: string | null;
  /** A project done for a client: that client (its conversations use the project's memory). */
  projectClientId: string | null;
  canWrite: boolean;
  entryCount: number;
  documentCount: number;
  /** AI providers this memory must never be sent to (company rule). */
  blockedProviders: string[];
};

/**
 * Current facts only: what retrieval and the client brief give a model (`match_memory` applies the same
 * rule in SQL). A replaced fact (`superseded`) is history and an expired one is past: neither is sent to
 * a model, whatever the feature (summary, handover, promotion, workflows).
 */
export function currentFacts<Q extends { eq(column: "status", value: "active"): Q; or(filters: string): Q }>(query: Q): Q {
  return query.eq("status", "active").or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`);
}

/** The providers none of these memories may be sent to (the union of their company rules). */
export function blockedProvidersOf(spaces: readonly { blockedProviders: readonly string[] }[]): string[] {
  return [...new Set(spaces.flatMap((s) => s.blockedProviders))];
}

/**
 * Memories the signed-in user can read (and write), checked in SQL with their session. One memory per
 * client: a company with more than 1,000 clients has more rows than one request returns, so they are
 * read by pages (docs/ARCHITECTURE.md §A6 R2).
 */
export async function myMemorySpaces(supabase: UserClient, companyId: string): Promise<MemorySpace[]> {
  const data = await readPages((from, to) => supabase.rpc("my_memory_spaces", { p_company: companyId }).order("space_id").range(from, to));
  return memorySpacesFrom(data);
}

type MemorySpaceRow = Database["public"]["Functions"]["my_memory_spaces"]["Returns"][number];

/** Rows of `my_memory_spaces` (also read inside the chat screen's `chat_page_data`) as memories. */
export function memorySpacesFrom(rows: readonly MemorySpaceRow[] | Json | null | undefined): MemorySpace[] {
  return ((rows ?? []) as MemorySpaceRow[]).map((s) => ({
    spaceId: s.space_id,
    kind: s.kind,
    clientId: s.client_id,
    // Absent on a database before the V1.1 migration (team and project memories).
    teamId: s.team_id ?? null,
    projectId: s.project_id ?? null,
    projectClientId: s.project_client_id ?? null,
    canWrite: s.can_write,
    entryCount: Number(s.entry_count),
    documentCount: Number(s.document_count),
    blockedProviders: (s.blocked_providers ?? []) as string[],
  }));
}

/**
 * Which memories a conversation may draw from, among those the person can read. Always the company's
 * memory and their team's. Linked to a client: that client's memory and its projects'. Not linked: every
 * client and project memory they can read. Group conversations intersect this with the participants'.
 */
export function conversationScope(spaces: MemorySpace[], clientId: string | null): MemorySpace[] {
  return spaces.filter(
    (s) =>
      s.kind === "company" ||
      s.kind === "team" ||
      !clientId ||
      (s.kind === "client" && s.clientId === clientId) ||
      (s.kind === "project" && s.projectClientId === clientId),
  );
}

/**
 * Finds the passages to give the model. Permission filtering happens here, before any model sees
 * anything: only readable spaces are searched (first barrier) and RLS re-checks every row (second).
 */
export async function retrievePassages(
  supabase: UserClient,
  ctx: MemberContext,
  /**
   * `embeddingQuery`: the text sent to the embeddings provider (the masked question when Hide is on).
   * `restrictTo`: in a group conversation, the memories every participant may read (intersection).
   */
  options: { clientId: string | null; query: string; embeddingQuery?: string; restrictTo?: ReadonlySet<string> },
): Promise<KnowledgePassage[]> {
  const scope = conversationScope(await myMemorySpaces(supabase, ctx.active.companyId), options.clientId).filter(
    (s) => !options.restrictTo || options.restrictTo.has(s.spaceId),
  );
  return searchSpaces(supabase, ctx, scope, { query: options.query, embedding: undefined, embeddingQuery: options.embeddingQuery });
}

/** Name of what each memory of a scope belongs to (client, team or project), by memory id, to label passages. */
export async function ownerNamesOf(supabase: UserClient, scope: MemorySpace[]): Promise<Map<string, string>> {
  const ids = (key: "clientId" | "teamId" | "projectId") => [...new Set(scope.map((s) => s[key]).filter((id): id is string => Boolean(id)))];
  const [clients, teams, projects] = [ids("clientId"), ids("teamId"), ids("projectId")];
  if (!clients.length && !teams.length && !projects.length) return new Map();
  // One request (SQL `memory_owner_names`): the clients, teams and projects this person may see.
  const { data } = await supabase.rpc("memory_owner_names", { p_clients: clients, p_teams: teams, p_projects: projects });
  return ownerNamesFrom(scope, data);
}

/** Each memory's owner name from rows of `memory_owner_names` (also read inside the chat screen's `chat_page_data`). */
export function ownerNamesFrom(scope: readonly MemorySpace[], rows: Json | null | undefined): Map<string, string> {
  const byId = new Map(((rows ?? []) as { id: string; name: string }[]).map((r) => [r.id, r.name]));
  const names = new Map<string, string>();
  for (const s of scope) {
    const name = byId.get(s.clientId ?? s.teamId ?? s.projectId ?? "");
    if (name) names.set(s.spaceId, name);
  }
  return names;
}

/** Candidates read for the rerank: a few times what is kept (MAX_PASSAGES), within the database's cap of 50. */
export const RERANK_POOL = 3;

/**
 * Hybrid search (meaning + exact words, words matched by prefix) inside the given spaces, current facts
 * only, then the deterministic rerank (`rerank.ts`: no model call). `embedding`: a vector already computed
 * for this question (undefined: computed here; null: words only). `names`: the owners' names when the
 * caller already read them. `rerank: false` keeps the database's order (the measured baseline).
 */
export async function searchSpaces(
  supabase: UserClient,
  ctx: MemberContext,
  scope: MemorySpace[],
  options: {
    query: string;
    embeddingQuery?: string;
    embedding?: string | null;
    excludeIds?: ReadonlySet<string>;
    limit?: number;
    names?: Map<string, string>;
    rerank?: boolean;
  },
): Promise<KnowledgePassage[]> {
  const query = options.query.trim();
  if (!query || scope.length === 0) return [];
  const ids = scope.map((s) => s.spaceId);
  // Nothing to search (the counts come with the readable memories): no embedding call, no cost, no query.
  if (scope.every((s) => s.entryCount === 0 && s.documentCount === 0)) return [];

  const embedding = options.embedding !== undefined ? options.embedding : await embedQuery(supabase, ctx, options.embeddingQuery?.trim() || query);
  const limit = options.limit ?? MAX_PASSAGES;
  const exclude = options.excludeIds?.size ?? 0;
  const [{ data }, ownerNames] = await Promise.all([
    supabase.rpc("match_memory", {
      p_space_ids: ids,
      p_keywords: keywordQuery(query),
      p_embedding: embedding ?? undefined,
      p_embedding_model: embeddingModelName(),
      p_limit: Math.min(50, limit * (options.rerank === false ? 1 : RERANK_POOL) + exclude),
      p_prefix: true,
    }),
    options.names ? Promise.resolve(options.names) : ownerNamesOf(supabase, scope),
  ]);
  // Rows of a memory outside the scope never get through (RLS already re-checked each one).
  const rows = (data ?? []).filter((r) => ids.includes(r.space_id) && !options.excludeIds?.has(r.id));
  if (rows.length === 0) return [];

  const spaceById = new Map(scope.map((s) => [s.spaceId, s]));
  const ranked = rerank(
    rows.map((r) => ({
      id: r.id,
      // `match_memory` returns memory rows only (a meeting's passages never come through here).
      sourceType: r.source_type as "document_chunk" | "memory_entry",
      documentId: r.document_id,
      title: r.title,
      content: r.content,
      score: Number(r.score ?? 0),
      // Absent on a database before the Consciousness 2.0 migration: neutral.
      meaningRank: r.meaning_rank ?? null,
      wordsRank: r.words_rank ?? null,
      similarity: r.similarity ?? null,
      kind: r.kind ?? null,
      confidence: r.confidence ?? null,
      origin: r.origin ?? (r.source_type === "document_chunk" ? "document" : null),
      freshAt: r.fresh_at ?? r.source_date ?? null,
      validUntil: r.valid_until ?? null,
    })),
    query,
    { limit, enabled: options.rerank !== false },
  );
  const byId = new Map(rows.map((r) => [r.id, r]));

  return ranked.map(({ candidate, why }, i) => {
    const r = byId.get(candidate.id)!;
    const space = spaceById.get(r.space_id)!;
    return {
      position: i + 1,
      sourceType: r.source_type as KnowledgePassage["sourceType"],
      id: r.id,
      documentId: r.document_id,
      spaceId: r.space_id,
      spaceKind: space.kind,
      clientName: ownerNames.get(space.spaceId) ?? null,
      title: r.title,
      content: r.content.length > PASSAGE_MAX_CHARS ? `${r.content.slice(0, PASSAGE_MAX_CHARS)}…` : r.content,
      page: r.page,
      charStart: r.char_start,
      charEnd: r.char_end,
      sourceDate: r.source_date,
      reason: "search" as const,
      ...(r.kind && r.kind !== "note" ? { kind: r.kind } : {}),
      subjectKey: r.subject_key ?? null,
      why,
    };
  });
}

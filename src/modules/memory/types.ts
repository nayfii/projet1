import type { PassageWhy } from "./rerank";

export type { PassageWhy };

/** The five levels of Consciousness are personal notes (separate) plus these four kinds of memory. */
export type MemoryKind = "company" | "client" | "team" | "project";

/** A passage found in memory and given to the model, numbered [S1], [S2]… in the prompt. */
export type KnowledgePassage = {
  position: number;
  sourceType: "document_chunk" | "memory_entry" | "meeting_segment";
  id: string;
  documentId: string | null;
  /** The memory it comes from (null for a meeting's transcript, which is not a memory). */
  spaceId: string | null;
  spaceKind: MemoryKind | null;
  /** Name of what the memory belongs to: the client, team or project (null for the company's memory). */
  clientName: string | null;
  title: string;
  content: string;
  page: number | null;
  charStart: number | null;
  charEnd: number | null;
  sourceDate: string | null;
  /** Context Gateway: why it was given ("brief": a key fact of the client, always given; "search": found for the question). */
  reason?: "brief" | "search";
  /** Memory entries: what kind of fact it is (decision, commitment…). */
  kind?: string;
  /** Another current fact says something different about the same subject: the model must not pick one silently. */
  conflict?: boolean;
  /** A key fact that recently replaced an earlier value: the model says the value changed, not that it was wrong. */
  replaced?: { content: string; on: string };
  /** Cendr Meeting: a passage of a meeting's transcript (or its report: no segment), where it is said. */
  meeting?: MeetingSourceRef;
  /** Why it was given (how it matched, the question's words in it, freshness, confidence): kept with Source Proof. */
  why?: PassageWhy;
  /** Memory entries: their subject key (conflicts are flagged on it). */
  subjectKey?: string | null;
};

/** Where a quote of a meeting sits: the meeting, the transcript's passage (null: its report), its time. */
export type MeetingSourceRef = { id: string; segmentId: string | null; startMs: number | null; approximate: boolean };

/** Source Proof shown under an answer: the exact passage the answer cited, and where it comes from. */
export type SourceProof = {
  position: number;
  sourceType: "document_chunk" | "memory_entry" | "meeting_segment";
  title: string;
  excerpt: string;
  page: number | null;
  sourceDate: string | null;
  spaceId: string | null;
  spaceKind: MemoryKind | null;
  /** Name of the client, team or project the memory belongs to (null for the company's memory). */
  clientName: string | null;
  documentId: string | null;
  entryId: string | null;
  chunkId?: string | null;
  charStart: number | null;
  charEnd: number | null;
  /**
   * The memory entry or document was deleted after the answer: its quote was removed with it
   * (docs/CONSCIOUSNESS.md §4b). Title and excerpt are then empty.
   */
  removed?: boolean;
  /** A meeting's transcript or report (Cendr Meeting): opens the meeting at that passage. */
  meeting?: MeetingSourceRef | null;
  /** Why it was given to the model (Consciousness 2.0); absent on answers older than it. */
  why?: PassageWhy | null;
};

/** Context Gateway trace, saved on the answer: exactly what memory the model received (ids only). */
export type MemoryTrace = {
  /** What the model received: t = entry or document passage, s = memory, r = why. */
  used: { t: "e" | "d"; id: string; s: string; r: "brief" | "search"; v?: "meaning" | "words" | "both" }[];
  /** The person's own recent messages given while their learning was not done yet. */
  recent: number;
  /** Time spent waiting for a learning in progress (ms). */
  waitedMs: number;
  /** Learnings still running when the answer started (their facts may be missing). */
  pending: number;
  /** Memories kept away from this provider by a company rule. */
  /** Left out (provider rules). Never the name: others may join the conversation without knowing that client exists. */
  blocked: { spaceId: string; kind: MemoryKind }[];
  /** Time the whole retrieval took (ms). */
  ms: number;
};

/** The learning of one answer (Cendr Consciousness), as stored: shown under the answer, never invented. */
export type LearningState = {
  jobId: string;
  status: "queued" | "running" | "done" | "skipped" | "failed";
  learned: number;
  confirmed: number;
  superseded: number;
  proposed: number;
  keptPrivate: number;
  forgotten: boolean;
};

export function toLearningState(row: {
  id: string;
  status: string;
  learned: number;
  confirmed: number;
  superseded: number;
  proposed: number;
  kept_private: number;
  forgotten_at: string | null;
}): LearningState {
  return {
    jobId: row.id,
    status: row.status as LearningState["status"],
    learned: row.learned,
    confirmed: row.confirmed,
    superseded: row.superseded,
    proposed: row.proposed,
    keptPrivate: row.kept_private,
    forgotten: row.forgotten_at !== null,
  };
}

export function isMemoryTrace(value: unknown): value is MemoryTrace {
  const v = value as MemoryTrace | null;
  return Boolean(v && Array.isArray(v.used) && typeof v.recent === "number" && Array.isArray(v.blocked));
}

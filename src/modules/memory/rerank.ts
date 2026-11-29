import { fold } from "./compare";
import { freshness } from "./freshness";
import { keywordTerms, searchStem } from "./keywords";

/**
 * The deterministic rerank of Consciousness 2.0 (Mission 13, docs/CONSCIOUSNESS.md §10). The database
 * finds candidates by meaning and by exact words (`match_memory`, reciprocal-rank fusion) inside the
 * memories the person may read; this orders them, without any model call, by what can be explained:
 *
 * - the fused rank (how well both searches placed it), normalised;
 * - coverage: the share of the question's significant words found in the passage;
 * - freshness: an entry not changed nor confirmed for longer than its kind allows weighs less;
 * - trust: a fact learned automatically with a low confidence weighs less (a person's entry does not);
 * - variety: at most a few passages of one document, so one long file does not push out everything else.
 *
 * Every passage keeps the reasons it was given (`PassageWhy`), shown in Source Proof. It only reorders
 * what permission filtering already allowed: it can never add a passage.
 */

export type RankCandidate = {
  id: string;
  sourceType: "document_chunk" | "memory_entry";
  documentId: string | null;
  title: string;
  content: string;
  /** Fused score from the database (higher is better). */
  score: number;
  meaningRank: number | null;
  wordsRank: number | null;
  similarity: number | null;
  kind: string | null;
  confidence: number | null;
  /** An entry's source type ("manual", "auto", "import"…) or "document". */
  origin: string | null;
  freshAt: string | null;
  validUntil: string | null;
};

/** Why a passage was given to the model: shown under the answer (Source Proof). No ids, no secrets. */
export type PassageWhy = {
  /** brief: a key fact of the client, always given; otherwise how the search found it. */
  via: "brief" | "meaning" | "words" | "both";
  /** The question's words found in the passage (at most 6). */
  terms: string[];
  /** Last change or confirmation of an entry; a document's upload. */
  freshAt: string | null;
  /** Not changed nor confirmed for longer than its kind allows. */
  stale: boolean;
  validUntil: string | null;
  /** A fact learned automatically: its confidence (0–1). Null when a person wrote it, or for a document. */
  confidence: number | null;
  origin: "person" | "learned" | "document" | "import" | "workflow";
};

export const RERANK_WEIGHTS = { rank: 0.65, coverage: 0.35, stale: 0.15, lowConfidence: 0.3 } as const;
/** Passages of one document kept at most among the results (more only if nothing else is left). */
export const PER_DOCUMENT = 3;

export function originOf(origin: string | null): PassageWhy["origin"] {
  if (origin === "document") return "document";
  if (origin === "auto") return "learned";
  if (origin === "import") return "import";
  if (origin === "workflow") return "workflow";
  return "person";
}

/** The question's words found in a text, by the same prefix rule as the database's word search. */
export function matchedTerms(terms: string[], text: string): string[] {
  const words = new Set(fold(text).split(/[^a-z0-9]+/).filter(Boolean));
  const found: string[] = [];
  for (const term of terms) {
    const stem = searchStem(term);
    const hit = /^\d+$/.test(stem) ? words.has(stem) : [...words].some((w) => w.startsWith(stem));
    if (hit) found.push(term);
  }
  return found;
}

/** The question's own spelling of each significant word ("prevoit" → "prévoit"), to show it as typed. */
export function spelledAsTyped(query: string): Map<string, string> {
  const shown = new Map<string, string>();
  for (const word of query.split(/[^\p{L}\p{N}]+/u)) {
    const folded = fold(word);
    if (folded && !shown.has(folded)) shown.set(folded, word.toLowerCase());
  }
  return shown;
}

export function whyOf(c: RankCandidate, terms: string[], now: Date, shown: Map<string, string> = new Map()): PassageWhy {
  const matched = c.wordsRank !== null ? matchedTerms(terms, `${c.title} ${c.content}`).map((t) => shown.get(t) ?? t) : [];
  const via = c.meaningRank !== null && c.wordsRank !== null ? "both" : c.wordsRank !== null ? "words" : "meaning";
  const fresh =
    c.sourceType === "memory_entry" && c.freshAt ? freshness({ kind: c.kind, updatedAt: c.freshAt, expiresAt: c.validUntil }, now) : null;
  const origin = originOf(c.origin);
  return {
    via,
    terms: matched.slice(0, 6),
    freshAt: c.freshAt,
    stale: fresh?.stale ?? false,
    validUntil: c.validUntil,
    confidence: origin === "learned" && c.confidence !== null ? Math.round(c.confidence * 100) / 100 : null,
    origin,
  };
}

export type Ranked = { candidate: RankCandidate; why: PassageWhy; score: number };

/**
 * Orders the candidates and keeps `limit`. `enabled: false` keeps the database's order (the measured
 * baseline), with the same reasons.
 */
export function rerank(candidates: RankCandidate[], query: string, options: { limit: number; now?: Date; enabled?: boolean }): Ranked[] {
  const now = options.now ?? new Date();
  const terms = keywordTerms(query);
  const shown = spelledAsTyped(query);
  const top = Math.max(...candidates.map((c) => c.score), 0) || 1;
  const scored = candidates.map((candidate, index) => {
    const why = whyOf(candidate, terms, now, shown);
    const coverage = terms.length ? matchedTerms(terms, `${candidate.title} ${candidate.content}`).length / terms.length : 0;
    const lowConfidence = why.confidence !== null && why.confidence < 0.7 ? (0.7 - why.confidence) * RERANK_WEIGHTS.lowConfidence : 0;
    const score = RERANK_WEIGHTS.rank * (candidate.score / top) + RERANK_WEIGHTS.coverage * coverage - (why.stale ? RERANK_WEIGHTS.stale : 0) - lowConfidence;
    return { candidate, why, score, index };
  });
  if (options.enabled === false) return scored.slice(0, options.limit).map(({ candidate, why, score }) => ({ candidate, why, score }));
  // Higher score first; on a tie the fresher, then the database's order.
  scored.sort((a, b) => b.score - a.score || (b.candidate.freshAt ?? "").localeCompare(a.candidate.freshAt ?? "") || a.index - b.index);
  const kept: typeof scored = [];
  const overflow: typeof scored = [];
  const perDocument = new Map<string, number>();
  for (const s of scored) {
    const doc = s.candidate.documentId;
    const n = doc ? (perDocument.get(doc) ?? 0) : 0;
    if (doc && n >= PER_DOCUMENT) {
      overflow.push(s);
      continue;
    }
    if (doc) perDocument.set(doc, n + 1);
    kept.push(s);
  }
  return [...kept, ...overflow].slice(0, options.limit).map(({ candidate, why, score }) => ({ candidate, why, score }));
}

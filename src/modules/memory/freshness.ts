/**
 * Freshness of a memory entry (Consciousness 2.0, docs/CONSCIOUSNESS.md §10): deterministic rules shared by
 * the Control Center (SQL `memory_is_stale` receives these thresholds), the rerank and the interface.
 *
 * - "Fresh at" = the last time the entry's text changed or a person (or the learning) confirmed it.
 * - A kind listed here goes stale after that many days without change or confirmation; a kind left out
 *   never does (a decision, a deadline or a note is dated: it does not become doubtful with time).
 * - A task past its due date and not done is "overdue": a person is asked whether it was done.
 * - An entry past its "valid until" date is expired: history, never given to a model.
 */

export const STALE_AFTER_DAYS = {
  fact: 180,
  contact: 365,
  preference: 365,
  procedure: 365,
  commitment: 120,
  task: 90,
} as const satisfies Partial<Record<string, number>>;

const DAY = 24 * 3600_000;

export type FreshnessInput = {
  kind: string | null;
  updatedAt: string;
  confirmedAt?: string | null;
  expiresAt?: string | null;
  attributes?: { due?: unknown; done?: unknown } | null;
};

export type Freshness = {
  /** Last change or confirmation. */
  freshAt: string;
  /** Not changed nor confirmed for longer than its kind allows. */
  stale: boolean;
  /** A task past its due date, not done. */
  overdue: boolean;
  /** Past its "valid until" date. */
  expired: boolean;
  /** Whole days since `freshAt`. */
  ageDays: number;
};

export function freshAt(input: Pick<FreshnessInput, "updatedAt" | "confirmedAt">): string {
  return input.confirmedAt && input.confirmedAt > input.updatedAt ? input.confirmedAt : input.updatedAt;
}

export function freshness(input: FreshnessInput, now: Date = new Date()): Freshness {
  const at = freshAt(input);
  const ageMs = Math.max(0, now.getTime() - Date.parse(at));
  const ageDays = Math.floor(ageMs / DAY);
  const limit = input.kind ? (STALE_AFTER_DAYS as Record<string, number>)[input.kind] : undefined;
  const expired = Boolean(input.expiresAt && Date.parse(input.expiresAt) <= now.getTime());
  const due = typeof input.attributes?.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.attributes.due) ? input.attributes.due : null;
  const done = input.attributes?.done === true || input.attributes?.done === "true";
  const today = now.toISOString().slice(0, 10);
  // Confirmed within the last day: the person just said it is still open.
  const overdue = input.kind === "task" && !done && due !== null && due < today && now.getTime() - Date.parse(input.confirmedAt ?? input.updatedAt) > DAY;
  // Same rule as SQL `memory_is_stale`: older than the limit, to the millisecond.
  return { freshAt: at, stale: !expired && (overdue || (limit !== undefined && ageMs > limit * DAY)), overdue: !expired && overdue, expired, ageDays };
}

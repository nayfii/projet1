/**
 * The data lifecycle rules our clock applies (Mission 07; docs/COMPLIANCE.md §11). Only rules already
 * decided are applied; the durations still to decide with the founder and a lawyer have no job yet
 * (listed in docs/COMPLIANCE.md §11 and docs/DEPENDENCIES_AND_BLOCKERS.md).
 */

/**
 * A document still "processing" this long after its reading started was abandoned: the upload route's
 * reading runs in the same function (`maxDuration` 300 s), so it cannot still be running.
 */
export const DOCUMENT_LEASE_MINUTES = 10;
/** Same for an answer still "streaming": the chat route stops at 300 s. */
export const INTERRUPTED_ANSWER_MINUTES = 10;
/** Rows one sweep touches at most per call (the clock comes back every few minutes). */
export const SWEEP_BATCH = 500;

/**
 * Consciousness maintenance (Mission 12). Entries compared with their neighbours per pass; how close in
 * meaning two entries must be to be compared for a duplicate or a contradiction (cosine of the vectors).
 */
export const MEMORY_SCAN_BATCH = 100;
export const MEMORY_FLAG_SIMILARITY = 0.9;
/**
 * Re-indexing with the configured embeddings model: rows per batch (entries and passages each), batches
 * per pass (30 s at most), and the pause after a provider failure (no call again and again meanwhile).
 */
export const MEMORY_REINDEX_BATCH = 96;
export const MEMORY_REINDEX_ROUNDS = 3;
export const MEMORY_REINDEX_PAUSE_MINUTES = 60;

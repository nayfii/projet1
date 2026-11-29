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

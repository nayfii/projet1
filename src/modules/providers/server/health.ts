import "server-only";
import { CIRCUIT, CircuitBreaker, healthView, isOutage, type ModelHealth, type ModelHealthRow } from "../health";
import { readModelHealthRows } from "./catalog-store";

/**
 * This server's view of model health (Mission 09; pure rules in `providers/health.ts`). The engine reports
 * every call's outcome (`recordCallOutcome`); `modelHealth()` answers at once from memory — this server's
 * circuits and the database's recent counts read in the background at most every `HEALTH_REFRESH_MS` — so a
 * turn never waits for it. Metadata only (model ids, counts, times).
 */

/** How old the database's counts may be before they are read again (in the background). */
export const HEALTH_REFRESH_MS = 30_000;
/** The window of the database's counts. */
export const HEALTH_WINDOW_MINUTES = 15;

const circuit = new CircuitBreaker(CIRCUIT);
let rows: ModelHealthRow[] = [];
let readAt = 0;
let reading: Promise<void> | null = null;

/** One call's outcome: an outage (another model might have answered) or a success. Other errors say nothing. */
export function recordCallOutcome(modelId: string, outcome: { ok: true } | { ok: false; code: string | null }): void {
  if (outcome.ok) circuit.record(modelId, true);
  else if (isOutage(outcome.code)) circuit.record(modelId, false);
}

/** The engine asks before a call: open → skip this model if another can answer. Hands out the half-open trial. */
export function circuitOpen(modelId: string): boolean {
  return circuit.isOpen(modelId);
}

/** The router's view now (never waits); refreshes the database's counts in the background when stale. */
export function modelHealth(now = Date.now()): ModelHealth {
  if (now - readAt > HEALTH_REFRESH_MS && !reading) void refreshModelHealth();
  const views = healthView(rows, (id) => circuit.peek(id, now), now);
  // A model whose circuit opened here before the database's counts show it.
  for (const id of circuit.openKeys(now)) if (!views.has(id)) views.set(id, { down: true, outageRate: null, firstTokenMs: null });
  return views;
}

/** Reads the database's recent counts now (also used by tests). Failures keep the previous counts. */
export function refreshModelHealth(): Promise<void> {
  if (reading) return reading;
  reading = (async () => {
    try {
      rows = await readModelHealthRows(HEALTH_WINDOW_MINUTES);
    } catch {
      // A database without the function yet, or no server key (unit tests): the circuits alone decide.
    } finally {
      readAt = Date.now();
      reading = null;
    }
  })();
  return reading;
}

/** Tests only: forget the circuits and the counts. */
export function resetModelHealth(): void {
  circuit.reset();
  rows = [];
  readAt = 0;
}

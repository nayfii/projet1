import type { ProviderErrorCode } from "./types";

/**
 * Model health (Mission 09, Model Gateway): is a model answering right now, and how fast. Two signals:
 *
 * - a **circuit** per model, in this server's memory: after `CIRCUIT.failures` outages within `CIRCUIT.windowMs`
 *   with no success since, the model is skipped for `CIRCUIT.openMs`; then one request may try again
 *   ("half-open"): a success closes it, a failure opens it again. Immediate, but each server instance has its own;
 * - the **observed** latency and error rate of each model over the last minutes, counted from `usage_events`
 *   by the database for every server (`model_health_snapshot`, read in the background every
 *   `HEALTH_REFRESH_MS` by `providers/server/health.ts`, never on a turn's path).
 *
 * Auto skips a model that is down and prefers one that answers faster when speed is what it looks for
 * (`router.ts`); the engine fails over when a call ends with an outage before its first character
 * (`call-model.ts`). Pure: no I/O here.
 */

/** Errors that say the provider cannot serve the request now (another model may): the engine fails over on these. */
export const OUTAGE_CODES: ReadonlySet<ProviderErrorCode | "timeout"> = new Set(["unavailable", "rate_limited", "provider_quota", "auth_failed", "model_not_found", "missing_key", "timeout"]);

export function isOutage(code: string | null | undefined): boolean {
  return Boolean(code) && OUTAGE_CODES.has(code as ProviderErrorCode);
}

export const CIRCUIT = { failures: 3, windowMs: 120_000, openMs: 60_000 } as const;

/** One model in the database's recent counts (`model_health_snapshot`). */
export type ModelHealthRow = {
  model_id: string;
  provider: string;
  requests: number;
  ok: number;
  outages: number;
  first_token_p50_ms: number | null;
  last_ok_at: string | null;
  last_outage_at: string | null;
};

/** What the router knows about a model. */
export type ModelHealthView = {
  /** Skip it if another model can answer (circuit open here, or recent outages everywhere). */
  down: boolean;
  /** Share of recent requests that hit an outage (null: too few requests to say). */
  outageRate: number | null;
  /** Median time to the first character, recently (null: unknown). */
  firstTokenMs: number | null;
};

export type ModelHealth = ReadonlyMap<string, ModelHealthView>;

/** At least this many recent requests before a rate means something. */
export const HEALTH_MIN_REQUESTS = 4;
/** Recent outages count as "down" when the latest is this fresh and no success came after it. */
const DOWN_FRESH_MS = 5 * 60_000;

export class CircuitBreaker {
  private readonly failures = new Map<string, number[]>();
  private readonly openUntil = new Map<string, number>();
  private readonly trial = new Set<string>();

  constructor(private readonly config: { failures: number; windowMs: number; openMs: number } = CIRCUIT) {}

  /** The outcome of one call of `key` (a model id). */
  record(key: string, ok: boolean, now = Date.now()): void {
    this.trial.delete(key);
    if (ok) {
      this.failures.delete(key);
      this.openUntil.delete(key);
      return;
    }
    const recent = (this.failures.get(key) ?? []).filter((t) => now - t < this.config.windowMs);
    recent.push(now);
    this.failures.set(key, recent);
    if (recent.length >= this.config.failures) this.openUntil.set(key, now + this.config.openMs);
  }

  /** Open: skip it. Once the pause is over, one caller gets a trial (half-open) and the others still skip it. */
  isOpen(key: string, now = Date.now()): boolean {
    const until = this.openUntil.get(key);
    if (until === undefined) return false;
    if (now < until) return true;
    if (this.trial.has(key)) return true;
    this.trial.add(key);
    return false;
  }

  /** Read-only: open now (for health views; does not hand out the half-open trial). */
  peek(key: string, now = Date.now()): boolean {
    const until = this.openUntil.get(key);
    return until !== undefined && (now < until || this.trial.has(key));
  }

  /** Models whose circuit is open now. */
  openKeys(now = Date.now()): string[] {
    return [...this.openUntil.keys()].filter((key) => this.peek(key, now));
  }

  reset(): void {
    this.failures.clear();
    this.openUntil.clear();
    this.trial.clear();
  }
}

/** The router's view: the database's recent counts and this server's circuits, combined. */
export function healthView(rows: readonly ModelHealthRow[], open: (modelId: string) => boolean, now = Date.now()): Map<string, ModelHealthView> {
  const views = new Map<string, ModelHealthView>();
  for (const r of rows) {
    const requests = Number(r.requests) || 0;
    const outages = Number(r.outages) || 0;
    const lastOutage = r.last_outage_at ? Date.parse(r.last_outage_at) : 0;
    const lastOk = r.last_ok_at ? Date.parse(r.last_ok_at) : 0;
    const recentlyDown = outages >= CIRCUIT.failures && lastOutage > lastOk && now - lastOutage < DOWN_FRESH_MS;
    views.set(r.model_id, {
      down: recentlyDown || open(r.model_id),
      outageRate: requests >= HEALTH_MIN_REQUESTS ? outages / requests : null,
      firstTokenMs: r.first_token_p50_ms === null || r.first_token_p50_ms === undefined ? null : Number(r.first_token_p50_ms),
    });
  }
  return views;
}

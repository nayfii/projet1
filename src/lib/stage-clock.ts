/**
 * Durations of the named stages of one piece of work (a chat turn: docs/OBSERVABILITY.md "Stage timings").
 * Stages are consecutive: closing one starts the next, so the durations add up to the total. A stage closed
 * twice adds up (work that comes back to it). Points are moments measured from the start (time to first
 * token). Numbers only, never content: safe for logs and for our console.
 */
export type StageTimings = Record<string, number>;

export type StageClock = {
  /** Closes the stage running since the previous close (or the start) and names it. */
  end(stage: string): void;
  /** Records a moment, measured from the start (once: the first call wins). */
  point(name: string): void;
  /** Milliseconds since the start. */
  elapsed(): number;
  /** Every stage and point so far, in whole milliseconds, with `total` (start → now). */
  snapshot(): StageTimings;
};

export function startStageClock(now: () => number = () => performance.now()): StageClock {
  const origin = now();
  let last = origin;
  const stages = new Map<string, number>();
  const points = new Map<string, number>();
  return {
    end(stage) {
      const at = now();
      stages.set(stage, (stages.get(stage) ?? 0) + (at - last));
      last = at;
    },
    point(name) {
      if (!points.has(name)) points.set(name, now() - origin);
    },
    elapsed: () => now() - origin,
    snapshot() {
      const out: StageTimings = {};
      for (const [name, ms] of stages) out[name] = Math.max(0, Math.round(ms));
      for (const [name, ms] of points) out[name] = Math.max(0, Math.round(ms));
      out.total = Math.max(0, Math.round(now() - origin));
      return out;
    },
  };
}

/** `{ scope: 12 }` → `{ scope_ms: 12 }`: the log line's field names (docs/OBSERVABILITY.md). */
export function stageFields(timings: StageTimings): Record<string, number> {
  return Object.fromEntries(Object.entries(timings).map(([name, ms]) => [`${name}_ms`, ms]));
}

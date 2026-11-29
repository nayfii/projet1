/**
 * Heavy drawing (a diagram's layout, code highlighting) waits until the browser is idle, so that it never competes with
 * the person typing, a conversation opening or an answer streaming (docs/PERFORMANCE_BASELINE.md §5: conversations'
 * TBT). `timeout`: at the latest, even on a busy page. Returns a way to cancel it.
 */
export function whenIdle(run: () => void, timeout = 1_500): () => void {
  if (typeof window === "undefined") return () => undefined;
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(run, { timeout });
    return () => window.cancelIdleCallback(id);
  }
  // Browsers without idle callbacks (Safari): after the current frame and what it queued.
  const id = window.setTimeout(run, 50);
  return () => window.clearTimeout(id);
}

/** A small cache of what was drawn, by its text: drawing the same block again is instant (`limit` entries, oldest dropped). */
export function memo<V>(limit: number) {
  const values = new Map<string, V>();
  return {
    get: (key: string) => values.get(key),
    has: (key: string) => values.has(key),
    set(key: string, value: V) {
      values.delete(key);
      values.set(key, value);
      if (values.size > limit) values.delete(values.keys().next().value!);
      return value;
    },
  };
}

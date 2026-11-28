/**
 * The editor's autosave of the draft: one save at a time, always the latest version, nothing saved
 * twice. `flush` resolves once everything asked so far is saved — Test and Play wait for it, so they
 * never run a draft older than what the person sees. A save refused because the draft changed
 * elsewhere ("conflict") stops the autosave: the person reloads, nothing is overwritten.
 */

export type SaveOutcome = "ok" | "conflict" | "error";
export type SaveState = "saved" | "saving" | "error" | "conflict";

export function createDraftSaver<T>(options: { initial: T; save: (value: T) => Promise<SaveOutcome>; onState?: (state: SaveState) => void; key?: (value: T) => string }) {
  const key = options.key ?? ((value: T) => JSON.stringify(value));
  let saved = key(options.initial);
  let pending: T | null = null;
  let blocked = false;
  let failed = false;
  let tail: Promise<boolean> = Promise.resolve(true);

  const drain = async (): Promise<boolean> => {
    while (pending !== null && !blocked) {
      const value = pending;
      pending = null;
      const k = key(value);
      if (k === saved) continue;
      options.onState?.("saving");
      const outcome = await options.save(value).catch((): SaveOutcome => "error");
      if (outcome === "ok") {
        saved = k;
        failed = false;
        continue;
      }
      if (outcome === "conflict") blocked = true;
      else {
        failed = true;
        // Kept for the next try, unless something newer came meanwhile.
        pending ??= value;
      }
      options.onState?.(outcome);
      return false;
    }
    if (blocked) return false;
    if (!failed) options.onState?.("saved");
    return !failed;
  };

  return {
    /** The latest version to save (saved at the next flush). */
    set(value: T) {
      pending = value;
    },
    /** Saves what is pending, after the save in flight (if any). */
    flush(): Promise<boolean> {
      failed = false;
      tail = tail.then(drain, drain);
      return tail;
    },
    /** No more saves (the workflow was deleted). */
    stop() {
      blocked = true;
      pending = null;
    },
    /** Whether something is not saved yet. */
    dirty(): boolean {
      return pending !== null && key(pending) !== saved;
    },
  };
}

/**
 * The sending queue of a meeting's recorded parts (docs/MEETINGS.md "Nothing lost"). Pure logic with
 * its storage and its sender given from outside, so the same code runs in the browser (IndexedDB, our
 * parts route) and in the tests (memory, a network that drops).
 *
 * Rules:
 * - a part leaves the queue only once our server has acknowledged it (a part sent again is acknowledged
 *   as it is: the server keeps one copy per number);
 * - parts go one at a time, oldest first; a part that cannot be sent now (network down, server busy,
 *   too many requests) waits and is tried again — sooner when the browser says the network is back —
 *   and the parts after it wait with it, so the order is kept;
 * - a part the server refuses for good (the meeting was ended elsewhere, a broken file) is set aside
 *   with its reason, never sent in a loop.
 */

export type StoredPart = { seq: number; durationMs: number; blob: Blob };

export type QueueStore = {
  /** Parts waiting to be sent, any order. */
  pending(): Promise<StoredPart[]>;
  /** The server has it: removed for good. */
  remove(seq: number): Promise<void>;
};

export type SendOutcome = { ok: true } | { ok: false; retry: true; afterMs?: number } | { ok: false; retry: false; code: string };
export type Sender = (part: StoredPart) => Promise<SendOutcome>;

export type QueueState = {
  /** Parts still to send (this device). */
  pending: number;
  /** Parts acknowledged by the server since the queue started. */
  sent: number;
  /** The last try failed for a reason that may pass (the network): waiting to try again. */
  waiting: boolean;
  /** Parts the server refused for good, with the first reason. */
  refused: number;
  refusal: string | null;
};

/** Waits between tries after a failure: 1 s, 2 s, 4 s… up to 30 s (sooner when the network comes back). */
export const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000] as const;

export function backoffDelay(failures: number, afterMs?: number): number {
  const base = BACKOFF_MS[Math.min(Math.max(failures - 1, 0), BACKOFF_MS.length - 1)];
  return Math.max(base, afterMs ?? 0);
}

export class UploadQueue {
  private draining: Promise<void> | null = null;
  private failures = 0;
  private wake: (() => void) | null = null;
  private stopped = false;
  private readonly skipped = new Set<number>();
  state: QueueState = { pending: 0, sent: 0, waiting: false, refused: 0, refusal: null };

  constructor(
    private readonly store: QueueStore,
    private readonly send: Sender,
    private readonly options: {
      onChange?: (state: QueueState) => void;
      /** How a wait is made (tests pass a fast clock). */
      sleep?: (ms: number, wake: (resume: () => void) => void) => Promise<void>;
    } = {},
  ) {}

  /** Starts sending (or keeps going); resolves when nothing is left that can be sent now. */
  kick(): Promise<void> {
    this.wake?.();
    if (!this.draining) {
      this.draining = this.drain().finally(() => {
        this.draining = null;
      });
    }
    return this.draining;
  }

  /** The network is back (the browser's `online` event): the wait ends at once. */
  online(): void {
    this.failures = 0;
    this.wake?.();
    void this.kick();
  }

  /** The page is leaving: no new try is started (what is stored stays for the next visit). */
  stop(): void {
    this.stopped = true;
    this.wake?.();
  }

  /** Resolves once every part stored has been acknowledged (or refused for good). */
  async idle(): Promise<void> {
    for (;;) {
      await this.kick();
      const left = (await this.store.pending()).filter((p) => !this.skipped.has(p.seq));
      if (left.length === 0 || this.stopped) return;
    }
  }

  private update(patch: Partial<QueueState>) {
    this.state = { ...this.state, ...patch };
    this.options.onChange?.(this.state);
  }

  private async drain(): Promise<void> {
    while (!this.stopped) {
      const parts = (await this.store.pending()).filter((p) => !this.skipped.has(p.seq)).sort((a, b) => a.seq - b.seq);
      this.update({ pending: parts.length });
      const next = parts[0];
      if (!next) {
        this.update({ waiting: false });
        return;
      }
      let outcome: SendOutcome;
      try {
        outcome = await this.send(next);
      } catch {
        outcome = { ok: false, retry: true };
      }
      if (outcome.ok) {
        await this.store.remove(next.seq);
        this.failures = 0;
        this.update({ sent: this.state.sent + 1, pending: parts.length - 1, waiting: false });
        continue;
      }
      if (!outcome.retry) {
        this.skipped.add(next.seq);
        await this.store.remove(next.seq);
        this.update({ refused: this.state.refused + 1, refusal: this.state.refusal ?? outcome.code, pending: parts.length - 1 });
        continue;
      }
      this.failures++;
      this.update({ waiting: true });
      await this.pause(backoffDelay(this.failures, outcome.afterMs));
    }
  }

  private pause(ms: number): Promise<void> {
    const sleep =
      this.options.sleep ??
      ((wait: number, wake: (resume: () => void) => void) =>
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, wait);
          wake(() => {
            clearTimeout(timer);
            resolve();
          });
        }));
    return sleep(ms, (resume) => {
      this.wake = () => {
        this.wake = null;
        resume();
      };
    });
  }
}

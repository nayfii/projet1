"use client";

import { newCutter, rmsLevel, shouldCut, type Cutter, type SegmentRules } from "@/modules/dictation/segments";
import { MEETING_PART_RULES, SLICE_MS } from "../rules";
import { UploadQueue, type QueueState, type SendOutcome, type StoredPart } from "../upload-queue";
import { closePart, forgetMeeting, partQueueStore, putSlice, readMeta, recoverSlices, writeMeta } from "./part-store";

/**
 * Records a meeting in the browser (docs/MEETINGS.md "Recording"): the microphone, cut into parts of
 * about a minute at a pause (the dictation's cutter with longer parts), each part kept on this device
 * every few seconds and sent as soon as it ends, through the sending queue (`upload-queue.ts`) that
 * waits for the network and tries again. Pause closes the current part and the microphone; Resume
 * opens them again; End waits for every part to be acknowledged, then tells our server.
 */

export type RecorderPhase = "idle" | "starting" | "recording" | "paused" | "ending" | "ended";
export type RecorderProblem = "unsupported" | "denied" | "noDevice" | "meeting_empty" | "ended_elsewhere" | null;

export type RecorderState = {
  phase: RecorderPhase;
  /** Recorded so far (finished parts and the current one), in milliseconds. */
  elapsedMs: number;
  queue: QueueState;
  online: boolean;
  problem: RecorderProblem;
  /** Parts found on this device from an earlier visit (a closed tab, a network cut). */
  recovered: number;
};

const RECORDING_TYPES = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm", "audio/mp4"];
const TICK_MS = 100;

/** Test only: parts this long (cut whatever is said), so a test does not wait a minute per part. */
function partRules(): SegmentRules {
  const forced = typeof window !== "undefined" ? Number((window as unknown as { __cendrMeetingPartMs?: number }).__cendrMeetingPartMs) : NaN;
  if (!Number.isFinite(forced) || forced <= 0) return MEETING_PART_RULES;
  return { ...MEETING_PART_RULES, firstMinMs: forced, minMs: forced, maxMs: forced, hardMs: forced };
}

/** The server's answer to a part → what the queue does. */
async function sendPart(meetingId: string, part: StoredPart): Promise<SendOutcome> {
  const form = new FormData();
  form.append("seq", String(part.seq));
  form.append("durationMs", String(Math.round(part.durationMs)));
  form.append("audio", part.blob, `part-${part.seq}.${part.blob.type.includes("mp4") ? "m4a" : part.blob.type.includes("ogg") ? "ogg" : "webm"}`);
  const response = await fetch(`/api/meetings/${meetingId}/parts`, { method: "POST", body: form });
  if (response.ok) return { ok: true };
  const body = (await response.json().catch(() => null)) as { error?: string; retryAfter?: number } | null;
  if (response.status === 429) return { ok: false, retry: true, afterMs: (body?.retryAfter ?? 5) * 1000 };
  if (response.status >= 500 || response.status === 408) return { ok: false, retry: true };
  // A signed-out session is not a refusal of the part: it waits for the person to sign in again.
  if (response.status === 401 || response.status === 403) return { ok: false, retry: true, afterMs: 15_000 };
  return { ok: false, retry: false, code: body?.error ?? `http_${response.status}` };
}

export class MeetingRecorder {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private samples: Uint8Array<ArrayBuffer> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private current: { recorder: MediaRecorder; seq: number; startedAt: number; cutter: Cutter; closed: Promise<void> } | null = null;
  private nextSeq = 0;
  private doneMs = 0;
  private voice = 0;
  private readonly queue: UploadQueue;
  private readonly rules = partRules();
  state: RecorderState;

  constructor(
    private readonly meetingId: string,
    options: { nextSeq: number; recordedMs: number },
    private readonly onState: (state: RecorderState) => void,
  ) {
    this.nextSeq = options.nextSeq;
    this.doneMs = options.recordedMs;
    this.state = {
      phase: "idle",
      elapsedMs: options.recordedMs,
      queue: { pending: 0, sent: 0, waiting: false, refused: 0, refusal: null },
      online: typeof navigator === "undefined" ? true : navigator.onLine,
      problem: null,
      recovered: 0,
    };
    this.queue = new UploadQueue(partQueueStore(meetingId), (part) => sendPart(meetingId, part), {
      onChange: (queue) => this.set({ queue, ...(queue.refusal === "meeting_not_recording" ? { problem: "ended_elsewhere" as const } : {}) }),
    });
  }

  private set(patch: Partial<RecorderState>) {
    this.state = { ...this.state, ...patch };
    this.onState(this.state);
  }

  private readonly goOnline = () => {
    this.set({ online: true });
    this.queue.online();
  };
  private readonly goOffline = () => this.set({ online: false });
  /** A tab closing while recording keeps the current part's last seconds. */
  private readonly flush = () => {
    try {
      this.current?.recorder.requestData();
    } catch {
      // Already stopped.
    }
  };

  /** On opening the page: parts kept on this device are sent; an end asked while offline is finished. */
  async attach(): Promise<void> {
    window.addEventListener("online", this.goOnline);
    window.addEventListener("offline", this.goOffline);
    window.addEventListener("pagehide", this.flush);
    const meta = await readMeta(this.meetingId);
    const recovered = await recoverSlices(this.meetingId, SLICE_MS);
    const kept = await partQueueStore(this.meetingId).pending();
    const highest = Math.max(this.nextSeq - 1, meta ? meta.nextSeq - 1 : -1, ...kept.map((p) => p.seq));
    this.nextSeq = highest + 1;
    this.doneMs += kept.reduce((sum, p) => sum + p.durationMs, 0);
    this.set({ recovered: Math.max(recovered.length, kept.length), elapsedMs: this.doneMs });
    void this.queue.kick();
    if (meta?.ending) void this.end();
  }

  detach(): void {
    window.removeEventListener("online", this.goOnline);
    window.removeEventListener("offline", this.goOffline);
    window.removeEventListener("pagehide", this.flush);
    // Leaving the page while recording: the current part is closed and kept; the queue goes on sending in
    // the background (what it cannot send stays on this device for the next visit).
    if (this.state.phase === "recording") void this.pause();
  }

  async start(): Promise<void> {
    if (this.state.phase === "recording" || this.state.phase === "starting") return;
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) return this.set({ problem: "unsupported" });
    this.set({ phase: "starting", problem: null });
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (error) {
      const missing = error instanceof DOMException && (error.name === "NotFoundError" || error.name === "OverconstrainedError");
      return this.set({ phase: this.doneMs > 0 ? "paused" : "idle", problem: missing ? "noDevice" : "denied" });
    }
    try {
      this.context = new AudioContext();
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 2048;
      this.context.createMediaStreamSource(this.stream).connect(this.analyser);
      this.samples = new Uint8Array(this.analyser.fftSize);
      void this.context.resume().catch(() => undefined);
    } catch {
      // No level meter: parts are cut at their longest length.
      this.analyser = null;
    }
    this.startPart(true);
    this.set({ phase: "recording" });
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  private tick() {
    const part = this.current;
    if (!part) return;
    this.set({ elapsedMs: this.doneMs + (performance.now() - part.startedAt) });
    let level = 0;
    if (this.analyser && this.samples) {
      this.analyser.getByteTimeDomainData(this.samples);
      level = rmsLevel(this.samples);
      this.voice = Math.max(level, this.voice * 0.999);
    }
    if (shouldCut(part.cutter, level, performance.now(), this.rules, this.voice)) {
      try {
        this.startPart(false);
      } catch {
        // The browser refused a new recorder: the current part goes on, tried again once long enough.
        part.cutter.startedAt = performance.now();
      }
    }
  }

  /** A new part on the same microphone; the previous one is closed right after (no gap between them). */
  private startPart(first: boolean) {
    if (!this.stream) return;
    const mimeType = RECORDING_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(this.stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32_000 });
    const seq = this.nextSeq;
    const startedAt = performance.now();
    const wallStart = Date.now();
    let index = 0;
    let writes = Promise.resolve();
    let settle: () => void = () => {};
    const closed = new Promise<void>((resolve) => {
      settle = resolve;
    });
    recorder.ondataavailable = (event) => {
      if (event.data.size === 0) return;
      const row = { meetingId: this.meetingId, seq, index: index++, blob: event.data, startedAt: wallStart };
      writes = writes.then(() => putSlice(row));
    };
    recorder.onstop = () => {
      const durationMs = performance.now() - startedAt;
      void writes
        .then(() => closePart(this.meetingId, seq, durationMs, recorder.mimeType || mimeType || "audio/webm"))
        .then((kept) => {
          if (kept) void this.queue.kick();
        })
        .finally(settle);
    };
    recorder.onerror = () => settle();
    recorder.start(SLICE_MS);
    this.nextSeq = seq + 1;
    void writeMeta({ meetingId: this.meetingId, nextSeq: this.nextSeq, ending: false });
    const previous = this.current;
    this.current = { recorder, seq, startedAt, cutter: newCutter(startedAt, first), closed };
    if (previous) {
      // Counted at the cut, so the time shown never steps back while the previous part is handed over.
      this.doneMs += startedAt - previous.startedAt;
      this.stopRecorder(previous.recorder);
    }
  }

  private stopRecorder(recorder: MediaRecorder) {
    try {
      if (recorder.state !== "inactive") recorder.stop();
    } catch {
      // Already stopped.
    }
  }

  /** Closes the current part (kept and sent) and the microphone. */
  async pause(): Promise<void> {
    if (this.state.phase !== "recording") return;
    const part = this.current;
    this.current = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (part) {
      this.doneMs += performance.now() - part.startedAt;
      this.stopRecorder(part.recorder);
      // Some browsers never hand the last piece over: the pause never waits more than a few seconds.
      await Promise.race([part.closed, new Promise((resolve) => setTimeout(resolve, 4000))]);
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    void this.context?.close().catch(() => undefined);
    this.context = null;
    this.analyser = null;
    this.set({ phase: "paused", elapsedMs: this.doneMs });
  }

  /** Every part acknowledged, then the meeting is ended on our server (also after a reload, offline first). */
  async end(): Promise<"ended" | "empty" | "failed"> {
    if (this.state.phase === "recording") await this.pause();
    this.set({ phase: "ending" });
    await writeMeta({ meetingId: this.meetingId, nextSeq: this.nextSeq, ending: true });
    await this.queue.idle();
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(`/api/meetings/${this.meetingId}/finish`, { method: "POST" }).catch(() => null);
      if (response?.ok) {
        await forgetMeeting(this.meetingId);
        this.set({ phase: "ended" });
        return "ended";
      }
      const body = (await response?.json().catch(() => null)) as { error?: string } | null;
      if (response && body?.error === "meeting_empty") {
        await writeMeta({ meetingId: this.meetingId, nextSeq: this.nextSeq, ending: false });
        this.set({ phase: "idle", problem: "meeting_empty" });
        return "empty";
      }
      if (response && response.status < 500 && response.status !== 429 && response.status !== 401 && response.status !== 403) {
        this.set({ phase: "paused" });
        return "failed";
      }
      // Offline or the server busy: tried again (sooner when the network comes back).
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5)));
        window.addEventListener("online", () => (clearTimeout(timer), resolve()), { once: true });
      });
    }
  }
}

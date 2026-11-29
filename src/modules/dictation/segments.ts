/**
 * Long dictation, cut into parts at the speaker's pauses: each part is transcribed while the person
 * keeps talking, so the text appears as they speak and is ready almost as soon as they stop.
 * Pure logic, fed with voice levels (RMS, 0–1) about every 60 ms; shared by the microphone and the tests.
 */
export const SEGMENT_RULES = {
  /** The first part ends at the first pause after this: the first words show quickly. */
  firstMinMs: 1_200,
  /** The next parts are at least this long (shorter parts transcribe worse and cost the one-second minimum). */
  minMs: 2_500,
  /** From this length, the next short pause ends the part. */
  maxMs: 15_000,
  /** Without any pause, a part ends here anyway. */
  hardMs: 22_000,
  /** A pause: this long below the quiet threshold (longer than the gaps between words)… */
  pauseMs: 450,
  /** …a short one once the part is long. */
  shortPauseMs: 150,
  /** Quiet = below this share of the recent peak… */
  pauseRatio: 0.3,
  /** …and never above this absolute level (room noise). */
  floor: 0.006,
  /** A part whose loudest moment stays under this is silence: not sent. */
  silent: 0.004,
  /** Speech: a sample at least this loud (room noise, breath and clicks stay under it)… */
  speechFloor: 0.015,
  /** …and at least this share of the loudest voice heard in the recording so far. */
  speechRatio: 0.25,
  /** A part with less speech than this is not sent: models invent a phrase on it ("Hallo", "Thank you"). */
  minSpeechMs: 300,
  /** How fast the recent peak fades, per sample. */
  decay: 0.98,
} as const;

/** The same rules with other values (a meeting's recording cuts longer parts: `meetings/rules.ts`). */
export type SegmentRules = { readonly [K in keyof typeof SEGMENT_RULES]: number };

export type Cutter = {
  startedAt: number;
  peak: number;
  loudest: number;
  quietSince: number | null;
  first: boolean;
  /** How long this part held speech (ms), and when the last sample came. */
  speechMs: number;
  lastAt: number;
};

/** A new part; `first` for the first part of a recording (which may end sooner). */
export function newCutter(now: number, first = false): Cutter {
  return { startedAt: now, peak: 0, loudest: 0, quietSince: null, first, speechMs: 0, lastAt: now };
}

/**
 * One voice-level sample; true when the current part should end here. `voice` is the loudest voice
 * heard in the whole recording so far: a sample well below it is not counted as speech.
 */
export function shouldCut(cutter: Cutter, level: number, now: number, rules: SegmentRules = SEGMENT_RULES, voice = 0): boolean {
  if (level >= Math.max(rules.speechFloor, voice * rules.speechRatio)) cutter.speechMs += Math.min(150, Math.max(0, now - cutter.lastAt));
  cutter.lastAt = now;
  cutter.peak = Math.max(level, cutter.peak * rules.decay);
  cutter.loudest = Math.max(cutter.loudest, level);
  const quiet = level < Math.max(rules.floor, cutter.peak * rules.pauseRatio);
  cutter.quietSince = quiet ? (cutter.quietSince ?? now) : null;
  const length = now - cutter.startedAt;
  if (length >= rules.hardMs) return true;
  if (length < (cutter.first ? rules.firstMinMs : rules.minMs) || cutter.quietSince === null || isSilent(cutter, rules)) return false;
  return now - cutter.quietSince >= (length >= rules.maxMs ? rules.shortPauseMs : rules.pauseMs);
}

/** Nothing was said in this part. */
export function isSilent(cutter: Cutter, rules: SegmentRules = SEGMENT_RULES): boolean {
  return cutter.loudest < rules.silent;
}

/** Too little speech in this part to be worth sending (a breath, a click, the end of a sentence's echo). */
export function lacksSpeech(cutter: Cutter, rules: SegmentRules = SEGMENT_RULES): boolean {
  return isSilent(cutter, rules) || cutter.speechMs < rules.minSpeechMs;
}

/** The voice level of a sample of the waveform (bytes centred on 128), 0–1. */
export function rmsLevel(samples: Uint8Array): number {
  let sum = 0;
  for (const v of samples) sum += ((v - 128) / 128) ** 2;
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

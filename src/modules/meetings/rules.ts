import { SEGMENT_RULES, type SegmentRules } from "@/modules/dictation/segments";
// Types only (erased): the transcription's stretches of speech, with their speaker's label.
import type { SpeakerSegment } from "@/modules/dictation/server/transcribe";

export type { SpeakerSegment };

/**
 * Cendr Meeting (Mission 24, docs/MEETINGS.md): pure rules shared by the browser, our server and the
 * tests — limits, how a recording is cut into parts, how a transcript is cut into passages, times.
 */

/**
 * Kinds of meeting (Mission 25): each has its own report template — instructions kept with the Meeting
 * Minutes app's (`agents/builtins.ts`, `variants`), adapted by the company like the app (checked in SQL).
 * No type: a general meeting, the app's own instructions.
 */
export const MEETING_TYPES = ["sales", "client", "internal", "brainstorming", "interview", "strategy", "project_followup"] as const;
export type MeetingType = (typeof MEETING_TYPES)[number];
export const isMeetingType = (value: unknown): value is MeetingType => typeof value === "string" && (MEETING_TYPES as readonly string[]).includes(value);

export const MEETING_STATUSES = ["recording", "uploading", "media", "transcribing", "summarizing", "ready", "failed"] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];
export type MeetingSource = "recording" | "audio" | "video" | "transcript";

/** Work still running in the background (the page follows it). */
export const IN_PROGRESS: ReadonlySet<MeetingStatus> = new Set(["uploading", "media", "transcribing", "summarizing"]);

export const MEETING_LIMITS = {
  /** One recorded part (about a minute at 32 kbit/s is ≈ 250 KB). */
  partMaxBytes: 8 * 1024 * 1024,
  partMaxMs: 15 * 60_000,
  /** One meeting, recorded or imported (checked in SQL too). */
  meetingMaxMs: 4 * 3600_000,
  /** An imported audio or video file (the bucket's limit). */
  mediaMaxBytes: 200 * 1024 * 1024,
  /** Short audio is transcribed as one part; longer audio is cut by the render worker (FFmpeg). */
  directAudioMaxBytes: 24 * 1024 * 1024,
  directAudioMaxMs: 8 * 60_000,
  /** An existing transcript (text, subtitles, Word). */
  transcriptMaxBytes: 4 * 1024 * 1024,
  /** What the report's model reads at most (≈ 50,000 tokens): a longer transcript is shortened in the middle. */
  reportMaxChars: 180_000,
} as const;

/**
 * How a recording is cut: a part of about a minute, ended at a pause (the dictation's own cutter,
 * `dictation/segments.ts`, with longer parts). Each part is a complete audio file that can be
 * transcribed on its own and is sent as soon as it ends. Inside a part, the audio is kept in the
 * browser every few seconds (`SLICE_MS`), so a tab that closes loses those seconds at most.
 */
export const MEETING_PART_RULES: SegmentRules = {
  ...SEGMENT_RULES,
  firstMinMs: 45_000,
  minMs: 45_000,
  maxMs: 70_000,
  hardMs: 90_000,
  pauseMs: 600,
  shortPauseMs: 250,
  // A meeting is not dictation: a quiet part is still sent (someone may speak softly far from the microphone).
  minSpeechMs: 0,
};

/** The browser keeps the part being recorded every this long (IndexedDB). */
export const SLICE_MS = 4_000;

/** The kinds of files an import accepts, by extension. */
export const AUDIO_EXTENSIONS = ["mp3", "m4a", "wav", "webm", "ogg", "oga", "opus", "aac", "mp4a"] as const;
export const VIDEO_EXTENSIONS = ["mp4", "mov", "webm", "mkv"] as const;
export const TRANSCRIPT_EXTENSIONS = ["txt", "md", "vtt", "srt", "docx"] as const;
export type TranscriptExtension = (typeof TRANSCRIPT_EXTENSIONS)[number];

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/**
 * The types the `meeting-media` bucket accepts (migration 20261129700001; tests/integration/prelaunch-hardening.test.ts
 * compares this list with the bucket's). Every file our code stores there has one of them.
 */
export const MEETING_MEDIA_TYPES = [
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/aac",
  "audio/x-m4a",
  "video/mp4",
  "video/quicktime",
  "video/webm",
] as const;
const STORED_BY_EXTENSION: Record<string, (typeof MEETING_MEDIA_TYPES)[number]> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  mp4a: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  mp4: "video/mp4",
  mov: "video/quicktime",
  // Matroska: the container WebM is made of; our server and FFmpeg read it as such.
  mkv: "video/webm",
};

/**
 * The type an imported audio or video file is stored with: from its extension, else the browser's type when the bucket
 * accepts it, else the kind's default. Never a type the bucket refuses (our server checks the file's first bytes anyway).
 */
export function storedMediaType(name: string, browserType: string, kind: "audio" | "video"): (typeof MEETING_MEDIA_TYPES)[number] {
  const ext = extensionOf(name);
  if (ext === "webm") return kind === "video" ? "video/webm" : "audio/webm";
  const known = STORED_BY_EXTENSION[ext] ?? MEETING_MEDIA_TYPES.find((t) => t === browserType);
  return known ?? (kind === "video" ? "video/mp4" : "audio/mpeg");
}

/** What an imported file is, from its name and type (the server checks its first bytes). */
export function importKind(name: string, type: string): "audio" | "video" | "transcript" | null {
  const ext = extensionOf(name);
  if ((TRANSCRIPT_EXTENSIONS as readonly string[]).includes(ext)) return "transcript";
  if (type.startsWith("video/") || (ext !== "webm" && (VIDEO_EXTENSIONS as readonly string[]).includes(ext))) return "video";
  if (type.startsWith("audio/") || (AUDIO_EXTENSIONS as readonly string[]).includes(ext)) return "audio";
  return null;
}

/** Recognises a video container by its first bytes (an audio file is recognised by `sniffAudioType`). */
export function sniffVideoType(bytes: Uint8Array): "video/mp4" | "video/quicktime" | "video/webm" | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes.length >= 12 && ascii(4, 8) === "ftyp") return ascii(8, 10) === "qt" ? "video/quicktime" : "video/mp4";
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "video/webm";
  return null;
}

/** Credits for a transcription: our team's per-minute rate (the dictation's), to the hundredth, one second at least. */
export function transcriptionCredits(seconds: number, creditsPerMinute: number): number {
  return Math.round((Math.max(seconds, 1) / 60) * creditsPerMinute * 100) / 100;
}

/** "4:05", "1:02:03". */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

// ─── Passages of a transcript ─────────────────────────────────────────────────

/** One passage of the transcript, as stored (`meeting_segments`). */
/** `speaker`: only when one is known (the transcription separated speakers, or the file names them). */
export type Passage = { text: string; start: number | null; end: number | null; speaker?: string };

/** A passage is at most this long: long enough to answer from, short enough to quote. */
export const PASSAGE_CHARS = 700;

/** Sentences, kept with their punctuation. */
function sentences(text: string): string[] {
  return (text.match(/[^.!?…\n]+(?:[.!?…]+|$)|\n+/g) ?? []).map((s) => s.trim()).filter(Boolean);
}

/** Cuts text into passages of at most `max` characters, at sentence ends when it can. */
export function cutText(text: string, max = PASSAGE_CHARS): string[] {
  const out: string[] = [];
  let current = "";
  for (const sentence of sentences(text.replace(/\s+/g, " ").trim())) {
    const pieces = sentence.length > max ? (sentence.match(new RegExp(`.{1,${max}}(\\s|$)`, "g")) ?? [sentence]).map((p) => p.trim()) : [sentence];
    for (const piece of pieces) {
      if (current && current.length + 1 + piece.length > max) {
        out.push(current);
        current = piece;
      } else current = current ? `${current} ${piece}` : piece;
    }
  }
  if (current) out.push(current);
  return out;
}

/**
 * A recorded part's text → its passages, with times estimated from where each passage sits in the
 * part (the transcription model gives no times): shown as "≈ 12:34".
 */
export function partPassages(text: string, startMs: number, durationMs: number): Passage[] {
  const pieces = cutText(text);
  const total = pieces.reduce((sum, p) => sum + p.length, 0) || 1;
  let before = 0;
  return pieces.map((piece) => {
    const start = Math.round(startMs + (before / total) * durationMs);
    before += piece.length;
    return { text: piece, start, end: Math.round(startMs + (before / total) * durationMs) };
  });
}

const CUE_TIME = /(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;

function cueMs(value: string): number | null {
  const m = CUE_TIME.exec(value);
  if (!m) return null;
  return ((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4].padEnd(3, "0"));
}

const VOICE = /<v(?:\.[^\s>]+)*\s+([^>]+)>/;

/**
 * Subtitles (WebVTT or SubRip) → their cues, in order, without tags or cue numbers. A WebVTT voice
 * (`<v Jean>`, written by Teams, Zoom or Meet exports) is the cue's speaker, as the file names them.
 */
export function parseSubtitles(text: string): Passage[] {
  const cues: Passage[] = [];
  for (const block of text.replace(/\r/g, "").split(/\n{2,}/)) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    const timing = lines.findIndex((l) => l.includes("-->"));
    if (timing < 0) continue;
    const [from, to] = lines[timing].split("-->");
    const body = lines.slice(timing + 1).join(" ");
    const speaker = cleanSpeaker(VOICE.exec(body)?.[1]);
    const words = body
      .replace(new RegExp(VOICE.source, "g"), "")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (words) cues.push({ text: words, start: cueMs(from), end: cueMs(to ?? ""), ...(speaker ? { speaker } : {}) });
  }
  return cues;
}

/** A timed passage covers about a minute at most, so a quote opens near the moment it was said. */
export const PASSAGE_SPAN_MS = 60_000;

/**
 * Short pieces (subtitle cues, lines, a speaker's stretches) joined into passages of at most `max`
 * characters (and a minute), keeping times; another speaker always starts a new passage.
 */
export function joinPieces(pieces: Passage[], max = PASSAGE_CHARS): Passage[] {
  const out: Passage[] = [];
  let current: Passage | null = null;
  for (const piece of pieces) {
    for (const text of piece.text.length > max ? cutText(piece.text, max) : [piece.text]) {
      const span = current?.start != null && piece.start !== null ? piece.start - current.start : 0;
      if (current && current.speaker === piece.speaker && current.text.length + 1 + text.length <= max && span <= PASSAGE_SPAN_MS) {
        current.text = `${current.text} ${text}`;
        current.end = piece.end ?? current.end;
      } else {
        if (current) out.push(current);
        current = { text, start: piece.start, end: piece.end, ...(piece.speaker ? { speaker: piece.speaker } : {}) };
      }
    }
  }
  if (current) out.push(current);
  return out;
}

// ─── Speakers (no voice biometrics: only labels and the names people give) ───────

/** A speaker's name as stored: one line, 80 characters at most; null when nothing is left. */
export function cleanSpeaker(value: string | null | undefined): string | null {
  const name = (value ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, 80).trim();
  return name || null;
}

/** "Personne 1", "Person 2": a speaker the transcription separated, until someone names them. */
export function speakerLabel(n: number, locale: "fr" | "en"): string {
  return `${locale === "fr" ? "Personne" : "Person"} ${n}`;
}

/**
 * The transcription's labels for one part (OpenAI gives "A", "B"… per request) → "Personne 1",
 * "Personne 2"… by letter, else in order of first appearance. Labels belong to one part: the same voice
 * may get another number in the next part, since nothing about a voice is kept to link them.
 */
export function speakerNames(labels: string[], locale: "fr" | "en"): Map<string, string> {
  const names = new Map<string, string>();
  for (const raw of labels) {
    if (names.has(raw)) continue;
    const letter = /^[A-Z]$/.exec(raw.trim());
    names.set(raw, speakerLabel(letter ? letter[0].charCodeAt(0) - 64 : names.size + 1, locale));
  }
  return names;
}

/**
 * A part transcribed with speaker separation → its passages: consecutive stretches of one speaker are
 * joined (a passage's length and about a minute at most), each at its real time in the meeting.
 */
export function speakerPassages(segments: SpeakerSegment[], startMs: number, locale: "fr" | "en"): Passage[] {
  const names = speakerNames(segments.map((s) => s.speaker), locale);
  const pieces: Passage[] = segments
    .filter((s) => s.text.trim())
    .map((s) => ({
      text: s.text.replace(/\s+/g, " ").trim(),
      start: startMs + Math.max(0, Math.round(s.start * 1000)),
      end: startMs + Math.max(0, Math.round(s.end * 1000)),
      speaker: names.get(s.speaker)!,
    }));
  return joinPieces(pieces);
}

/** A plain transcript (text, Markdown, Word): its lines, joined into passages; no times. */
export function plainPassages(text: string): Passage[] {
  const lines = text
    .replace(/\r/g, "")
    .split(/\n+/)
    .map((l) => l.replace(/^#+\s*/, "").trim())
    .filter(Boolean);
  return joinPieces(lines.map((l) => ({ text: l, start: null, end: null })));
}

/** An imported transcript → its passages (subtitles keep their times). */
export function transcriptPassages(text: string, ext: string): Passage[] {
  if (ext === "vtt" || ext === "srt" || /^\s*WEBVTT/.test(text)) {
    const cues = parseSubtitles(text);
    if (cues.length) return joinPieces(cues);
  }
  return plainPassages(text);
}

// ─── The report (summary, decisions, actions, questions) ─────────────────────

export type MeetingAction = { action: string; owner: string | null; due: string | null };
export type MeetingReport = { summary: string; decisions: string[]; actions: MeetingAction[]; questions: string[]; shortened?: boolean };

/** The report's system prompt starts with this (the simulated provider recognises it). */
export const MINUTES_TASK = "Task: write meeting minutes.";

/**
 * The report's instructions: the Meeting Minutes app's own (with the company's adaptations, as the
 * app would run them), then the shape we store, so decisions and actions are data (step B turns them
 * into tasks).
 */
export function minutesSystem(appInstructions: string, locale: "fr" | "en", typeInstructions: string | null = null): string {
  return [
    MINUTES_TASK,
    "",
    appInstructions,
    ...(typeInstructions ? ["", typeInstructions] : []),
    "",
    'A transcript line may start with its time and its speaker ("[12:04] Personne 1: …", or a name). Speakers come from the transcription or the people who corrected it; use a name as an owner only when the transcript makes it clear.',
    "",
    "Output: instead of a Markdown document, return ONLY JSON with the same sections:",
    '{"summary": "3 to 5 lines", "decisions": ["one decision per item"], "actions": [{"action": "…", "owner": "name or ?", "due": "date or ?"}], "questions": ["open questions"]}',
    "Use empty arrays when the transcript has none. Title, date and attendees are kept by the workspace: do not repeat them.",
    `Write in ${locale === "fr" ? "French" : "English"}.`,
  ].join("\n");
}

const clean = (value: unknown, max: number): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
const unknownMark = (value: string) => (value === "" || value === "?" || /^\[?(to complete|à compléter)\]?$/i.test(value) ? null : value);

/** The model's answer → the report we store; null when it is not the JSON asked for. */
export function parseReport(text: string): MeetingReport | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const list = (value: unknown, max: number) => (Array.isArray(value) ? value.map((v) => clean(v, max)).filter(Boolean).slice(0, 40) : []);
  const summary = clean(raw.summary, 2000);
  const actions = Array.isArray(raw.actions)
    ? raw.actions
        .map((a) => {
          const item = (typeof a === "object" && a ? a : { action: a }) as Record<string, unknown>;
          return { action: clean(item.action, 400), owner: unknownMark(clean(item.owner, 120)), due: unknownMark(clean(item.due, 60)) };
        })
        .filter((a) => a.action)
        .slice(0, 40)
    : [];
  const report: MeetingReport = { summary, decisions: list(raw.decisions, 400), actions, questions: list(raw.questions, 400) };
  return report.summary || report.decisions.length || report.actions.length || report.questions.length ? report : null;
}

/**
 * What a workflow started by "Une réunion est terminée" receives (`{{trigger.summary}}`…): the report as
 * text, never the transcript. Lists are one item per line; the link opens the meeting in Cendr.
 */
export function meetingTriggerInput(
  meetingId: string,
  facts: { title: string; date: string; type: string | null; client: string | null; project: string | null; report: MeetingReport },
  origin = "",
): Record<string, string> {
  const lines = (items: string[]) => items.map((item) => `- ${item}`).join("\n");
  return {
    meeting_id: meetingId,
    title: facts.title,
    date: facts.date.slice(0, 10),
    type: facts.type ?? "general",
    client: facts.client ?? "",
    project: facts.project ?? "",
    summary: facts.report.summary,
    decisions: lines(facts.report.decisions),
    actions: lines(facts.report.actions.map((a) => [a.action, a.owner, a.due].filter(Boolean).join(" · "))),
    questions: lines(facts.report.questions),
    link: `${origin}/meetings/${meetingId}`,
  };
}

/** The transcript as the report's model reads it, shortened in the middle past the limit. */
export function transcriptForReport(passages: string[], max: number = MEETING_LIMITS.reportMaxChars): { text: string; shortened: boolean } {
  const whole = passages.join("\n");
  if (whole.length <= max) return { text: whole, shortened: false };
  const half = Math.floor((max - 40) / 2);
  return { text: `${whole.slice(0, half)}\n[…]\n${whole.slice(whole.length - half)}`, shortened: true };
}

// ─── Test mode (AI_FAKE_PROVIDER) ─────────────────────────────────────────────

const FAKE_SCRIPT = {
  fr: [
    "Bonjour à tous, merci d'être là pour faire le point sur le projet.",
    "Nous avons décidé de lancer la nouvelle offre le 15 mars.",
    "Action : Olivier envoie la proposition commerciale vendredi.",
    "Le budget de la campagne reste à confirmer avec la direction ?",
    "Nathalie prépare le tableau de suivi des marges pour la prochaine réunion.",
  ],
  en: [
    "Hello everyone, thanks for joining to review the project.",
    "We decided to launch the new offer on March 15.",
    "Action: Olivier sends the commercial proposal on Friday.",
    "The campaign budget still needs to be confirmed with management?",
    "Nathalie prepares the margin tracking sheet for the next meeting.",
  ],
} as const;

/**
 * The simulated transcription of a part (tests only, AI_FAKE_PROVIDER): marked "[TEST]" so it can never
 * be taken for a real one, numbered so the order of the parts can be checked.
 */
export function simulatedPartText(seq: number, locale: "fr" | "en"): string {
  const script = FAKE_SCRIPT[locale];
  return `[TEST] (${locale === "fr" ? "partie" : "part"} ${seq + 1}) ${script[seq % script.length]}`;
}

/**
 * The simulated speaker separation of a part (tests only): its text said by "A" or "B" in turn, as the
 * real model labels speakers, so the labels, their correction and renaming can be tested end to end.
 */
export function simulatedPartSegments(seq: number, locale: "fr" | "en", durationMs: number): SpeakerSegment[] {
  return [{ speaker: seq % 2 === 0 ? "A" : "B", text: simulatedPartText(seq, locale), start: 0, end: Math.max(1, durationMs / 1000) }];
}

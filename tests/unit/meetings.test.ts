import { describe, expect, it } from "vitest";
import { newCutter, shouldCut } from "@/modules/dictation/segments";
import {
  cutText,
  formatClock,
  importKind,
  joinPieces,
  MEETING_PART_RULES,
  minutesSystem,
  MINUTES_TASK,
  parseReport,
  parseSubtitles,
  partPassages,
  PASSAGE_CHARS,
  plainPassages,
  simulatedPartText,
  sniffVideoType,
  transcriptForReport,
  transcriptionCredits,
  transcriptPassages,
} from "@/modules/meetings/rules";
import { backoffDelay, UploadQueue, type SendOutcome, type StoredPart } from "@/modules/meetings/upload-queue";
import { buildTurnContext } from "@/modules/conversations/system-prompt";
import { toSourceProofs } from "@/modules/memory/citations";
import type { KnowledgePassage } from "@/modules/memory/types";
import { createFakeProvider } from "@/modules/providers/server/adapters/fake";

/** Cendr Meeting's pure rules (docs/MEETINGS.md): cutting, passages, subtitles, the report, the sending queue. */

describe("a recording's parts", () => {
  it("are about a minute, ended at a pause, never before 45 s and always by 90 s", () => {
    const quietAt = (ms: number) => (ms % 10_000 > 9_000 ? 0.001 : 0.2); // a second of quiet every 10 s
    const cutAt = (start = 0) => {
      const cutter = newCutter(start, true);
      for (let t = start; t <= start + 120_000; t += 100) if (shouldCut(cutter, quietAt(t), t, MEETING_PART_RULES, 0.2)) return t - start;
      return null;
    };
    const first = cutAt();
    expect(first).not.toBeNull();
    expect(first!).toBeGreaterThanOrEqual(45_000);
    expect(first!).toBeLessThan(60_000);
    // Someone who never pauses: cut at the hard limit.
    const cutter = newCutter(0, false);
    let cut: number | null = null;
    for (let t = 0; t <= 120_000 && cut === null; t += 100) if (shouldCut(cutter, 0.2, t, MEETING_PART_RULES, 0.2)) cut = t;
    expect(cut).toBe(90_000);
  });
});

describe("passages of a transcript", () => {
  it("cuts text at sentence ends, never longer than a passage", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Phrase numéro ${i} qui dit quelque chose d'utile pour la réunion.`).join(" ");
    const pieces = cutText(text);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.every((p) => p.length <= PASSAGE_CHARS)).toBe(true);
    expect(pieces.every((p) => /[.!?…]$/.test(p))).toBe(true);
    expect(pieces.join(" ")).toBe(text);
    // One very long sentence without punctuation is still cut.
    expect(cutText("mot ".repeat(400)).every((p) => p.length <= PASSAGE_CHARS)).toBe(true);
  });

  it("places a part's passages in time, in proportion, within the part", () => {
    const text = `${"A".repeat(300)}. ${"B".repeat(300)}. ${"C".repeat(300)}.`;
    const passages = partPassages(text, 120_000, 60_000);
    expect(passages.length).toBe(2);
    expect(passages[0].start).toBe(120_000);
    expect(passages.at(-1)!.end).toBe(180_000);
    expect(passages[1].start!).toBeGreaterThan(passages[0].start!);
  });

  it("reads WebVTT and SubRip: times, hours, speakers' tags, no cue numbers", () => {
    const vtt = "WEBVTT\n\nNOTE made by a tool\n\n1\n00:00:01.500 --> 00:00:03.000\n<v Jean>Bonjour à tous.\n\n01:02:03.004 --> 01:02:05.000\n<b>Fin</b> de la réunion.";
    // A WebVTT voice is the cue's speaker (step B), no longer written into its text.
    expect(parseSubtitles(vtt)).toEqual([
      { text: "Bonjour à tous.", start: 1500, end: 3000, speaker: "Jean" },
      { text: "Fin de la réunion.", start: 3_723_004, end: 3_725_000 },
    ]);
    const srt = "1\r\n00:00:01,000 --> 00:00:02,000\r\nUn.\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nDeux.\r\n";
    expect(parseSubtitles(srt).map((c) => [c.text, c.start])).toEqual([
      ["Un.", 1000],
      ["Deux.", 3000],
    ]);
    // Short cues are joined into passages, which keep the first cue's start and the last cue's end.
    expect(joinPieces(parseSubtitles(srt))).toEqual([{ text: "Un. Deux.", start: 1000, end: 4000 }]);
    expect(transcriptPassages(srt, "srt")[0].start).toBe(1000);
    // A passage covers about a minute at most: a cue said later starts the next one.
    const apart = "00:00:02.000 --> 00:00:05.000\nUn.\n\n00:01:10.000 --> 00:01:14.000\nDeux ?";
    expect(joinPieces(parseSubtitles(apart)).map((p) => p.start)).toEqual([2000, 70_000]);
  });

  it("reads a plain transcript by its lines, without times", () => {
    const passages = plainPassages("# Réunion\n\nJean : bonjour.\nMarie : on commence.\n\n");
    expect(passages).toEqual([{ text: "Réunion Jean : bonjour. Marie : on commence.", start: null, end: null }]);
    expect(transcriptPassages("pas de sous-titres ici", "txt")).toHaveLength(1);
  });

  it("writes times as people read them", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(65_400)).toBe("1:05");
    expect(formatClock(3_723_000)).toBe("1:02:03");
  });
});

describe("imports", () => {
  it("knows a file by its name and type, and a video by its first bytes", () => {
    expect(importKind("notes.vtt", "")).toBe("transcript");
    expect(importKind("compte-rendu.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe("transcript");
    expect(importKind("reunion.m4a", "audio/x-m4a")).toBe("audio");
    expect(importKind("reunion.webm", "audio/webm")).toBe("audio");
    expect(importKind("reunion.mov", "")).toBe("video");
    expect(importKind("reunion.mp4", "video/mp4")).toBe("video");
    expect(importKind("photo.png", "image/png")).toBeNull();
    const mp4 = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypisom"), 0, 0, 0, 0]);
    const mov = new Uint8Array([0, 0, 0, 0x14, ...new TextEncoder().encode("ftypqt  "), 0, 0, 0, 0]);
    expect(sniffVideoType(mp4)).toBe("video/mp4");
    expect(sniffVideoType(mov)).toBe("video/quicktime");
    expect(sniffVideoType(new TextEncoder().encode("%PDF-1.7"))).toBeNull();
  });

  it("charges a transcription by the minute at our team's rate, one second at least, no cap", () => {
    expect(transcriptionCredits(60, 2)).toBe(2);
    expect(transcriptionCredits(0, 6)).toBe(0.1);
    expect(transcriptionCredits(8 * 60, 1)).toBe(8);
  });
});

describe("the report", () => {
  it("runs the Meeting Minutes app's instructions with the shape we store", () => {
    const system = minutesSystem("Write the minutes of the meeting from the notes or transcript provided.", "fr");
    expect(system.startsWith(MINUTES_TASK)).toBe(true);
    expect(system).toContain("Write the minutes of the meeting");
    expect(system).toContain("Write in French.");
  });

  it("reads the model's JSON (in a fence too); unclear owners and dates are left empty; anything else is refused", () => {
    const report = parseReport('```json\n{"summary":"Point mensuel.","decisions":["Lancer en mars"],"actions":[{"action":"Envoyer la proposition","owner":"Olivier","due":"?"},{"action":"Relancer","owner":"[à compléter]"}],"questions":["Budget ?"]}\n```');
    expect(report).toEqual({
      summary: "Point mensuel.",
      decisions: ["Lancer en mars"],
      actions: [
        { action: "Envoyer la proposition", owner: "Olivier", due: null },
        { action: "Relancer", owner: null, due: null },
      ],
      questions: ["Budget ?"],
    });
    expect(parseReport("Voici le compte rendu en Markdown.")).toBeNull();
    expect(parseReport('{"summary":"","decisions":[],"actions":[],"questions":[]}')).toBeNull();
  });

  it("shortens a transcript too long for the model in its middle, and says so", () => {
    const lines = Array.from({ length: 1000 }, (_, i) => `ligne ${i}`);
    const { text, shortened } = transcriptForReport(lines, 1000);
    expect(shortened).toBe(true);
    expect(text.length).toBeLessThanOrEqual(1000);
    expect(text.startsWith("ligne 0")).toBe(true);
    expect(text.endsWith("ligne 999")).toBe(true);
    expect(transcriptForReport(["court"], 1000)).toEqual({ text: "court", shortened: false });
  });

  it("is simulated in test mode from the transcript's lines, in the shape asked for", async () => {
    const provider = createFakeProvider("openai");
    const transcript = [
      "Meeting: Point",
      '<data source="meeting">',
      "[0:00] [TEST] (partie 1) Nous avons décidé de lancer le 15 mars.",
      "[1:00] Action : Olivier envoie la proposition vendredi.",
      "[2:00] Le budget reste à confirmer ?",
      "</data>",
    ].join("\n");
    let out = "";
    for await (const event of provider.stream(
      { apiModelId: "gpt-test", system: minutesSystem("x", "fr"), messages: [{ role: "user", content: [{ type: "text", text: transcript }] }], maxOutputTokens: 3000 } as never,
      new AbortController().signal,
    )) {
      if (event.type === "text") out += event.delta;
    }
    const report = parseReport(out)!;
    expect(report.decisions[0]).toContain("décidé de lancer le 15 mars");
    expect(report.actions[0]).toMatchObject({ owner: "Olivier", due: "vendredi" });
    expect(report.questions[0]).toContain("budget");
    expect(report.summary.startsWith("[TEST]")).toBe(true);
  });

  it("marks a simulated transcription as such, numbered by part", () => {
    expect(simulatedPartText(0, "fr")).toMatch(/^\[TEST\] \(partie 1\) /);
    expect(simulatedPartText(6, "en")).toMatch(/^\[TEST\] \(part 7\) /);
  });
});

describe("a meeting's passages in the chat", () => {
  const passage: KnowledgePassage = {
    position: 1,
    sourceType: "meeting_segment",
    id: "11111111-1111-1111-1111-111111111111",
    documentId: null,
    spaceId: null,
    spaceKind: null,
    clientName: null,
    title: "Comité budget",
    content: "Le budget est fixé à 18 000 euros.",
    page: null,
    charStart: null,
    charEnd: null,
    sourceDate: "2026-11-29T10:00:00Z",
    reason: "search",
    meeting: { id: "22222222-2222-2222-2222-222222222222", segmentId: "11111111-1111-1111-1111-111111111111", startMs: 65_000, approximate: true },
  };

  it("are told to the model as a meeting's transcript, with their time", () => {
    const context = buildTurnContext({ knowledge: [passage] })!;
    expect(context).toContain('[S1] Meeting "Comité budget" · transcript at about 1:05 · 2026-11-29');
    expect(context).toContain('<data source="meeting" passage="S1">');
  });

  it("are kept as Source Proof that opens the meeting at that passage", () => {
    const [proof] = toSourceProofs([passage], [1]);
    expect(proof).toMatchObject({ sourceType: "meeting_segment", spaceId: null, meeting: passage.meeting });
  });
});

describe("the audio of an imported video (FFmpeg, as the render worker runs it)", () => {
  it("keeps the first audio track only, mono Opus, cut into parts that start at zero", async () => {
    const { execFileSync } = await import("node:child_process");
    const { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { extractAudioArgs, partFiles, probeDurationArgs } = await import("@/modules/meetings/media");
    const { sniffAudioType } = await import("@/modules/dictation/files");
    const dir = mkdtempSync(path.join(tmpdir(), "meeting-media-"));
    try {
      const video = path.join(dir, "reunion.mp4");
      execFileSync("ffmpeg", [
        "-v", "error", "-y",
        "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=10:duration=12",
        "-f", "lavfi", "-i", "sine=frequency=300:sample_rate=48000:duration=12",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", video,
      ]);
      mkdirSync(path.join(dir, "out"));
      execFileSync("ffmpeg", extractAudioArgs(video, path.join(dir, "out"), 5));
      // Something else in the folder is never taken for a part.
      const parts = partFiles([...readdirSync(path.join(dir, "out")), "notes.txt", "part-1.ogg"]);
      expect(parts.map((p) => p.seq)).toEqual([0, 1, 2]);
      const seconds = parts.map((p) => Number(execFileSync("ffprobe", probeDurationArgs(path.join(dir, "out", p.name))).toString().trim()));
      expect(seconds[0]).toBeGreaterThan(4.5);
      expect(seconds[0]).toBeLessThan(5.5);
      expect(seconds.reduce((a, b) => a + b, 0)).toBeGreaterThan(11);
      for (const p of parts) expect(sniffAudioType(new Uint8Array(readFileSync(path.join(dir, "out", p.name))))).toBe("audio/ogg");
      const streams = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,channels", "-of", "json", path.join(dir, "out", parts[0].name)]).toString();
      expect(JSON.parse(streams).streams).toEqual([{ codec_name: "opus", codec_type: "audio", channels: 1 }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("the sending queue", () => {
  const part = (seq: number): StoredPart => ({ seq, durationMs: 60_000, blob: new Blob([String(seq)]) });
  const memoryStore = (seqs: number[]) => {
    const kept = new Map(seqs.map((s) => [s, part(s)]));
    return { kept, store: { pending: async () => [...kept.values()], remove: async (seq: number) => void kept.delete(seq) } };
  };
  const fast = { sleep: () => new Promise<void>((resolve) => setTimeout(resolve, 0)) };

  it("waits longer after each failure, up to 30 s, or what the server asks", () => {
    expect([1, 2, 3, 6, 20].map((n) => backoffDelay(n))).toEqual([1000, 2000, 4000, 30_000, 30_000]);
    expect(backoffDelay(1, 12_000)).toBe(12_000);
  });

  it("sends 120 parts through a network that fails a third of the time: each acknowledged once, in order", async () => {
    const { kept, store } = memoryStore([...Array(120).keys()]);
    const acknowledged: number[] = [];
    let calls = 0;
    const queue = new UploadQueue(
      store,
      async (p): Promise<SendOutcome> => {
        calls++;
        if (calls % 3 === 0) throw new TypeError("Failed to fetch");
        if (calls % 7 === 0) return { ok: false, retry: true, afterMs: 0 };
        acknowledged.push(p.seq);
        return { ok: true };
      },
      fast,
    );
    await queue.idle();
    expect(kept.size).toBe(0);
    expect(acknowledged).toEqual([...Array(120).keys()]);
    expect(queue.state).toMatchObject({ pending: 0, sent: 120, refused: 0, waiting: false });
  });

  it("sets aside a part refused for good, with its reason, and goes on with the next", async () => {
    const { kept, store } = memoryStore([0, 1, 2]);
    const queue = new UploadQueue(store, async (p) => (p.seq === 1 ? { ok: false, retry: false, code: "meeting_not_recording" } : { ok: true }), fast);
    await queue.idle();
    expect(kept.size).toBe(0);
    expect(queue.state).toMatchObject({ sent: 2, refused: 1, refusal: "meeting_not_recording" });
  });

  it("tries again at once when the network comes back", async () => {
    const { kept, store } = memoryStore([0]);
    let up = false;
    let waits = 0;
    const queue = new UploadQueue(store, async () => (up ? { ok: true } : { ok: false, retry: true }), {
      // A wait that only ends when woken (the browser's `online` event).
      sleep: (_ms, wake) =>
        new Promise<void>((resolve) => {
          waits++;
          wake(resolve);
        }),
    });
    const done = queue.idle();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(queue.state.waiting).toBe(true);
    up = true;
    queue.online();
    await done;
    expect(waits).toBe(1);
    expect(kept.size).toBe(0);
  });
});

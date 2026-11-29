/**
 * The files inside a data export (Mission 07 part 2, docs/SECURITY.md "Export and deletion"): pure, shared
 * by our server and the tests. Every part of an export comes twice — JSON for a machine, Markdown (or CSV for
 * tables) for a person — plus a README in French and English. What reaches here was already read with the
 * person's own session (RLS decided); nothing here reads or decides anything.
 */
import type { MeetingReport } from "@/modules/meetings/rules";

export type ExportKind = "personal" | "company";

/** One file of the ZIP (text or bytes). `stored`: already compressed (a PDF, a picture): kept as is. */
export type ExportFile = { path: string; data: Uint8Array; stored?: boolean };

/** Words the readable files use, in the person's language (messages/*.json → `dataExport.file`). */
export type ExportLabels = {
  you: string;
  assistant: string;
  formerMember: string;
  colleague: string;
  untitled: string;
  createdOn: (date: string) => string;
  sharedWithYou: string;
  client: string;
  files: string;
  personalMemory: string;
  /** The person's own to-dos (the home page, Mission 26). */
  tasks: string;
  memoryEntries: string;
  transcript: string;
  summary: string;
  decisions: string;
  actions: string;
  questions: string;
  members: string;
  clients: string;
  restricted: string;
  open: string;
  archived: string;
  noContent: string;
};

/** The README, in both languages, whatever the person's (messages/{fr,en}.json → `dataExport.readme`). */
export type ReadmeText = { title: string; intro: string; parts: Record<string, string>; formats: string; omitted: string; omittedNone: string; notIncluded: string };

const encoder = new TextEncoder();
export const text = (path: string, body: string): ExportFile => ({ path, data: encoder.encode(body) });
export const json = (path: string, value: unknown): ExportFile => text(path, `${JSON.stringify(value, null, 2)}\n`);

/** A name usable as a file or folder name on every system (accents kept, separators and controls removed). */
export function safeName(raw: string | null | undefined, fallback: string, max = 80): string {
  const cleaned = (raw ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, max)
    .trim();
  return cleaned || fallback;
}

/** A path not used yet in this ZIP: "a.pdf", then "a (2).pdf"… */
export function uniquePath(used: Set<string>, path: string): string {
  let candidate = path;
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  const [stem, ext] = dot > slash + 1 ? [path.slice(0, dot), path.slice(dot)] : [path, ""];
  for (let i = 2; used.has(candidate.toLowerCase()); i++) candidate = `${stem} (${i})${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

/** The day of a timestamp (2026-11-29), for file names. */
export const day = (iso: string) => iso.slice(0, 10);

/** A table as CSV for a spreadsheet: ";" (French Excel) or ",", UTF-8 with a BOM, formulas kept as text. */
export function csv(header: string[], rows: (string | number | null | undefined)[][], separator: ";" | "," = ";"): string {
  const cell = (raw: string | number | null | undefined) => {
    if (raw === null || raw === undefined) return "";
    if (typeof raw === "number") return String(raw);
    const inert = /^[=+\-@\t\r]/.test(raw) && !/^[-+]?\d+([.,]\d+)?$/.test(raw) ? `'${raw}` : raw;
    return inert.includes(separator) || /["\r\n]/.test(inert) ? `"${inert.replace(/"/g, '""')}"` : inert;
  };
  return `﻿${[header, ...rows].map((r) => r.map(cell).join(separator)).join("\r\n")}\r\n`;
}

// ─── Readable files ───────────────────────────────────────────────────────────

export type ExportMessage = {
  seq: number;
  /** Who wrote it, as the person sees it. */
  author: "you" | "assistant" | "colleague" | "former";
  name: string | null;
  model: string | null;
  content: string;
  createdAt: string;
};

export type ExportConversation = {
  id: string;
  title: string | null;
  createdAt: string;
  mine: boolean;
  client: string | null;
  messages: ExportMessage[];
  files: { name: string; size: number }[];
};

const quoteBlock = (body: string) => (body.trim() ? body : "—");

export function conversationMarkdown(c: ExportConversation, labels: ExportLabels, when: (iso: string) => string): string {
  const lines = [`# ${c.title?.trim() || labels.untitled}`, "", `_${labels.createdOn(when(c.createdAt))}_${c.mine ? "" : ` · ${labels.sharedWithYou}`}`];
  if (c.client) lines.push(`${labels.client} : ${c.client}`);
  lines.push("");
  for (const m of c.messages) {
    const who =
      m.author === "you" ? labels.you : m.author === "assistant" ? [labels.assistant, m.model].filter(Boolean).join(" · ") : m.author === "former" ? labels.formerMember : (m.name ?? labels.colleague);
    lines.push(`## ${who} — ${when(m.createdAt)}`, "", quoteBlock(m.content), "");
  }
  if (c.files.length) lines.push(`## ${labels.files}`, "", ...c.files.map((f) => `- ${f.name}`), "");
  return `${lines.join("\n").trimEnd()}\n`;
}

export function notesMarkdown(notes: { content: string; createdAt: string }[], labels: ExportLabels, when: (iso: string) => string): string {
  const body = notes.length ? notes.map((n) => `- ${n.content.replace(/\n+/g, " ")} _(${when(n.createdAt)})_`).join("\n") : labels.noContent;
  return `# ${labels.personalMemory}\n\n${body}\n`;
}

export type ExportEntry = { id: string; space: string; kind: string; status: string; title: string | null; content: string; author: string | null; createdAt: string; updatedAt: string };

export function entriesMarkdown(title: string, entries: ExportEntry[], labels: ExportLabels, when: (iso: string) => string): string {
  if (!entries.length) return `# ${title}\n\n${labels.noContent}\n`;
  const bySpace = new Map<string, ExportEntry[]>();
  for (const e of entries) bySpace.set(e.space, [...(bySpace.get(e.space) ?? []), e]);
  const lines = [`# ${title}`, ""];
  for (const [space, list] of bySpace) {
    lines.push(`## ${space}`, "");
    for (const e of list) {
      lines.push(`### ${e.title?.trim() || labels.untitled}`, "", `_${[e.author ?? labels.formerMember, when(e.createdAt), e.kind, e.status !== "active" ? e.status : null].filter(Boolean).join(" · ")}_`, "", quoteBlock(e.content), "");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export type ExportMeeting = {
  id: string;
  title: string;
  startedAt: string;
  durationMs: number;
  mine: boolean;
  client: string | null;
  report: MeetingReport | null;
  segments: { startMs: number; speaker: string | null; content: string }[];
  actions: { action: string; owner: string | null; due: string | null; done: boolean }[];
};

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

export function meetingMarkdown(m: ExportMeeting, labels: ExportLabels, when: (iso: string) => string): string {
  const lines = [`# ${m.title}`, "", `_${when(m.startedAt)} · ${clock(m.durationMs)}${m.mine ? "" : ` · ${labels.sharedWithYou}`}_`];
  if (m.client) lines.push(`${labels.client} : ${m.client}`);
  lines.push("");
  if (m.report) {
    lines.push(`## ${labels.summary}`, "", quoteBlock(m.report.summary), "");
    if (m.report.decisions.length) lines.push(`## ${labels.decisions}`, "", ...m.report.decisions.map((d) => `- ${d}`), "");
    if (m.report.questions.length) lines.push(`## ${labels.questions}`, "", ...m.report.questions.map((q) => `- ${q}`), "");
  }
  if (m.actions.length) {
    lines.push(`## ${labels.actions}`, "", ...m.actions.map((a) => `- [${a.done ? "x" : " "}] ${[a.action, a.owner, a.due].filter(Boolean).join(" · ")}`), "");
  }
  if (m.segments.length) {
    lines.push(`## ${labels.transcript}`, "", ...m.segments.map((s) => `[${clock(s.startMs)}]${s.speaker ? ` ${s.speaker} :` : ""} ${s.content}`), "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

/** The README: what is inside, in French then in English, and what could not be included. */
export function readme(input: {
  generatedAt: string;
  fr: ReadmeText;
  en: ReadmeText;
  /** Folders present in this export (keys of `ReadmeText.parts`). */
  parts: string[];
  /** Original files left out (too large for the export), by their path in Cendr. */
  omitted: string[];
  /** Parts of the ZIP (1 when it fits in one file). */
  partCount: number;
}): string {
  const section = (t: ReadmeText) =>
    [
      `## ${t.title}`,
      "",
      t.intro,
      "",
      ...input.parts.flatMap((p) => (t.parts[p] ? [`- \`${p}/\` — ${t.parts[p]}`] : [])),
      "",
      t.formats,
      "",
      t.notIncluded,
      "",
      input.omitted.length ? `${t.omitted}\n\n${input.omitted.map((o) => `- ${o}`).join("\n")}` : t.omittedNone,
    ].join("\n");
  const head = `# Cendr — ${input.generatedAt}${input.partCount > 1 ? ` (${input.partCount} ZIP)` : ""}`;
  return `${head}\n\n${section(input.fr)}\n\n---\n\n${section(input.en)}\n`;
}

// ─── Parts ────────────────────────────────────────────────────────────────────

/** What a ZIP entry costs on top of its data (local header and directory record, its name twice). */
export const entryCost = (path: string, bytes: number) => bytes + 2 * encoder.encode(path).byteLength + 128;

/**
 * Splits the original files into ZIP parts under `partBytes` each (the storage's limit per file), the text
 * files (`textBytes`) going into the first part. Files are planned by their declared size before any is
 * downloaded, so one part at a time is held in memory. A file larger than a part never comes here (left out
 * before, and listed in the README).
 */
export function planParts<T extends { path: string; size: number }>(textBytes: number, files: T[], partBytes: number): T[][] {
  const parts: T[][] = [[]];
  let size = textBytes;
  for (const f of files) {
    const cost = entryCost(f.path, f.size);
    if (size + cost > partBytes && (parts.at(-1)!.length > 0 || parts.length > 1 || textBytes > 0)) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1)!.push(f);
    size += cost;
  }
  return parts;
}

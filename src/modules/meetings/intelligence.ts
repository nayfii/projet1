import type { MeetingReport } from "./rules";

/**
 * Cendr Meeting, step B (Mission 25, docs/MEETINGS.md "Step B"): what a person makes from meetings they may
 * read — a follow-up e-mail draft, a brief for the next meeting, a comparison of meetings. Pure: the tasks'
 * instructions, what the model reads (the reports, never the transcripts), and the shapes we keep.
 * Every call goes through the engine with Hide's masking (`server/intelligence-actions.ts`).
 */

export type FollowUpDraft = { subject: string; body: string };
export type NextBrief = { summary: string; actions: { action: string; owner: string | null; due: string | null }[]; questions: string[]; followUps: string[]; agenda: string[] };
export type Comparison = {
  summary: string;
  decisions: { added: string[]; changed: string[]; dropped: string[] };
  actions: { done: string[]; open: string[]; added: string[] };
  questions: { resolved: string[]; open: string[]; added: string[] };
};

/** The tasks' first lines (the simulated provider recognises them). */
export const FOLLOW_UP_TASK = "Task: write a meeting follow-up e-mail.";
export const NEXT_BRIEF_TASK = "Task: prepare the next meeting.";
export const COMPARE_TASK = "Task: compare meetings.";

/** Meetings compared at once, at most (and at least two). */
export const COMPARE_MAX = 5;

const language = (locale: "fr" | "en") => `Write in ${locale === "fr" ? "French" : "English"}.`;

const DRAFT = "What you write is a draft a person reviews. You never send anything. Work only from the minutes below: never invent a fact, a name, a date or a figure.";

/** The follow-up e-mail: from the report, to the people who attended (the company's tone when it set one). */
export function followUpSystem(locale: "fr" | "en", tone: string | null = null): string {
  return [
    FOLLOW_UP_TASK,
    "Write the follow-up e-mail sent to the participants after the meeting, from its minutes below: a short thank-you, the summary in two or three sentences, the decisions, the actions with their owner and due date, the open questions and the next step.",
    "Plain text for an e-mail body: short paragraphs and simple dashes for lists, no Markdown headings or bold. No signature placeholder beyond one closing line.",
    tone ? `Tone: ${tone}` : "",
    DRAFT,
    'Return ONLY JSON: {"subject": "the e-mail subject, at most 120 characters", "body": "the e-mail body"}.',
    language(locale),
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * The brief for the next meeting: the Meeting Prep app's own instructions (with the company's adaptations)
 * where they fit, built from the previous meeting's minutes and the state of its actions.
 */
export function nextBriefSystem(prepInstructions: string, locale: "fr" | "en"): string {
  return [
    NEXT_BRIEF_TASK,
    "",
    prepInstructions,
    "",
    "Here the brief is for the NEXT meeting, built only from the previous meeting's minutes below (and the state of its actions), not from the company knowledge: ignore the sections that would need it.",
    "Sections: where things stand (2 or 3 lines), the actions still due (with owner and due date), the open questions to settle, what to follow up on, and a short proposed agenda.",
    DRAFT,
    'Return ONLY JSON: {"summary": "…", "actions": [{"action": "…", "owner": "name or ?", "due": "date or ?"}], "questions": ["…"], "follow_ups": ["…"], "agenda": ["…"]}. Empty arrays when there is nothing.',
    language(locale),
  ].join("\n");
}

/** What changed between meetings (in date order): decisions, actions, open questions. */
export function compareSystem(locale: "fr" | "en"): string {
  return [
    COMPARE_TASK,
    "Compare the minutes of these meetings, given in date order, and say what changed from the first to the last.",
    "Decisions: added (new in a later meeting), changed (a later meeting changed or reversed it — say how), dropped (no longer mentioned or abandoned). Actions: done (marked done, or said done in a later meeting), still open, added. Open questions: resolved, still open, added.",
    "Name the meeting when it helps (its title or date). Never invent what the minutes do not say; leave a list empty rather than guess.",
    'Return ONLY JSON: {"summary": "2 or 3 lines", "decisions": {"added": [], "changed": [], "dropped": []}, "actions": {"done": [], "open": [], "added": []}, "questions": {"resolved": [], "open": [], "added": []}}.',
    language(locale),
  ].join("\n");
}

/** One meeting's minutes as the model reads them: title, date, kind, report and the state of its actions. */
export function minutesMaterial(meeting: {
  title: string;
  date: string;
  type: string | null;
  report: MeetingReport;
  actions?: { action: string; owner: string | null; due: string | null; done: boolean }[];
}): string {
  const actions = meeting.actions?.length
    ? meeting.actions.map((a) => `- [${a.done ? "done" : "open"}] ${a.action} (${a.owner ?? "?"}, ${a.due ?? "?"})`)
    : meeting.report.actions.map((a) => `- ${a.action} (${a.owner ?? "?"}, ${a.due ?? "?"})`);
  return [
    `Meeting: ${meeting.title}`,
    `Date: ${meeting.date.slice(0, 10)}`,
    meeting.type ? `Type: ${meeting.type}` : "",
    "",
    `Summary: ${meeting.report.summary}`,
    `Decisions:\n${meeting.report.decisions.map((d) => `- ${d}`).join("\n") || "- none"}`,
    `Actions:\n${actions.join("\n") || "- none"}`,
    `Open questions:\n${meeting.report.questions.map((q) => `- ${q}`).join("\n") || "- none"}`,
  ]
    .filter((line, i, all) => line !== "" || all[i - 1] !== "")
    .join("\n");
}

// ─── Reading what the model wrote ─────────────────────────────────────────────

function json(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1)) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const str = (value: unknown, max: number): string => (typeof value === "string" ? value.trim().slice(0, max) : "");
const line = (value: unknown, max: number): string => str(value, max).replace(/\s+/g, " ");
const list = (value: unknown, max = 400): string[] => (Array.isArray(value) ? value.map((v) => line(v, max)).filter(Boolean).slice(0, 30) : []);
const unknownMark = (value: string) => (value === "" || value === "?" ? null : value);
const asObject = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** The model's answer (or a stored draft) → a follow-up e-mail; null when it is not one. */
export function parseFollowUp(value: unknown): FollowUpDraft | null {
  const raw = typeof value === "string" ? json(value) : asObject(value);
  if (!raw) return null;
  const subject = line(raw.subject, 250);
  const body = str(raw.body, 20_000).replace(/\r/g, "");
  return subject && body ? { subject, body } : null;
}

/** The model's answer (or a stored brief) → the next meeting's brief; null when it holds nothing. */
export function parseNextBrief(value: unknown): NextBrief | null {
  const raw = typeof value === "string" ? json(value) : asObject(value);
  if (!raw) return null;
  const actions = Array.isArray(raw.actions)
    ? raw.actions
        .map((a) => asObject(a))
        .map((a) => ({ action: line(a.action, 400), owner: unknownMark(line(a.owner, 120)), due: unknownMark(line(a.due, 60)) }))
        .filter((a) => a.action)
        .slice(0, 30)
    : [];
  const brief: NextBrief = { summary: str(raw.summary, 2000), actions, questions: list(raw.questions), followUps: list(raw.follow_ups ?? raw.followUps), agenda: list(raw.agenda) };
  return brief.summary || brief.actions.length || brief.questions.length || brief.followUps.length || brief.agenda.length ? brief : null;
}

/** The model's answer (or a stored comparison) → what changed; null when it holds nothing. */
export function parseComparison(value: unknown): Comparison | null {
  const raw = typeof value === "string" ? json(value) : asObject(value);
  if (!raw) return null;
  const d = asObject(raw.decisions);
  const a = asObject(raw.actions);
  const q = asObject(raw.questions);
  const out: Comparison = {
    summary: str(raw.summary, 2000),
    decisions: { added: list(d.added), changed: list(d.changed), dropped: list(d.dropped) },
    actions: { done: list(a.done), open: list(a.open), added: list(a.added) },
    questions: { resolved: list(q.resolved), open: list(q.open), added: list(q.added) },
  };
  const any = out.summary || [out.decisions, out.actions, out.questions].some((group) => Object.values(group).some((items) => items.length));
  return any ? out : null;
}

/** A follow-up e-mail as the person may edit it (subject on one line, the body kept as typed). */
export function editedFollowUp(input: { subject: string; body: string }): FollowUpDraft | null {
  return parseFollowUp({ subject: input.subject, body: input.body });
}

/** "a@x.fr, b@y.com; c@z.org" → the addresses, each checked (the mail plugin's schema checks them again). */
export function recipients(text: string): { valid: string[]; invalid: string[] } {
  const items = text
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const email = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i;
  return { valid: [...new Set(items.filter((s) => email.test(s)))].slice(0, 20), invalid: items.filter((s) => !email.test(s)) };
}

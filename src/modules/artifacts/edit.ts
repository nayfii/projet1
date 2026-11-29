/**
 * The chat edits the artifact open in the workspace (docs/CHAT_PARITY.md CP-22, step 16.2). Pure: the same in the
 * browser and on our server.
 *
 * - **Open artifact.** The chat request names the version shown in the panel by where it is written — the n-th
 *   artifact of a message, as its download names it (`ArtifactRef`) —, our server finds it in the history this person
 *   sees (`openArtifactIn`) and tells the model in this turn's context (`buildTurnContext`, never the cached system
 *   prompt): "change X" then rewrites that artifact under its id, as before.
 * - **A selected passage.** Its place in the artifact's text (`PassageRange`, found in the page by `locatePassage`)
 *   goes with the request; our server checks it against the stored artifact and writes it into the person's message
 *   as a block (`serializeSelection`), so Hide masks it with what they typed and a model reads it as data
 *   (`selectionForModel`). The model answers with the new passage only (````artifact-passage````); our server puts
 *   it back in place (`composeEdit`) and stores the answer with the artifact in full: a new version, read by every
 *   download, export and next model like any other.
 */
import { fencesIn } from "@/modules/conversations/blocks/fences";
import { asData } from "@/modules/providers/untrusted";
import { artifactsIn, collectArtifacts, isArtifactKind, serializeArtifact, type Artifact, type ArtifactKind } from "./parse";

/** Where an artifact version is written: the n-th artifact block of a message (as its download names it). */
export type ArtifactRef = { messageId: string; index: number };
/** A passage of an artifact's text: [start, end) in its content (header lines left out). */
export type PassageRange = { start: number; end: number };
export type ArtifactSelection = { key: string; ref: ArtifactRef; range: PassageRange; passage: string };

export const SELECTION_LANGUAGE = "artifact-selection";
export const PASSAGE_LANGUAGE = "artifact-passage";
/** A passage longer than this is no longer "a passage": the person asks for the whole artifact in the chat. */
export const MAX_PASSAGE_CHARS = 8_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** A fence longer than any line of backticks in `text` (at least four, as artifacts use), so its lines stay inside. */
function fenceFor(text: string): string {
  const longest = Math.max(3, ...[...text.matchAll(/^[ \t]*(`{3,})[ \t]*$/gm)].map((m) => m[1].length));
  return "`".repeat(longest + 1);
}

/** The block our server writes after the person's request: which artifact, which passage (its exact text). */
export function serializeSelection(selection: ArtifactSelection): string {
  const fence = fenceFor(selection.passage);
  return [
    `${fence}${SELECTION_LANGUAGE}`,
    `id: ${selection.key}`,
    `of: ${selection.ref.messageId}/${selection.ref.index}`,
    `range: ${selection.range.start}-${selection.range.end}`,
    "",
    selection.passage,
    fence,
  ].join("\n");
}

/** The person's message as stored: their request, then the passage they selected. */
export function withSelection(request: string, selection: ArtifactSelection): string {
  return [request.trim(), serializeSelection(selection)].filter(Boolean).join("\n\n");
}

/** A selection block's inside, read strictly (what our server wrote, still unchanged), or null. */
export function readSelection(inner: string): ArtifactSelection | null {
  const m = /^id: (\S+)\nof: (\S+)\/(\d{1,2})\nrange: (\d{1,7})-(\d{1,7})\n\n([\s\S]*)$/.exec(inner);
  if (!m) return null;
  const [, key, messageId, index, start, end, passage] = m;
  const range = { start: Number(start), end: Number(end) };
  if (!KEY.test(key) || !UUID.test(messageId) || range.end <= range.start || range.end - range.start !== passage.length || passage.length > MAX_PASSAGE_CHARS) return null;
  return { key, ref: { messageId, index: Number(index) }, range, passage };
}

/** The passage of a selection block, leniently: what follows its header lines (Hide may have masked those). */
export function passageOfSelection(inner: string): string {
  const at = inner.indexOf("\n\n");
  return at < 0 ? inner : inner.slice(at + 2);
}

/** How a model reads a selection's passage, whichever model it is: one line, then the passage delimited as data. */
export function selectionForModel(passage: string): string {
  return `[Passage the person selected in the workspace, to change]\n${asData(passage, { source: "artifact", part: "selection" })}`;
}

/** A quick look before reading a message's parts: most messages hold no selection. */
export const MAY_HOLD_SELECTION = new RegExp(`\`{3,}${SELECTION_LANGUAGE}\\b`);

/** The selection a person's message carries (their request before it), or null. */
export function selectionIn(content: string): { request: string; selection: ArtifactSelection } | null {
  if (!MAY_HOLD_SELECTION.test(content)) return null;
  const fence = fencesIn(content).find((f) => f.closed && f.lang === SELECTION_LANGUAGE);
  const selection = fence ? readSelection(fence.inner) : null;
  return fence && selection ? { request: content.slice(0, fence.start).trim(), selection } : null;
}

/** The new passage a model wrote (its first closed ````artifact-passage```` block), with where it is in the answer. */
export function passageIn(answer: string): { start: number; end: number; text: string } | null {
  const fence = fencesIn(answer).find((f) => f.closed && f.lang === PASSAGE_LANGUAGE);
  return fence ? { start: fence.start, end: fence.end, text: fence.inner.replace(/^\n+|\n+$/g, "") } : null;
}

/** What surrounds the passage in the version it changes, and the header the new version is written with. */
export type EditBase = { header: Pick<Artifact, "kind" | "key" | "title" | "lang">; before: string; after: string };

/**
 * The answer with its new passage put back in place: the passage block becomes the artifact written in full under
 * its id (a new version). Null when the answer has no finished passage block (it is then kept as written).
 */
export function composeEdit(answer: string, base: EditBase): string | null {
  const passage = passageIn(answer);
  if (!passage) return null;
  const block = serializeArtifact({ ...base.header, body: base.before + passage.text + base.after });
  return answer.slice(0, passage.start) + block + answer.slice(passage.end);
}

type Row = { id: string; author_type: string; content: string; masked_content?: string | null };

/** The artifact header lines as written (the `id:` line keeps a placeholder, unlike the key made from it). */
function headerAt(markdown: string, index: number): { id: string; title: string; kind: ArtifactKind; lang: string | null } | null {
  const fence = fencesIn(markdown).filter((f) => f.closed && f.lang.startsWith("artifact-") && isArtifactKind(f.lang.slice(9)))[index];
  if (!fence) return null;
  const kind = fence.lang.slice(9) as ArtifactKind;
  const read = (name: string) => new RegExp(`^${name}\\s*:\\s*(.*)$`, "im").exec(fence.inner.split("\n").slice(0, 6).join("\n"))?.[1].trim() ?? "";
  const artifact = artifactsIn(markdown)[index];
  return { id: read("id") || artifact?.key || "", title: artifact?.title ?? "", kind, lang: artifact?.lang ?? null };
}

export type OpenArtifact = {
  ref: ArtifactRef;
  /** As stored (the values people see). */
  artifact: Artifact;
  /** As the model reads that message (masked when Hide masked it): what it may be told of the artifact. */
  view: { id: string; title: string; kind: ArtifactKind; lang: string | null };
  /** The newest version of this artifact in these messages. */
  latest: boolean;
};

/** The artifact a request names, when it is in these messages (the history this person sees), or null. */
export function openArtifactIn(rows: Row[], ref: ArtifactRef): OpenArtifact | null {
  const row = rows.find((r) => r.id === ref.messageId && (r.author_type === "assistant" || r.author_type === "user"));
  const artifact = row ? artifactsIn(row.content)[ref.index] : undefined;
  if (!row || !artifact) return null;
  const versions = collectArtifacts(rows.map((r) => ({ id: r.id, role: r.author_type, content: r.content, createdAt: "" }))).get(artifact.key) ?? [];
  const newest = versions.at(-1);
  const view = headerAt(row.masked_content ?? row.content, ref.index) ?? { id: artifact.key, title: "", kind: artifact.kind, lang: artifact.lang };
  return { ref, artifact, view, latest: newest?.messageId === row.id && newest.index === ref.index };
}

/** A passage of an open artifact, checked against its stored text (null when out of bounds, blank or too long). */
export function selectionOf(open: OpenArtifact, range: PassageRange): ArtifactSelection | null {
  const { body } = open.artifact;
  if (!Number.isInteger(range.start) || !Number.isInteger(range.end) || range.start < 0 || range.end > body.length || range.end <= range.start) return null;
  if (range.end - range.start > MAX_PASSAGE_CHARS) return null;
  const passage = body.slice(range.start, range.end);
  return passage.trim() ? { key: open.artifact.key, ref: open.ref, range, passage } : null;
}

// ─── In the page: a selection in the rendered document, back to its Markdown ──────────────────────────────

const WORD = /[\p{L}\p{N}]/u;

/** Markdown that a page does not show as text: list numbers and marks, link addresses, code fence lines. */
function hiddenSpans(body: string): boolean[] {
  const hidden = new Array<boolean>(body.length).fill(false);
  const hide = (from: number, to: number) => {
    for (let i = from; i < to; i++) hidden[i] = true;
  };
  let offset = 0;
  for (const line of body.split("\n")) {
    const mark = /^[ \t]*(?:>[ \t]*)*(?:\d{1,9}[.)]|[-*+])[ \t]+/.exec(line);
    if (mark) hide(offset, offset + mark[0].length);
    if (/^[ \t]*(?:`{3,}|~{3,})/.test(line)) hide(offset, offset + line.length);
    offset += line.length + 1;
  }
  for (const m of body.matchAll(/\]\(([^)\s]*)(?:\s+"[^"]*")?\)/g)) hide(m.index + 1, m.index + m[0].length);
  return hidden;
}

/** Occurrences of `needle` in `haystack`, overlapping ones included. */
function occurrences(haystack: string, needle: string): number[] {
  const found: number[] = [];
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) found.push(at);
  return found;
}

/**
 * Where a passage selected in the rendered page is in the artifact's Markdown. Letters and digits are compared
 * (what Markdown adds around them — bold marks, list marks, table bars, link addresses — is not on the page);
 * `before` is the page's text before the selection, to tell a repeated passage apart. Punctuation at the selection's
 * edges is kept when the Markdown has it there. Null when the passage cannot be found exactly once in its place.
 */
export function locatePassage(body: string, selected: string, before: string): PassageRange | null {
  const hidden = hiddenSpans(body);
  const positions: number[] = [];
  let source = "";
  for (let i = 0; i < body.length; i++) {
    if (!hidden[i] && WORD.test(body[i])) {
      positions.push(i);
      source += body[i];
    }
  }
  const words = (text: string) => [...text].filter((c) => WORD.test(c)).join("");
  const needle = words(selected);
  if (!needle) return null;
  const prefix = words(before);
  // The selection is the k-th time its letters appear on the page; the Markdown has them in the same order.
  const k = occurrences(prefix + needle, needle).filter((at) => at < prefix.length).length;
  const inSource = occurrences(source, needle);
  const at = inSource[k] ?? (inSource.length === 1 ? inSource[0] : undefined);
  if (at === undefined) return null;
  let start = positions[at];
  let end = positions[at + needle.length - 1] + 1;
  // The selection's own punctuation at its edges ("« ", " €.") when the Markdown has it right there.
  const lead = /^[^\p{L}\p{N}]*/u.exec(selected.trimStart())![0];
  for (let i = lead.length - 1; i >= 0 && start > 0 && body[start - 1] === lead[i]; i--) start--;
  const tail = /[^\p{L}\p{N}]*$/u.exec(selected.trimEnd())![0];
  for (const c of tail) {
    if (body[end] !== c || c === "\n") break;
    end++;
  }
  return { start, end };
}

/** A passage of Markdown as a page shows it, roughly (emphasis, heading and list marks, table bars dropped): to quote it. */
export function plainPassage(passage: string): string {
  return passage
    .replace(/(\*\*|__|`)/g, "")
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d{1,9}[.)])[ \t]+/gm, "")
    .replace(/[ \t]*\|[ \t]*/g, " ")
    .trim();
}

/** A selection in a code view, where the page shows the text as written: its range trimmed of blank lines at its edges. */
export function trimRange(body: string, range: PassageRange): PassageRange | null {
  let { start, end } = range;
  while (start < end && body[start] === "\n") start++;
  while (end > start && /\s/.test(body[end - 1])) end--;
  return end > start ? { start, end } : null;
}

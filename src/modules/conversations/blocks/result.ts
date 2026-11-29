/**
 * A block's result (docs/CHAT_PARITY.md CP-02, step 14.2): what a person did with an interactive block — a quiz's
 * answers and score, flashcards known or to review, a computation — posted to the conversation as their own
 * message (the chat's "post" turn: no AI answer; masked by Hide like anything they type), in a fenced block:
 *
 *     ```result
 *     of: quiz
 *     key: quiz-onboarding
 *     title: Quiz — Onboarding
 *     summary: 7 / 10
 *
 *     1. … (details, optional)
 *     ```
 *
 * The result is plain text the person can read, so it survives anything (a reload, an export, a model switch):
 * whichever model answers next reads it as one compact text (`resultForModel`, through `context.ts`).
 */

export type BlockResult = {
  /** The kind of block it answers ("quiz", "flashcards", "calculator"…). */
  of: string;
  /** The block's id in the conversation, when it has one. */
  key: string | null;
  title: string;
  /** One line: the score, the outcome. */
  summary: string;
  /** What was answered, line by line (optional). */
  details: string;
};

export const RESULT_LANGUAGE = "result";
export const RESULT_LIMITS = { title: 120, summary: 300, details: 8_000 } as const;
export const RESULT_OF = /^[a-z][a-z0-9-]{0,39}$/;
export const RESULT_KEY = /^[a-z0-9][a-z0-9-]{0,59}$/;
/** What the next model reads of the details, at most (the stored message keeps them all). */
const DETAILS_FOR_MODEL = 4_000;

const HEADER = /^(of|key|title|summary)\s*:\s*(.*)$/i;

/** A result block's inside, checked (null when it is not one). */
export function readResult(inner: string): BlockResult | null {
  const lines = inner.replace(/\r\n/g, "\n").split("\n");
  const fields: Record<string, string> = {};
  let i = 0;
  while (i < lines.length && i < 4) {
    const m = HEADER.exec(lines[i].trim());
    if (!m) break;
    fields[m[1].toLowerCase()] = m[2].trim();
    i++;
  }
  const details = lines.slice(i).join("\n").replace(/^\n+/, "").replace(/\s+$/, "");
  const { of = "", key = "", title = "", summary = "" } = fields;
  if (!RESULT_OF.test(of) || (key && !RESULT_KEY.test(key))) return null;
  if (!summary || summary.length > RESULT_LIMITS.summary || title.length > RESULT_LIMITS.title || details.length > RESULT_LIMITS.details) return null;
  return { of, key: key || null, title, summary, details };
}

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

/** The fenced block of a result (a fence longer than any run of backticks in its details, so they stay inside). */
export function serializeResult(result: Pick<BlockResult, "of" | "summary"> & Partial<Pick<BlockResult, "key" | "title" | "details">>): string {
  const details = (result.details ?? "").replace(/\r\n/g, "\n").replace(/\s+$/, "");
  const longest = Math.max(2, ...[...details.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return [
    `${fence}${RESULT_LANGUAGE}`,
    `of: ${result.of}`,
    ...(result.key ? [`key: ${result.key}`] : []),
    ...(result.title && oneLine(result.title) ? [`title: ${oneLine(result.title)}`] : []),
    `summary: ${oneLine(result.summary)}`,
    ...(details ? ["", details] : []),
    fence,
  ].join("\n");
}

/** The message a result is posted as: the person's line (optional), then its block. */
export function postedResult(intro: string, result: Parameters<typeof serializeResult>[0]): string {
  return [intro.trim(), serializeResult(result)].filter(Boolean).join("\n\n");
}

/** How the next model reads a result, whichever model it is: one line, then the details (bounded). */
export function resultForModel(result: BlockResult): string {
  const what = [result.of, result.title ? `"${result.title}"` : null, result.key ? `(id ${result.key})` : null].filter(Boolean).join(" ");
  const details = result.details.length > DETAILS_FOR_MODEL ? `${result.details.slice(0, DETAILS_FOR_MODEL)}…` : result.details;
  return [`[Result posted by the person in the workspace — ${what}: ${result.summary}]`, ...(details ? [details] : [])].join("\n");
}

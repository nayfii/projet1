import { API_MAX_ROWS } from "@/lib/supabase/pages";
import { CHAT_CONTEXT_CAP } from "./context";

/**
 * How much of a conversation one request reads (docs/ARCHITECTURE.md §A6 R2).
 *
 * The database API returns at most 1,000 rows per request. Ordered by `seq`, "the whole conversation"
 * was in fact its 1,000 OLDEST messages: past that, a model lost the most recent history and Regenerate
 * could not find the last answer. Every reader now asks for the most recent window explicitly — newest
 * first, page after page, then put back in order — and stops at a bound in messages and in characters.
 * Older messages are left out and counted (the model is told how many); a summary of them is Mission 10.
 */

/** Messages one chat turn reads at most (the model's budget is usually reached well before). */
export const HISTORY_MAX_MESSAGES = 500;
/**
 * Characters past which older messages cannot fit any model's context: CHAT_CONTEXT_CAP tokens at about
 * 3.5 characters each, with room to spare. Counted on what a model would receive (masked text, files' text).
 */
export const HISTORY_MAX_CHARS = CHAT_CONTEXT_CAP * 4;
/**
 * Rows asked for in the first request: the whole window. Every read of a conversation's messages pays
 * the row-level checks on all its rows (the database scans them, then sorts), so one request for the
 * window costs what the former unranged read cost, and two would cost about twice as much. The character
 * bound then trims what is used; further pages exist only for windows larger than one request.
 */
export const HISTORY_FIRST_PAGE = HISTORY_MAX_MESSAGES;

/**
 * One page of the read: rows with `seq` below `before` (null: the newest), at most `limit`, newest first.
 * Callers annotate their page function with it, so the row type is inferred from the query they build.
 */
export type PageQuery = { before: number | null; limit: number };

export type HistoryWindow<Row> = {
  /** Chronological (oldest first). */
  rows: Row[];
  /** True when nothing older exists: the window is the whole conversation (for this query). */
  complete: boolean;
};

/**
 * Reads the newest rows first (`before`: only rows with a smaller `seq`; one request unless the window is
 * larger than one request returns), until a bound is reached or nothing older exists. `charsOf` measures a row; `mustReach` keeps reading past the character
 * bound until a row it accepts is included (e.g. a person's message, so a very long answer never leaves
 * Regenerate without its question). The row that crosses the character bound is kept.
 */
export async function readNewestFirst<Row extends { seq: number }>(
  page: (query: PageQuery) => PromiseLike<{ data: Row[] | null; error: unknown }>,
  options: {
    maxMessages?: number;
    maxChars?: number;
    charsOf?: (row: NoInfer<Row>) => number;
    mustReach?: (row: NoInfer<Row>) => boolean;
    firstPage?: number;
  } = {},
): Promise<HistoryWindow<Row>> {
  const maxMessages = options.maxMessages ?? HISTORY_MAX_MESSAGES;
  const maxChars = options.maxChars ?? Number.POSITIVE_INFINITY;
  const charsOf = options.charsOf ?? (() => 0);
  const newestFirst: Row[] = [];
  let chars = 0;
  let reached = !options.mustReach;
  let before: number | null = null;
  let limit = Math.min(options.firstPage ?? HISTORY_FIRST_PAGE, maxMessages, API_MAX_ROWS);
  for (;;) {
    const { data, error } = await page({ before, limit });
    if (error || !data) return { rows: newestFirst.reverse(), complete: false };
    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      newestFirst.push(row);
      chars += charsOf(row);
      if (!reached && options.mustReach!(row)) reached = true;
      const full = newestFirst.length >= maxMessages || (chars >= maxChars && reached);
      if (full) {
        // Complete only if this was the last row there is.
        return { rows: newestFirst.reverse(), complete: i === data.length - 1 && data.length < limit };
      }
    }
    if (data.length < limit) return { rows: newestFirst.reverse(), complete: true };
    before = data[data.length - 1].seq;
    limit = Math.min(maxMessages - newestFirst.length, API_MAX_ROWS);
  }
}

/** What a model would receive of one stored message: its (masked) text and its files' (masked) text. */
export function modelChars(row: {
  content: string;
  masked_content?: string | null;
  attachments?: unknown;
}): number {
  const files = Array.isArray(row.attachments) ? (row.attachments as { extracted_text?: string | null; masked_text?: string | null }[]) : [];
  return (row.masked_content ?? row.content).length + files.reduce((n, a) => n + (a.masked_text ?? a.extracted_text ?? "").length, 0);
}

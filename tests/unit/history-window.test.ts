import { describe, expect, it } from "vitest";
import { API_MAX_ROWS, readPages, readPagesAtOnce } from "@/lib/supabase/pages";
import { HISTORY_FIRST_PAGE, HISTORY_MAX_MESSAGES, modelChars, readNewestFirst, type PageQuery } from "@/modules/conversations/history-window";
import { buildChatContext } from "@/modules/conversations/context";

/**
 * Mission 07 (docs/ARCHITECTURE.md §A6 R2): the database API returns at most 1,000 rows per request.
 * A conversation is read newest first, bounded in messages and characters; other lists page.
 */
type Row = { seq: number; author_type: "user" | "assistant"; content: string };

/** A conversation of `count` messages in a fake database that, like ours, caps a request at 1,000 rows. */
function conversation(count: number, content = (seq: number) => `message ${seq}`) {
  const rows: Row[] = Array.from({ length: count }, (_, i) => ({ seq: i + 1, author_type: i % 2 === 0 ? "user" : "assistant", content: content(i + 1) }));
  const requests: PageQuery[] = [];
  const page = async (q: PageQuery) => {
    requests.push(q);
    const older = rows.filter((r) => q.before === null || r.seq < q.before).sort((a, b) => b.seq - a.seq);
    return { data: older.slice(0, Math.min(q.limit, API_MAX_ROWS)), error: null };
  };
  return { rows, page, requests };
}

describe("reading the most recent history", () => {
  it("reads a short conversation whole, in one request, oldest first", async () => {
    const c = conversation(30);
    const window = await readNewestFirst(c.page);
    expect(window.complete).toBe(true);
    expect(window.rows.map((r) => r.seq)).toEqual(c.rows.map((r) => r.seq));
    expect(c.requests).toEqual([{ before: null, limit: HISTORY_FIRST_PAGE }]);
  });

  it("keeps the NEWEST messages of a long conversation (the API's 1,000 rows used to be the oldest)", async () => {
    const c = conversation(1_500);
    const window = await readNewestFirst(c.page);
    expect(window.complete).toBe(false);
    expect(window.rows).toHaveLength(HISTORY_MAX_MESSAGES);
    expect(window.rows.at(-1)!.seq).toBe(1_500);
    expect(window.rows[0].seq).toBe(1_500 - HISTORY_MAX_MESSAGES + 1);
    // Chronological, no gap, no duplicate: pages follow each other by `seq`.
    expect(window.rows.every((r, i) => i === 0 || r.seq === window.rows[i - 1].seq + 1)).toBe(true);
    // One request: every read of a conversation pays the row-level checks on all its rows.
    expect(c.requests).toEqual([{ before: null, limit: HISTORY_FIRST_PAGE }]);
    expect(HISTORY_FIRST_PAGE).toBe(HISTORY_MAX_MESSAGES);
  });

  it("pages follow each other by seq when the window is larger than one request", async () => {
    const c = conversation(2_000);
    const window = await readNewestFirst(c.page, { maxMessages: 1_500, firstPage: 600 });
    expect(window.rows).toHaveLength(1_500);
    expect(window.rows[0].seq).toBe(501);
    expect(window.rows.every((r, i) => i === 0 || r.seq === window.rows[i - 1].seq + 1)).toBe(true);
    expect(c.requests).toEqual([
      { before: null, limit: 600 },
      { before: 1_401, limit: 900 },
    ]);
  });

  it("stops at the character bound, and says when nothing older exists", async () => {
    const c = conversation(300, () => "x".repeat(1_000));
    const window = await readNewestFirst(c.page, { maxChars: 50_000, charsOf: (r) => r.content.length });
    expect(window.rows).toHaveLength(50);
    expect(window.rows.at(-1)!.seq).toBe(300);
    expect(window.complete).toBe(false);
    const whole = await readNewestFirst(conversation(40, () => "x").page, { maxChars: 50_000, charsOf: (r) => r.content.length });
    expect(whole.complete).toBe(true);
    expect(whole.rows).toHaveLength(40);
  });

  it("past the character bound, keeps reading until a person's message is in (Regenerate needs the question)", async () => {
    // A huge answer last: alone it is over the bound, but its question comes with it.
    const c = conversation(10, (seq) => (seq === 10 ? "y".repeat(10_000) : "short"));
    const window = await readNewestFirst(c.page, { maxChars: 1_000, charsOf: (r) => r.content.length, mustReach: (r) => r.author_type === "user" });
    expect(window.rows.map((r) => r.seq)).toEqual([9, 10]);
    expect(window.rows[0].author_type).toBe("user");
  });

  it("a failed request ends the read with what was read (as an unranged query returned nothing)", async () => {
    const window = await readNewestFirst(async () => ({ data: null, error: new Error("down") }));
    expect(window).toEqual({ rows: [], complete: false });
  });

  it("measures what a model receives: masked text and files' text", () => {
    expect(modelChars({ content: "abcd", masked_content: null, attachments: [] })).toBe(4);
    expect(modelChars({ content: "abcd", masked_content: "[X]", attachments: [{ extracted_text: "12345", masked_text: null }, { extracted_text: "123", masked_text: "1" }] })).toBe(3 + 5 + 1);
  });
});

describe("lists longer than one request", () => {
  const table = Array.from({ length: 2_345 }, (_, i) => ({ id: i }));
  const page = (from: number, to: number) => Promise.resolve({ data: table.slice(from, to + 1), error: null });

  it("reads every row, page after page", async () => {
    expect(await readPages(page)).toHaveLength(2_345);
    expect((await readPages(page)).at(-1)).toEqual({ id: 2_344 });
  });

  it("stops at an explicit bound", async () => {
    expect(await readPages(page, { max: 1_200 })).toHaveLength(1_200);
    expect(await readPages(page, { pageSize: 100, max: 250 })).toHaveLength(250);
  });

  it("returns what it read when a page fails", async () => {
    let calls = 0;
    const flaky = (from: number, to: number) => Promise.resolve(++calls === 2 ? { data: null, error: new Error("x") } : { data: table.slice(from, to + 1), error: null });
    expect(await readPages(flaky)).toHaveLength(API_MAX_ROWS);
  });

  it("reads the pages after the first side by side once it knows how many rows there are (Mission 28 pass 2)", async () => {
    const asked: number[] = [];
    let open = 0;
    let most = 0;
    const counted = async (from: number, to: number) => {
      asked.push(from);
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 5));
      open--;
      return { data: table.slice(from, to + 1), error: null, count: table.length };
    };
    const rows = await readPagesAtOnce(counted);
    expect(rows).toEqual(table);
    expect(asked).toEqual([0, 1_000, 2_000]);
    expect(most).toBe(2);
    // One page: one request. A failed later page ends the read with the rows before it.
    expect(await readPagesAtOnce(async (from, to) => ({ data: table.slice(0, 10).slice(from, to + 1), error: null, count: 10 }))).toHaveLength(10);
    const failing = async (from: number, to: number) => (from === 1_000 ? { data: null, error: new Error("x"), count: null } : { data: table.slice(from, to + 1), error: null, count: table.length });
    expect(await readPagesAtOnce(failing)).toHaveLength(API_MAX_ROWS);
  });
});

describe("the context counts messages left unread", () => {
  it("adds the messages beyond the window to those the budget left out, and tells the model", () => {
    const history = [
      { role: "user" as const, text: "first kept" },
      { role: "assistant" as const, text: "answer" },
      { role: "user" as const, text: "latest" },
    ];
    const context = buildChatContext({ system: "S", history, budgetTokens: 10_000, omittedBefore: 700 });
    expect(context.omittedMessages).toBe(700);
    // Said with the newest message, before the person's words (Mission 10, R7).
    const [note, latest] = context.messages.at(-1)!.content as { text: string }[];
    expect(note.text).toContain("the 700 oldest message(s) of this conversation were left out");
    expect(latest).toEqual({ type: "text", text: "latest" });
    expect(buildChatContext({ system: "S", history, budgetTokens: 10_000 }).omittedMessages).toBe(0);
  });
});

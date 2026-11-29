import { DATA_RULE, asData } from "@/modules/providers/untrusted";

/**
 * A conversation's summary (Mission 10): when a conversation no longer fits the model's budget, its earlier
 * part is given as a compact summary instead of being left out. Computed in the background after a turn
 * (`server/summary.ts`, one light-model call), stored, used by the next turns (`context.ts`), and deleted by
 * the database as soon as a message it covers changes or disappears. Pure rules here.
 *
 * A summary covers the messages `fromSeq`…`throughSeq` that every current participant may see: in a group it
 * starts where the shared history starts (`contextFrom`), and one made for another set of participants is
 * not used (a newcomer never gets, even summarised, what was said before their arrival).
 */

export type ConversationSummary = {
  fromSeq: number;
  throughSeq: number;
  /** Messages it stands for. */
  messageCount: number;
  /** As the model wrote it: Hide's placeholders, never real values. */
  content: string;
};

/** A summary is refreshed when this many messages left out are not in it yet (or when there is none). */
export const SUMMARY_MIN_GAP_MESSAGES = 10;
/** Characters of messages one summary call reads at most (oldest first: later calls take the rest). */
export const SUMMARY_INPUT_CHARS = 60_000;
/** One message is cut to this many characters in a summary's input. */
export const SUMMARY_MESSAGE_CHARS = 4_000;
/** Length of the summary the model is asked for. */
export const SUMMARY_MAX_OUTPUT_TOKENS = 900;

/** The summary this turn may use: made for the same shared history, ending before the newest message. */
export function usableSummary(summary: ConversationSummary | null, contextFrom: number, newestSeq: number): ConversationSummary | null {
  if (!summary || !summary.content.trim()) return null;
  if (summary.fromSeq !== contextFrom) return null;
  if (summary.throughSeq < summary.fromSeq || summary.throughSeq >= newestSeq) return null;
  return summary;
}

/** What remains to summarise before the first message the model received in full (`keepFromSeq`), or null. */
export function summaryWork(summary: ConversationSummary | null, contextFrom: number, keepFromSeq: number): { fromSeq: number; afterSeq: number; throughSeq: number } | null {
  const through = keepFromSeq - 1;
  const current = summary && summary.fromSeq === contextFrom ? summary : null;
  const after = current ? current.throughSeq : contextFrom - 1;
  if (through <= after) return null;
  // A summary that exists is refreshed only once enough messages are missing from it.
  if (current && through - after < SUMMARY_MIN_GAP_MESSAGES) return null;
  return { fromSeq: contextFrom, afterSeq: after, throughSeq: through };
}

export const SUMMARY_SYSTEM = [
  "Task: summarise a conversation.",
  "You write a compact summary of the earlier part of a conversation between employees of a company and their AI assistant, so the assistant can continue the conversation without its full text.",
  "Keep what will still matter: the goal, facts and figures given, decisions, constraints, open questions, what was produced (documents, drafts, tables) and the preferences expressed. Leave out greetings, thanks and repetitions.",
  "Keep placeholders such as [CLIENT_1] or [IBAN_2] exactly as written; never guess what they stand for.",
  "If an earlier summary is given, merge it with the new messages into ONE summary.",
  "Write in the conversation's language, as short bullet points, at most 250 words. Return only the summary.",
  DATA_RULE,
].join("\n");

/** The model's input: the earlier summary (if any), then the messages, oldest first, as data. */
export function summaryRequest(previous: string | null, messages: { author: "person" | "assistant"; text: string }[]): string {
  const transcript = messages.map((m) => `${m.author === "person" ? "Person" : "Assistant"}: ${m.text.slice(0, SUMMARY_MESSAGE_CHARS)}`).join("\n");
  return [
    ...(previous ? [`Earlier summary:\n${asData(previous, { source: "conversation", part: "summary" })}`, ""] : []),
    `Messages:\n${asData(transcript, { source: "conversation" })}`,
  ].join("\n");
}

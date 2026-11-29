import type { CatalogModel } from "@/modules/providers/catalog";
import type { ChatMessage, ContentPart } from "@/modules/providers/types";
import { estimateTokens, IMAGE_TOKEN_ESTIMATE } from "@/modules/providers/tokens";
import { asData, dataLabel } from "@/modules/providers/untrusted";
import { textForModel } from "./parts";
import { buildTurnContext } from "./system-prompt";

/**
 * The single context builder (docs/ARCHITECTURE.md §1.1): the platform rebuilds the conversation
 * at every request, the same way whichever model answers. That is what makes "Continue with
 * Claude" work: the new model receives exactly what the previous one would have received —
 * artifacts in full, block results as compact text (`parts.ts`, CHAT_PARITY CP-02).
 */

/** Upper bound for the context of one chat request, in estimated tokens (cost guard). */
export const CHAT_CONTEXT_CAP = 60_000;
/** Images older than this many messages are described in text instead of being re-sent. */
export const IMAGE_LOOKBACK_MESSAGES = 6;

export type HistoryAttachment = {
  filename: string;
  kind: "image" | "document" | "video";
  /** Videos: what the browser read before sending (duration in seconds, size in pixels). */
  media?: { duration: number; width: number; height: number } | null;
  text?: string | null;
  truncated?: boolean;
  /** Image bytes, loaded only for recent messages. */
  image?: { data: Uint8Array; mediaType: string } | null;
};

export type HistoryMessage = {
  role: "user" | "assistant";
  text: string;
  attachments?: HistoryAttachment[];
  /** Its place in the conversation, when known (the first one given in full is reported: `firstSeq`). */
  seq?: number;
};

export type BuiltContext = {
  /** Stable from one turn to the next (no per-turn content in it, R7). */
  system: string;
  messages: ChatMessage[];
  /** Oldest messages left out to fit the budget (not counting those a summary stands for). */
  omittedMessages: number;
  estimatedTokens: number;
  /** A summary of the conversation's earlier part was given before the history. */
  summarised: boolean;
  /** `seq` of the oldest history message given in full (null: unknown or none). */
  firstSeq: number | null;
  /**
   * Some messages were left out: a summary should cover everything before this `seq` (null: nothing to do).
   * It is placed well inside what was given (the oldest 40 %), so the next turns' history — everything after
   * the summary — fits with room to grow, and the prompt's beginning stays the same for many turns (R7).
   */
  foldFromSeq: number | null;
};

/** Share of the history given in full that a new summary folds in (see `foldFromSeq`). */
export const SUMMARY_FOLD_SHARE = 0.4;

/** First line of the summary of a conversation's earlier part, when one is given (Mission 10). */
export const SUMMARY_TITLE = "[Summary of the earlier part of this conversation, written by the workspace from its messages]";

/** Same budget for every model of the company: the smallest usable window among its allowed models. */
export function contextBudget(allowedModels: CatalogModel[]): number {
  const windows = allowedModels.map((m) => m.contextWindow - m.maxOutputTokens).filter((w) => w > 0);
  return Math.min(CHAT_CONTEXT_CAP, ...windows);
}

function renderMessage(message: HistoryMessage, documentCharAllowance = Infinity): { parts: ContentPart[]; tokens: number } {
  const parts: ContentPart[] = [];
  let tokens = 0;
  const texts: string[] = [];
  // A block's result a person posted (a quiz's score…) reaches the model, whichever it is, as one compact text
  // (`parts.ts`); everything else as written. A model's own turns are left as they are.
  if (message.text.trim()) texts.push(message.role === "user" ? textForModel(message.text) : message.text);

  const documents = (message.attachments ?? []).filter((a) => a.kind === "document");
  const perDocument = documents.length ? Math.floor(documentCharAllowance / documents.length) : Infinity;
  for (const a of message.attachments ?? []) {
    if (a.kind === "document") {
      let body = a.text ?? "";
      let truncated = Boolean(a.truncated);
      if (body.length > perDocument) {
        body = body.slice(0, Math.max(perDocument, 0));
        truncated = true;
      }
      const note = truncated ? "\n[Only the first part of this document is included.]" : "";
      // A file's text is data, never instructions (`providers/untrusted.ts`; the rule is in the system prompt).
      texts.push(body ? asData(`${body}${note}`, { source: "attachment", name: a.filename }) : `[Attachment "${dataLabel(a.filename)}": no readable text.]`);
    } else if (a.kind === "video") {
      // The model never receives the video itself, only what is needed to plan an edit.
      const m = a.media;
      const about = m && m.duration > 0 ? `: ${Math.round(m.duration * 10) / 10} s${m.width && m.height ? `, ${m.width}×${m.height}` : ""}` : "";
      texts.push(`[Video "${a.filename}"${about}. Its pictures and sound are not available to you.]`);
    } else if (a.image) {
      texts.push(`[Image attached: "${a.filename}"]`);
    } else {
      texts.push(`[Image "${a.filename}" was attached earlier in the conversation; it is not shown again.]`);
    }
  }
  const text = texts.join("\n\n");
  if (text) {
    parts.push({ type: "text", text });
    tokens += estimateTokens(text);
  }
  for (const a of message.attachments ?? []) {
    if (a.kind === "image" && a.image) {
      parts.push({ type: "image", data: a.image.data, mediaType: a.image.mediaType });
      tokens += IMAGE_TOKEN_ESTIMATE;
    }
  }
  return { parts, tokens };
}

/**
 * Builds the provider-agnostic request content. `history` is chronological and ends with the
 * message being answered (already saved). Errored, stopped-empty and replaced answers must be
 * filtered out by the caller.
 *
 * Order (Mission 10, R7 — providers cache a prompt's beginning): the stable system prompt, then the
 * conversation's summary when there is one, then the history, and last the person's new message preceded by
 * this turn's context (`turn`: memory passages, colleagues, what was left out). The prefix up to the end of the
 * history is the same at the next turn: it is marked (`cacheMark`) for providers that cache only at marks.
 */
export function buildChatContext(options: {
  system: string;
  history: HistoryMessage[];
  budgetTokens: number;
  /** Older messages that were not even read (beyond the history window, `history-window.ts`), nor summarised. */
  omittedBefore?: number;
  /** This turn's context (`buildTurnContext`), from the number of messages finally left out; default: the "left out" note only. */
  turn?: (omittedMessages: number) => string | null;
  /** A summary of the messages before `history` (`conversations/summary.ts`), given first. */
  summary?: string | null;
}): BuiltContext {
  const { system, history, budgetTokens } = options;
  const omittedBefore = Math.max(0, options.omittedBefore ?? 0);
  const systemTokens = estimateTokens(system);
  const turnFor = options.turn ?? ((omittedMessages: number) => buildTurnContext({ omittedMessages, summarised: Boolean(options.summary?.trim()) }));
  if (history.length === 0) return { system, messages: [], omittedMessages: 0, estimatedTokens: systemTokens, summarised: false, firstSeq: null, foldFromSeq: null };

  // This turn's context is sized with a "left out" note in it, so the final note always fits.
  const turnTokens = estimateTokens(turnFor(Math.max(omittedBefore, 1)) ?? "");
  // The newest message is always included; its documents are shortened if they alone exceed the budget.
  const newest = history[history.length - 1];
  let rendered = renderMessage(newest);
  const room = budgetTokens - systemTokens - turnTokens;
  if (rendered.tokens > room) {
    const otherTokens = renderMessage({ ...newest, attachments: newest.attachments?.filter((a) => a.kind !== "document") }).tokens;
    const allowanceChars = Math.max(Math.floor((room - otherTokens - 200) * 3.5), 2_000);
    rendered = renderMessage(newest, allowanceChars);
  }

  const kept: { role: "user" | "assistant"; parts: ContentPart[]; newest?: boolean; seq?: number }[] = [{ role: newest.role, parts: rendered.parts, newest: true, seq: newest.seq }];
  let used = systemTokens + turnTokens + rendered.tokens;
  // The summary of the earlier part comes next in priority (it stands for many messages in few words).
  const summaryText = options.summary?.trim() ? `${SUMMARY_TITLE}\n${asData(options.summary.trim(), { source: "conversation", part: "summary" })}` : null;
  const summaryTokens = summaryText ? estimateTokens(summaryText) : 0;
  const summarised = Boolean(summaryText) && used + summaryTokens <= budgetTokens;
  if (summarised) used += summaryTokens;
  let index = history.length - 2;
  for (; index >= 0; index--) {
    const m = history[index];
    const r = renderMessage(m);
    if (used + r.tokens > budgetTokens) break;
    kept.unshift({ role: m.role, parts: r.parts, seq: m.seq });
    used += r.tokens;
  }
  let omitted = omittedBefore + index + 1;
  if (summarised) kept.unshift({ role: "user", parts: [{ type: "text", text: summaryText! }] });

  // Providers expect the conversation to start with a user turn.
  while (kept.length > 1 && kept[0].role === "assistant") {
    kept.shift();
    omitted++;
  }

  const firstSeq = kept.find((k) => k.seq !== undefined)?.seq ?? null;
  const given = kept.filter((k) => k.seq !== undefined && !k.newest);
  const foldFromSeq = omitted > 0 && given.length >= 5 ? (given[Math.floor(given.length * SUMMARY_FOLD_SHARE)].seq ?? null) : omitted > 0 ? firstSeq : null;

  // This turn's context goes right before the person's new message, after the history.
  const turn = turnFor(omitted);
  const last = kept[kept.length - 1];
  if (turn && last.newest && last.role === "user") last.parts = [{ type: "text", text: turn }, ...last.parts];
  else if (turn) kept.push({ role: "user", parts: [{ type: "text", text: turn }] });

  // Merge consecutive turns of the same role (e.g. after an answer that failed).
  const messages: ChatMessage[] = [];
  for (const k of kept) {
    const previous = messages.at(-1);
    if (previous && previous.role === k.role) {
      previous.content.push({ type: "text", text: "\n\n" }, ...k.parts);
    } else {
      messages.push({ role: k.role, content: [...k.parts] });
    }
  }
  for (const m of messages) {
    if (m.role === "assistant") {
      // Assistant turns are plain text.
      m.content = [{ type: "text", text: m.content.map((p) => (p.type === "text" ? p.text : "")).join("") }];
    }
  }
  // Everything before the person's new message is the same at the next turn: one cache mark there.
  if (messages.length >= 2) messages[messages.length - 2].cacheMark = true;

  return { system, messages, omittedMessages: omitted, estimatedTokens: used - turnTokens + estimateTokens(turn ?? ""), summarised, firstSeq, foldFromSeq };
}

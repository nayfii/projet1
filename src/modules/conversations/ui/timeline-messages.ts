import type { Span } from "@/modules/hide/categories";
import type { TimelineMessage } from "../types";

/**
 * The person's message as it shows while it is sent ("pending-user"): replaced by the saved message once
 * the server answers (`confirmPending`), or taken back if the request is refused.
 */
export function pendingUserMessage(content: string, author: { id: string; name: string | null }, attachments: TimelineMessage["attachments"] = []): TimelineMessage {
  return {
    id: "pending-user",
    seq: Number.MAX_SAFE_INTEGER,
    role: "user",
    content,
    status: "complete",
    errorCode: null,
    createdAt: new Date().toISOString(),
    author,
    model: null,
    routing: null,
    omittedMessages: 0,
    attachments,
    sources: [],
    maskedContent: null,
    hideCounts: null,
    hideSpans: [],
    contextLimited: false,
    suggestedColleagues: [],
    webSources: [],
    confrontation: null,
  };
}

/** Swaps the "pending-user" placeholder for the saved message (Hide: what the AI received, protected spans). */
export function confirmPending(
  list: TimelineMessage[],
  saved: { id: string; seq: number; masked: { content: string | null; counts: TimelineMessage["hideCounts"]; spans: Span[] } | null },
): TimelineMessage[] {
  return list
    .filter((m) => m.id !== saved.id)
    .map((m) =>
      m.id === "pending-user"
        ? { ...m, id: saved.id, seq: saved.seq, maskedContent: saved.masked?.content ?? null, hideCounts: saved.masked?.counts ?? null, hideSpans: saved.masked?.spans ?? [] }
        : m,
    );
}

/**
 * Real time: merges reloaded messages. `requested` ids that came back empty are gone for this person
 * (an answer replaced by Regenerate). The answer streaming in this browser and the viewer's own message
 * being sent are left to the stream.
 */
export function mergeMessages(list: TimelineMessage[], requested: string[], fresh: TimelineMessage[], live: string | null, meId: string): TimelineMessage[] {
  const next = [...list];
  for (const id of requested) {
    if (id === live) continue;
    const message = fresh.find((m) => m.id === id);
    const index = next.findIndex((m) => m.id === id);
    if (!message) {
      if (index >= 0) next.splice(index, 1);
    } else if (index >= 0) {
      next[index] = message;
    } else if (!(message.role === "user" && message.author?.id === meId && next.some((m) => m.id === "pending-user"))) {
      next.push(message);
    }
  }
  return next.sort((a, b) => a.seq - b.seq);
}

/** What a browser shows of a conversation: its last saved message, and the answers it saw being written. */
export type Shown = { lastSeq: number; unfinished: string[] };

/** The message being sent and the answer streaming in this browser are left to the stream. */
export function shownOf(list: TimelineMessage[], live: string | null): Shown {
  const saved = list.filter((m) => m.id !== "pending-user" && m.id !== live && Number.isSafeInteger(m.seq) && m.seq < Number.MAX_SAFE_INTEGER);
  return { lastSeq: saved.reduce((last, m) => Math.max(last, m.seq), 0), unfinished: saved.filter((m) => m.status === "streaming").map((m) => m.id) };
}

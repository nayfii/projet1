"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ClipboardListIcon, GraduationCapIcon, LayersIcon, ListChecksIcon } from "lucide-react";
import { fencesIn } from "../../blocks/fences";
import { MAY_HOLD_RESULT, readResult, RESULT_LANGUAGE, type BlockResult } from "../../blocks/result";

/** What a block posts (`result.ts`); the server writes it as a ```result block after the person's line. */
export type ResultToPost = Pick<BlockResult, "of" | "summary"> & Partial<Pick<BlockResult, "key" | "title" | "details" | "state">>;

/**
 * Interactive blocks and the conversation (docs/CHAT_PARITY.md CP-11, CP-12, step 15.2; CP-13, step 15.3), provided by
 * the chat: the viewer's latest result for each block (shown again after a reload or a model switch) and the way to
 * post one (the chat's silent "post" turn: the viewer's own message, masked by Hide, no AI answer; a filled form
 * with `answer`: the AI continues, in a group only when the message mentions it). Absent outside a conversation: the
 * blocks still work, without recording.
 */
export type BlockResultsApi = {
  /** The latest result the viewer posted for this block (by kind and key), or null. */
  latest: (of: string, key: string) => BlockResult | null;
  /** Posts a result as the viewer's own message; false when it was not saved. `answer`: the AI answers it (a filled form). */
  post: (intro: string, result: ResultToPost, options?: { answer?: boolean }) => Promise<boolean>;
  /** An answer is being written: posting waits. */
  busy: boolean;
  /** The viewer can only read this conversation. */
  readOnly: boolean;
  /** A group conversation: the AI answers a posted form only when its message mentions it. */
  group?: boolean;
};
export const BlockResultsContext = React.createContext<BlockResultsApi | null>(null);

/** A message holding results: the person's own words around them, and the results in order. */
export type PostedResults = { intro: string; results: BlockResult[] };

const read = new WeakMap<object, PostedResults | null>();

/** The results a message holds (most hold none: a regular expression first; kept per message object). */
export function postedResults(message: { content: string }): PostedResults | null {
  if (read.has(message)) return read.get(message)!;
  let found: PostedResults | null = null;
  if (MAY_HOLD_RESULT.test(message.content)) {
    const results: BlockResult[] = [];
    let intro = "";
    let at = 0;
    for (const fence of fencesIn(message.content)) {
      if (!fence.closed || fence.lang !== RESULT_LANGUAGE) continue;
      const result = readResult(fence.inner);
      if (!result) continue;
      intro += message.content.slice(at, fence.start);
      at = fence.end;
      results.push(result);
    }
    intro += message.content.slice(at);
    if (results.length) found = { intro: intro.trim(), results };
  }
  read.set(message, found);
  return found;
}

/** The same map as long as the results do not change (so the blocks that read it are not drawn again for nothing). */
let last: { author: string; signature: string; latest: Map<string, BlockResult> } | null = null;

/** The latest result per block (kind and key) posted by `authorId`, in the conversation's order. */
export function latestResults(messages: readonly { role: string; content: string; author?: { id: string } | null }[], authorId: string): Map<string, BlockResult> {
  const latest = new Map<string, BlockResult>();
  for (const message of messages) {
    if (message.role !== "user" || (message.author && message.author.id !== authorId)) continue;
    for (const result of postedResults(message)?.results ?? []) if (result.key) latest.set(`${result.of}:${result.key}`, result);
  }
  const signature = [...latest].map(([key, r]) => `${key}=${r.state ?? ""}=${r.summary}`).join("|");
  if (last && last.author === authorId && last.signature === signature) return last.latest;
  last = { author: authorId, signature, latest };
  return latest;
}

const ICONS = { quiz: ListChecksIcon, flashcards: LayersIcon, form: ClipboardListIcon } as const;

/** A posted result in the conversation: what it answers, the score, the details folded (a filled form's open). */
export function ResultCard({ result }: { result: BlockResult }) {
  const t = useTranslations("chat.blocks.result");
  const kind = result.of === "quiz" || result.of === "flashcards" || result.of === "form" ? result.of : "other";
  const Icon = kind === "other" ? GraduationCapIcon : ICONS[kind];
  return (
    <div data-testid="result-card" className="w-full max-w-[80%] rounded-2xl border bg-card px-4 py-3 text-[14px] sm:w-auto sm:min-w-72">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5 shrink-0" />
        <span className="truncate">{result.title ? `${t(`kind.${kind}`)} · ${result.title}` : t(`kind.${kind}`)}</span>
      </p>
      <p className="mt-1 text-[15px] font-semibold tabular-nums">{result.summary}</p>
      {result.details ? (
        <details className="mt-1.5" open={kind === "form"}>
          <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">{t("details")}</summary>
          <p className="mt-2 whitespace-pre-wrap break-words text-[13px] leading-relaxed">{result.details}</p>
        </details>
      ) : null}
    </div>
  );
}

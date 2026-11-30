import "server-only";
import type { UserClient } from "@/lib/supabase/server";
import { HISTORY_MAX_CHARS, modelChars, readNewestFirst, type PageQuery } from "../history-window";

/**
 * How many characters a chat turn would send as history (its messages and their files' text), read with the person's
 * session (RLS: only what they may see), up to the message `uptoSeq` when given. The same window and the same count as
 * the chat turn (`chat-service.ts`), so an estimate shown before running agrees with the check made when it runs
 * (Confronter, deep research).
 */
export async function historyChars(supabase: UserClient, conversationId: string, uptoSeq: number | null): Promise<number> {
  const { rows } = await readNewestFirst(
    ({ before, limit }: PageQuery) => {
      let query = supabase
        .from("messages")
        .select("seq, author_type, content, masked_content, attachments:conversation_attachments!conversation_attachments_message_id_conversation_id_fkey(extracted_text, masked_text)")
        .eq("conversation_id", conversationId)
        .is("superseded_at", null);
      if (uptoSeq !== null) query = query.lte("seq", uptoSeq);
      if (before !== null) query = query.lt("seq", before);
      return query.order("seq", { ascending: false }).limit(limit);
    },
    { maxChars: HISTORY_MAX_CHARS, charsOf: modelChars, mustReach: (r) => r.author_type === "user" },
  );
  return rows.reduce((n, r) => n + r.content.length + (r.attachments ?? []).reduce((m, a) => m + (a.extracted_text?.length ?? 0), 0), 0);
}

import "server-only";
import type { UserClient } from "@/lib/supabase/server";
import { readNewestFirst, type PageQuery } from "../history-window";

/**
 * The end of a conversation for a one-shot AI task (tool draft, handover, memory suggestions), read
 * newest first until `maxChars` characters of text (R2: an unranged read returned the 1,000 oldest
 * messages, so these tasks worked on the beginning of a long conversation). Chronological, replaced
 * answers left out. Each row costs a little more than its text: the label written before it.
 */
export async function recentMessages(supabase: UserClient, conversationId: string, maxChars: number) {
  const { rows } = await readNewestFirst(
    ({ before, limit }: PageQuery) => {
      let query = supabase
        .from("messages")
        .select("seq, author_type, author_id, content, masked_content, status")
        .eq("conversation_id", conversationId)
        .is("superseded_at", null);
      if (before !== null) query = query.lt("seq", before);
      return query.order("seq", { ascending: false }).limit(limit);
    },
    { maxChars, charsOf: (m) => (m.masked_content ?? m.content).length + 16 },
  );
  return rows;
}

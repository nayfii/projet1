import "server-only";
import type { Json } from "@/lib/supabase/database.types";
import { createAdminClient } from "@/lib/supabase/admin";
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
        .select("seq, author_type, author_id, content, masked_content, status, used:context_meta->memory->used")
        .eq("conversation_id", conversationId)
        .is("superseded_at", null);
      if (before !== null) query = query.lt("seq", before);
      return query.order("seq", { ascending: false }).limit(limit);
    },
    { maxChars, charsOf: (m) => (m.masked_content ?? m.content).length + 16 },
  );
  return rows;
}

/**
 * The providers a transcript may not be sent to: its answers quote memories, and the company keeps some of them away
 * from some providers. In a conversation the person picks the model (docs/CONSCIOUSNESS.md §9); a one-shot task run
 * over it picks its own, so the rule applies.
 *
 * AUDITED service-role use (docs/ARCHITECTURE.md §5): it reads only the provider rule of memories of this company, by
 * the ids written in messages the person can read. Their own rights would hide the rule of a memory they have since
 * lost, which would lift it.
 */
export async function transcriptBlockedProviders(companyId: string, messages: readonly { used?: Json }[]): Promise<string[]> {
  const ids = [...new Set(messages.flatMap((m) => (Array.isArray(m.used) ? m.used.flatMap((u) => (typeof (u as { s?: unknown })?.s === "string" ? [(u as { s: string }).s] : [])) : [])))];
  if (ids.length === 0) return [];
  const { data, error } = await createAdminClient().from("memory_spaces").select("blocked_providers").eq("company_id", companyId).in("id", ids.slice(0, 200));
  if (error) throw error;
  return [...new Set((data ?? []).flatMap((s) => (s.blocked_providers ?? []) as string[]))];
}

"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { memberOrNull } from "@/lib/auth/guards";
import { neutralizePlaceholders, protectValues } from "@/modules/hide/mask";
import { PLACEHOLDER_PATTERN } from "@/modules/hide/categories";
import { hideConfigured } from "@/modules/hide/server/crypto";
import { conversationValues } from "@/modules/hide/server/masker";
import { runMemoryTask } from "@/modules/memory/server/ai-tasks";
import { getCompanyModels } from "@/modules/providers/server/models";
import { TITLE_SYSTEM, cleanTitle, shouldRetitle, titleRequest } from "../titles";
import { recentMessages } from "./transcript";

/** Enough of the conversation's end for its latest questions, even beside long answers. */
const RECENT_CHARS = 40_000;

/**
 * Automatic titles (like ChatGPT or Claude): after the first answer, then every few questions in case
 * the topic changed. The AI reads the questions as the chat models received them (Hide placeholders).
 * When Hide protected something in the conversation, the title KEEPS the placeholders ("Virement sur
 * [IBAN_1]"): a title is shown in the menu, in search and to everyone added later, and AI tasks read it,
 * so it never carries a protected value (functional audit item 5; the messages show the real values to
 * those who can see them). A title renamed by hand stays.
 */
export async function refreshTitleAction(input: { conversationId: string }): Promise<{ title: string } | null> {
  const ctx = await memberOrNull();
  if (!ctx) return null;
  const parsed = z.object({ conversationId: z.uuid() }).safeParse(input);
  if (!parsed.success) return null;
  const supabase = await createClient();
  const { data: conversation } = await supabase.from("conversations").select("id, title, title_auto").eq("id", parsed.data.conversationId).maybeSingle();
  if (!conversation?.title_auto) return null;

  // Bounded, whatever the conversation's length (docs/ARCHITECTURE.md §A6 R2): the end of the conversation
  // for the latest questions, a count for "every third question", and whether Hide masked anything.
  const [{ count }, recent, { data: maskedRows }] = await Promise.all([
    supabase.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conversation.id).eq("author_type", "user").is("superseded_at", null).neq("content", ""),
    recentMessages(supabase, conversation.id, RECENT_CHARS),
    supabase.from("messages").select("id").eq("conversation_id", conversation.id).not("masked_content", "is", null).limit(1),
  ]);
  const questions = recent.filter((m) => m.author_type === "user" && m.content.trim()).map((m) => m.masked_content ?? m.content);
  const answered = recent.some((m) => m.author_type === "assistant" && m.status === "complete");
  const asked = count ?? questions.length;
  if (!answered || !shouldRetitle(asked)) return null;

  // A small, fast model is enough for a title.
  const models = await getCompanyModels(ctx.active.companyId);
  const fast = models.allowed.find((m) => m.tier === "fast" && models.configured.has(m.provider));
  // The first title replaces the provisional one (the start of the first message, set by the database:
  // with Hide, from what the model received). A current title written before 2026-11-29 may still hold
  // real values: they are put back to their placeholders before the model sees it.
  const masked = (maskedRows ?? []).length > 0;
  const values = masked && hideConfigured() ? await conversationValues(conversation.id, questions) : new Map<string, string>();
  const current = asked === 1 ? null : conversation.title ? protectValues(conversation.title, values) : null;
  const request = titleRequest(current, questions);
  const result = await runMemoryTask(supabase, ctx, { system: TITLE_SYSTEM, user: request, modelChoice: fast?.id, feature: "title" });
  if (!result.ok) return null;
  // Only placeholders the model was shown stay as they are; anything else shaped like one is made inert.
  const shown = new Set([...request.matchAll(PLACEHOLDER_PATTERN)].map((m) => m[0]));
  const title = cleanTitle(masked ? neutralizePlaceholders(result.text, shown) : result.text);
  if (!title || title === conversation.title) return title ? { title } : null;
  const { data: saved } = await supabase.rpc("set_auto_title", { p_conversation: conversation.id, p_title: title });
  return saved ? { title } : null;
}

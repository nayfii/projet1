"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { memberOrNull } from "@/lib/auth/guards";
import { toConfrontationModel } from "../prompts";
import type { ConfrontationModel } from "../types";
import { planConfrontation } from "./plan";
import { historyChars } from "@/modules/conversations/server/history-chars";

export type ConfrontEstimate =
  | { ok: false; reason: "not_enough_models" | "quota_user" | "quota_company" | "not_found"; models: ConfrontationModel[] }
  | { ok: true; models: ConfrontationModel[]; judge: ConfrontationModel; credits: number; single: number; remaining: number; enough: boolean };

/** What a confrontation of this question would involve and cost, shown before running (CLAUDE.md §4.5). */
export async function estimateConfrontationAction(input: { conversationId: string; messageId: string }): Promise<ConfrontEstimate> {
  const ctx = await memberOrNull();
  const parsed = z.object({ conversationId: z.uuid(), messageId: z.uuid() }).safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, reason: "not_found", models: [] };
  const supabase = await createClient();
  // RLS: only messages this person may see.
  const { data: question } = await supabase
    .from("messages")
    .select("seq")
    .eq("id", parsed.data.messageId)
    .eq("conversation_id", parsed.data.conversationId)
    .eq("author_type", "user")
    .is("superseded_at", null)
    .maybeSingle();
  if (!question) return { ok: false, reason: "not_found", models: [] };
  // The history the confrontation will send: the same window as a chat turn, ending with the question, counted as the
  // chat turn counts it before running (`chat-service.ts`), so both agree.
  const chars = await historyChars(supabase, parsed.data.conversationId, question.seq);
  const plan = await planConfrontation(ctx.active.companyId, chars);
  if (!plan.ok) return { ok: false, reason: plan.reason, models: plan.models.map(toConfrontationModel) };
  return {
    ok: true,
    models: plan.models.map(toConfrontationModel),
    judge: toConfrontationModel(plan.judge),
    credits: plan.credits,
    single: plan.single,
    remaining: Number.isFinite(plan.remaining) ? Math.floor(plan.remaining) : plan.remaining,
    enough: plan.enough,
  };
}

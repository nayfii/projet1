"use server";

import { z } from "zod";
import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { CALL_TIMEOUT_MS, callModel, gateModelCall } from "@/modules/providers/server/call-model";
import { getCompanyModels } from "@/modules/providers/server/models";
import { estimateTokens } from "@/modules/providers/tokens";
import { getMyQuota } from "@/modules/usage/server/quota";
import { takeRateLimit } from "@/modules/usage/server/rate-limit";
import { historyChars } from "@/modules/conversations/server/history-chars";
import { HIDE_MODES, MAX_BLUR_CHARS, PLACEHOLDER_PATTERN } from "@/modules/hide/categories";
import { neutralizePlaceholders, spansToMask } from "@/modules/hide/mask";
import { hideConfigured } from "@/modules/hide/server/crypto";
import { createConversationMasker, getHideSettings, loadDetectionLists } from "@/modules/hide/server/masker";
import { parseResearchPlan } from "../plan";
import { RESEARCH_PLAN_SYSTEM, researchPlanPrompt } from "../prompts";
import type { ResearchCost, ResearchModel, ResearchPlan } from "../types";
import { quoteResearch } from "./quote";

export type ResearchProposal =
  | {
      ok: false;
      reason: "not_found" | "web_search_off" | "no_model" | "quota_user" | "quota_company" | "hide_unavailable" | "rate_limited" | "company_deleting" | "plan_failed";
      /** rate_limited: seconds to wait. */
      retryAfter?: number;
    }
  | {
      ok: true;
      /** As the person reads it: protected values put back (only those of their question). */
      plan: ResearchPlan;
      /** Writes the report; `light` wrote this plan and makes the searches. */
      model: ResearchModel;
      light: ResearchModel;
      cost: ResearchCost;
      remaining: number;
      /** Credits the plan itself used (already counted). */
      planCredits: number;
    };

const MODEL_CHOICE = /^[a-z0-9][a-z0-9._-]{1,62}$/;
const inputSchema = z.object({
  conversationId: z.uuid(),
  question: z.string().trim().min(1).max(100_000),
  modelChoice: z.string().regex(MODEL_CHOICE).optional(),
  hide: z
    .object({
      modes: z.array(z.enum(HIDE_MODES)).max(3),
      blur: z.array(z.string().min(1).max(MAX_BLUR_CHARS)).max(100).default([]),
      unblur: z.array(z.string().min(1).max(MAX_BLUR_CHARS)).max(100).default([]),
    })
    .optional(),
});

/** The question given to the plan's model: its beginning is enough to plan the searches. */
const PLAN_QUESTION_CHARS = 8_000;

const toModel = (m: { id: string; provider: ResearchModel["provider"]; label: string }): ResearchModel => ({ id: m.id, provider: m.provider, label: m.label });

/**
 * "Recherche approfondie" (CHAT_PARITY 17.4), step one: the plan the person will read and edit, and what the research
 * should cost. Nothing of the conversation changes (the person's message is saved only when they run it). The question
 * is masked by Hide on our server before the light model reads it — with the modes chosen above the message box, the
 * conversation's placeholders, the person's blurred values — and the plan comes back with the real values of that
 * question only. Rate-limited per person (`research`); the plan's call is charged as "research".
 */
export async function planResearchAction(input: z.input<typeof inputSchema>): Promise<ResearchProposal> {
  const ctx = await memberOrNull();
  const parsed = inputSchema.safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, reason: "not_found" };
  const { conversationId, modelChoice } = parsed.data;
  const companyId = ctx.active.companyId;
  const supabase = await createClient();

  const rate = await takeRateLimit("research", { companyId, userId: ctx.user.id }, supabase);
  if (!rate.ok) return { ok: false, reason: "rate_limited", retryAfter: rate.retryAfter };
  if (ctx.active.deletionDueAt) return { ok: false, reason: "company_deleting" };

  // RLS: only a conversation this person takes part in.
  const { data: conversation } = await supabase.from("conversations").select("id, company_id, model_choice").eq("id", conversationId).maybeSingle();
  if (!conversation || conversation.company_id !== companyId) return { ok: false, reason: "not_found" };

  const question = neutralizePlaceholders(parsed.data.question.slice(0, PLAN_QUESTION_CHARS));
  const [models, switches, hideSettings, chars, maskedBefore] = await Promise.all([
    getCompanyModels(companyId),
    supabase.from("company_ai_settings").select("web_search_enabled").eq("company_id", companyId).maybeSingle(),
    getHideSettings(supabase, companyId),
    historyChars(supabase, conversationId, null),
    supabase.from("messages").select("id").eq("conversation_id", conversationId).not("masked_content", "is", null).limit(1),
  ]);
  // The research searches the web: not when the company switched web search off (Administration → Modèles).
  if (switches.data?.web_search_enabled === false) return { ok: false, reason: "web_search_off" };

  const gate = await gateModelCall({
    models,
    choice: modelChoice ?? conversation.model_choice,
    route: { text: question, imageCount: 0, attachmentChars: 0, historyTokens: Math.ceil(chars / 3.5) },
    quota: getMyQuota(companyId).then((q) => q?.state ?? null),
    first: "model",
  });
  if (!gate.ok) {
    if (gate.error === "quota_blocked") return { ok: false, reason: gate.scope === "user" ? "quota_user" : "quota_company" };
    return { ok: false, reason: gate.error === "quota_unavailable" ? "quota_company" : "no_model" };
  }
  const quote = await quoteResearch({ companyId, models, chosen: gate.model, historyChars: chars });
  if (!quote.ok) return { ok: false, reason: quote.reason };

  // Hide, as for a message: what is protected in this conversation stays protected, the person's modes apply.
  const modes = [...new Set(parsed.data.hide?.modes ?? hideSettings.defaultModes)];
  let masked = question;
  let restore = (text: string) => neutralizePlaceholders(text);
  if (modes.length > 0 || (maskedBefore.data?.length ?? 0) > 0) {
    if (!hideConfigured()) return { ok: false, reason: "hide_unavailable" };
    const masker = await createConversationMasker(conversationId, await loadDetectionLists(supabase, ctx));
    const spans = spansToMask(question, masker.detect(question), new Set(hideSettings.autoCategories), { modes, blur: parsed.data.hide?.blur ?? [], unblur: parsed.data.hide?.unblur ?? [] });
    masked = masker.protect((await masker.mask([{ text: question, spans }]))[0].masked);
    // Only the values of this question come back (a placeholder the model invents is made inert).
    const own = new Set([...masked.matchAll(PLACEHOLDER_PATTERN)].map((m) => m[0]));
    restore = (text) => {
      const restorer = masker.restorer(own);
      return restorer.push(text) + restorer.flush();
    };
  }

  const prompt = researchPlanPrompt(masked);
  const result = await callModel({
    model: quote.light,
    system: RESEARCH_PLAN_SYSTEM,
    messages: [{ role: "user", content: [{ type: "text", text: prompt }] }],
    maxOutputTokens: Math.min(quote.light.maxOutputTokens, 800),
    charge: { companyId, userId: ctx.user.id, feature: "research", conversationId, messageId: null },
    timeoutMs: CALL_TIMEOUT_MS.quick,
    estimate: { inputTokens: estimateTokens(RESEARCH_PLAN_SYSTEM) + estimateTokens(prompt), when: "partial" },
    fallback: null,
  });
  if (result.status !== "ok" || !result.text.trim()) return { ok: false, reason: "plan_failed" };
  const plan = parseResearchPlan(result.text, masked);
  return {
    ok: true,
    plan: { title: restore(plan.title), steps: plan.steps.map(restore) },
    model: toModel(gate.model),
    light: toModel(quote.light),
    cost: quote.cost,
    remaining: Number.isFinite(quote.remaining) ? Math.floor(quote.remaining) : quote.remaining,
    planCredits: Math.round(result.credits * 100) / 100,
  };
}

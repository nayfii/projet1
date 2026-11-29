import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";
import { CALL_TIMEOUT_MS, callModel } from "@/modules/providers/server/call-model";
import { getCompanyModels } from "@/modules/providers/server/models";
import { asData, DATA_RULE, type DataSource } from "@/modules/providers/untrusted";
import { getMyQuota } from "@/modules/usage/server/quota";

/** `provider_restricted`: the content belongs to memories kept away from every model the company could use. */
export type MemoryTaskError = "quota_exceeded" | "no_model_available" | "provider_error" | "provider_restricted";

type MemoryTaskFeature = "memory" | "handover" | "agent" | "client_summary" | "title" | "dictation" | "workflow" | "meeting";

/** Titles and the dictation cleanup are waited for (the browser gives up on the cleanup after 3 s). */
const QUICK: ReadonlySet<MemoryTaskFeature> = new Set(["title", "dictation"]);

/**
 * One background AI request for memory features (suggestions, promotions). Same rules as chat:
 * company-allowed models, quota checked first, real token counts logged as usage ("memory").
 * Since Mission 08 it is one call of the engine (`providers/server/call-model.ts`): the gate (credits
 * first, then the model rules) and the call with a timeout that really aborts it.
 *
 * `blockedProviders`: the providers that must not receive this content — the union of
 * `blocked_providers` of every memory whose content is in `user` (docs/CONSCIOUSNESS.md §6). The model
 * is then chosen among the others (`resolveModelAvoiding`), or nothing is sent.
 *
 * `data`: `user` is material from outside the request (memory entries, a conversation, imported text):
 * it is sent delimited as data, with the rule never to follow instructions written inside it
 * (`providers/untrusted.ts`).
 */
export async function runMemoryTask(
  supabase: UserClient,
  ctx: MemberContext,
  task: {
    system: string;
    user: string;
    modelChoice?: string;
    feature?: MemoryTaskFeature;
    blockedProviders?: readonly string[];
    data?: DataSource;
    /** Gives up (and aborts the request) after this long; default by feature (`CALL_TIMEOUT_MS`). */
    timeoutMs?: number;
  },
): Promise<{ ok: true; text: string } | { ok: false; error: MemoryTaskError }> {
  const feature = task.feature ?? "memory";
  const system = task.data ? `${task.system}\n${DATA_RULE}` : task.system;
  const user = task.data ? asData(task.user, { source: task.data }) : task.user;
  const result = await callModel({
    gate: {
      models: getCompanyModels(ctx.active.companyId),
      choice: task.modelChoice,
      route: { text: task.user.slice(0, 2000), imageCount: 0, attachmentChars: 0, historyTokens: Math.ceil(task.user.length / 3.5) },
      blockedProviders: task.blockedProviders,
      quota: getMyQuota(ctx.active.companyId).then((q) => q?.state ?? null),
      first: "quota",
    },
    system,
    messages: [{ role: "user", content: [{ type: "text", text: user }] }],
    maxOutputTokens: 4000,
    charge: { companyId: ctx.active.companyId, userId: ctx.user.id, feature },
    timeoutMs: task.timeoutMs ?? (QUICK.has(feature) ? CALL_TIMEOUT_MS.quick : CALL_TIMEOUT_MS.task),
  });
  if (result.status === "refused") {
    const error = result.refusal!.error;
    if (error === "quota_blocked" || error === "quota_unavailable") return { ok: false, error: "quota_exceeded" };
    return { ok: false, error: error === "provider_restricted" ? "provider_restricted" : "no_model_available" };
  }
  return result.status === "ok" ? { ok: true, text: result.text } : { ok: false, error: "provider_error" };
}

export const SUGGEST_ENTRIES_SYSTEM = [
  "Task: extract memory entries.",
  "You read a conversation from a company's AI workspace and propose durable knowledge worth saving in the company's memory: facts, decisions, preferences, procedures, contacts or deadlines that will still be useful later.",
  "Leave out greetings, questions, drafts, generic advice and anything uncertain.",
  'Return ONLY JSON: an array of at most 5 objects {"title": "short title, max 80 characters", "content": "the fact or decision in 1 to 3 self-contained sentences"}, written in the language of the conversation. Return [] if nothing is worth saving.',
].join("\n");

export const PROMOTE_SYSTEM = [
  "Task: generalise a client note.",
  "You turn a note from ONE client's file into a general learning that can help with OTHER clients.",
  "Remove everything that identifies the client or a person: company, brand and people names, places, client-specific products, amounts, dates, contract details, e-mails and phone numbers.",
  "Keep only the general lesson (for example: \"Clients in retail prefer short weekly reports\").",
  'Return ONLY JSON: {"general": true or false, "title": "short title, max 80 characters", "content": "1 to 3 sentences"}, in the language of the note. Use "general": false when no lesson can be drawn without client-specific information.',
].join("\n");

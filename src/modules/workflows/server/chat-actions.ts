"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { memberOrNull, type MemberContext } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { toErrorCode, type ActionResult } from "@/lib/errors";
import { rateLimitedResult, takeRateLimit } from "@/modules/usage/server/rate-limit";
import { scheduledTaskGraph, taskName, TASK_REQUEST_MAX } from "../chat-task";
import type { RunEstimate } from "../cost";
import { nextRun } from "../graph";
import type { GraphIssue } from "../graph";
import { activate } from "./activation";
import { clockStatus } from "./control";
import { estimateFor } from "./pricing";

/**
 * Workflows from the chat (CHAT_PARITY 17.2 and 17.3), with the person's own rights: what they create is
 * theirs (personal), made through the same engine, the same checks and the same Play as in the editor.
 */

const taskSchema = z.object({
  conversationId: z.uuid(),
  schedule: z.object({
    frequency: z.enum(["hourly", "daily", "weekdays", "weekly"]),
    time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .nullable(),
    weekday: z.number().int().min(0).max(6).nullable(),
  }),
  request: z.string().trim().min(3).max(TASK_REQUEST_MAX),
  /** A model the company allows, or null for its default (Auto when it has none). */
  model: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._-]{1,62}$/)
    .nullable(),
});

/** The conversation, if this person takes part in it and may write there (their own session: RLS). */
async function writableConversation(ctx: MemberContext, conversationId: string) {
  const supabase = await createClient();
  const [{ data: conversation }, { data: people }] = await Promise.all([
    supabase.from("conversations").select("id, title").eq("id", conversationId).eq("company_id", ctx.active.companyId).maybeSingle(),
    supabase.from("conversation_participants").select("user_id, role").eq("conversation_id", conversationId),
  ]);
  const me = (people ?? []).find((p) => p.user_id === ctx.user.id);
  if (!conversation || !me || me.role === "reader") return null;
  return { id: conversation.id, title: conversation.title, others: (people ?? []).filter((p) => p.user_id !== ctx.user.id).length };
}

export type SchedulePlan = {
  /** The next time it runs (ISO), in the company's time zone. */
  nextRunAt: string;
  estimate: RunEstimate;
  /** The workflows' clock (its heartbeat): when it last ran and how late it was; null when it never ran here. */
  clock: { lastAt: string | null; lagMs: number | null };
  /** Other participants who will read the results in this conversation. */
  others: number;
};

/** What the "Planifier" card shows before anything is created: the next time, the cost of one run, the clock. */
export async function prepareScheduleAction(input: z.input<typeof taskSchema>): Promise<ActionResult<SchedulePlan>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = taskSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const conversation = await writableConversation(ctx, parsed.data.conversationId);
  if (!conversation) return { ok: false, error: "not_found" };
  const graph = scheduledTaskGraph({ ...parsed.data, conversationId: conversation.id });
  const [estimate, clock] = await Promise.all([estimateFor(ctx.active.companyId, graph), clockStatus().catch(() => ({ lastAt: null, lagMs: null }))]);
  return { ok: true, data: { nextRunAt: nextRun(graph.nodes[0].config, new Date()).toISOString(), estimate, clock, others: conversation.others } };
}

/**
 * "Planifier": a personal workflow — the schedule, an AI step doing the request, "Publier dans une conversation"
 * — created with the person's session and turned on by them (Play: checked, frozen as a version, logged). It runs
 * with their rights from then on; posting stops if they leave the conversation. Rate-limited like test and manual
 * runs (`workflow_run`).
 */
export async function scheduleFromChatAction(input: z.input<typeof taskSchema>): Promise<ActionResult<{ workflowId: string; name: string; nextRunAt: string | null }> | { ok: false; error: "invalid"; issues: GraphIssue[] }> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = taskSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const [conversation, limit] = await Promise.all([writableConversation(ctx, parsed.data.conversationId), takeRateLimit("workflow_run", { companyId: ctx.active.companyId, userId: ctx.user.id })]);
  if (!limit.ok) return rateLimitedResult(limit.retryAfter);
  if (!conversation) return { ok: false, error: "not_found" };
  const graph = scheduledTaskGraph({ ...parsed.data, conversationId: conversation.id });
  const name = taskName(parsed.data.request);
  const { data: created, error } = await (await createClient())
    .from("workflows")
    .insert({ company_id: ctx.active.companyId, scope: "personal", name, draft: graph as never })
    .select("id, company_id")
    .single();
  if (error || !created) return { ok: false, error: toErrorCode(error) };
  const result = await activate(created, ctx.user.id, graph, false);
  // The graph writes nothing outside Cendr: no warning to confirm. Anything else is a problem to show, the draft kept.
  if (result.status === "invalid") return { ok: false, error: "invalid", issues: result.issues };
  if (result.status === "confirm") return { ok: false, error: "forbidden" };
  // No revalidatePath here: it would draw the conversation again from our server, and the card with it
  // (the Workflows page reads its list at each visit).
  return { ok: true, data: { workflowId: created.id, name, nextRunAt: result.nextRunAt } };
}

/**
 * "Créer un workflow à partir de cette conversation" (CHAT_PARITY 17.3): an empty personal workflow (a manual
 * start), named after the conversation. The editor then gives the copilot the conversation as its brief
 * (`copilotAction({ fromConversation })`: what this person sees, masked by Hide, delimited as data).
 */
export async function workflowFromConversationAction(input: { conversationId: string }): Promise<ActionResult<{ id: string }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const id = z.uuid().safeParse(input.conversationId);
  if (!id.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { data: conversation } = await supabase.from("conversations").select("id, title").eq("id", id.data).eq("company_id", ctx.active.companyId).maybeSingle();
  if (!conversation) return { ok: false, error: "not_found" };
  const t = await getTranslations("workflows");
  const name = (conversation.title?.trim() ? t("fromChat.name", { title: conversation.title.trim() }) : t("fromChat.nameUntitled")).slice(0, 120);
  const { data, error } = await supabase
    .from("workflows")
    .insert({ company_id: ctx.active.companyId, scope: "personal", name, draft: { nodes: [{ id: "n1", type: "trigger.manual", position: { x: 0, y: 0 }, config: {} }], edges: [] } as never })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/workflows");
  return { ok: true, data: { id: data.id } };
}

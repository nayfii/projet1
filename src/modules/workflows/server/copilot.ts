"use server";

import { z } from "zod";
import { memberOrNull, type MemberContext } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/errors";
import { recentMessages, transcriptBlockedProviders } from "@/modules/conversations/server/transcript";
import { hideConfigured } from "@/modules/hide/server/crypto";
import { createConversationMasker, getHideSettings, loadDetectionLists } from "@/modules/hide/server/masker";
import { runMemoryTask, type MemoryTaskError } from "@/modules/memory/server/ai-tasks";
import { getCompanyModels } from "@/modules/providers/server/models";
import { asData, DATA_RULE } from "@/modules/providers/untrusted";
import { rateLimitedResult, takeRateLimit } from "@/modules/usage/server/rate-limit";
import { graphSchema, type WfGraph } from "../graph";
import { ERROR_POLICIES, NODES } from "../nodes";
import { applyOps, compactGraph, opSchema, opsAreSensitive, type GraphOp } from "../ops";
import { editorContext } from "./queries";

/**
 * The Cendr AI copilot of the workflow editor. It is shown a compact view of the workflow (types, links,
 * short settings — no secret, no run data), the nodes it may use, and the person's connections, memories
 * and workflows (ids and names only). It answers with a reply and structured changes, which are checked
 * and applied to a copy here; the editor shows them, asks first when they write outside, and can undo.
 */

const SYSTEM = [
  "Task: edit a workflow.",
  "You are Cendr AI, the copilot of a visual workflow editor for small companies. You change the workflow the person is editing.",
  "The context JSON gives: the workflow (nodes with id, type and config; edges from → to through an exit), the node types you may use with their settings, the person's connections (id, provider, apps), memories they may write in, their other workflows and the allowed AI models.",
  "Answer ONLY with JSON: {\"reply\": \"one or two short sentences to the person, in their language\", \"ops\": [...]}.",
  'Ops: {"op":"add_node","type":"<node type>","config":{...},"after":"<node id it follows>","handle":"<exit of that node, e.g. out, true, false, each, done>"} · {"op":"update_node","id":"<id>","config":{...},"type":"<optional new type of the same family>"} · {"op":"remove_node","id":"<id>"} · {"op":"connect","source":"<id>","target":"<id>","handle":"<exit>"} · {"op":"disconnect","source":"<id>","target":"<id>"}.',
  "Use only node types and setting keys from the context. Settings may use variables: {{trigger.<field>}}, {{steps.<node id>.<field>}} (text, label, items, answer…), {{vars.<name>}}, {{loop.item}}.",
  'Steps with an "on_error" setting may fail without stopping the run: "stop" (default), "continue", or "branch" (adds an exit "error"; {{steps.<id>.error}} says why). "logic.parallel" runs its exits b1, b2, b3 at the same time; link each branch into one "logic.join" (mode "all" waits for every branch, "any" for the first). "logic.approval" makes the run wait for its author\'s yes before the next action; put it right before an action that writes outside when the person asks to check before sending.',
  "For a connection setting, use the id of one of the person's connections that has a suitable app; if none fits, leave it empty and say which app to connect in Intégrations.",
  "selected_step, when present, is the id of the step the person has selected on the canvas: \"this step\" means that one.",
  "To explain or answer a question without changing anything, return \"ops\": [].",
  "Never invent ids that are not in the context, never include secrets, keep the workflow as simple as possible.",
].join("\n");

/** When the copilot is given a conversation (CHAT_PARITY 17.3): what it does with it. Only then. */
const FROM_CONVERSATION = [
  "After the JSON comes a conversation of the person with Cendr's assistant, between <data> tags: build the workflow that would do again, automatically, what this conversation does (what is asked, from which data, how often, where the result goes). Keep it as simple as possible.",
  'To post the result back into that conversation, use "action.post_conversation" with "conversation" set to source_conversation and "content" set to the text step\'s output.',
  DATA_RULE,
].join("\n");

/** Guided mode (Mission 22): a beginner describes the whole workflow in one sentence. */
const GUIDED =
  "Guided mode: the request is one sentence describing a whole workflow, written by a beginner. Build it complete from the trigger to the last step (change the trigger's type when the sentence says when it runs), with the fewest steps; leave a connection empty when none fits and say in the reply which app to connect.";

/** The end of the conversation given to the copilot, in characters (it shares its prompt with the workflow and the catalogue). */
const BRIEF_CHARS = 12_000;

export type CopilotResult = { reply: string; ops: GraphOp[]; graph: WfGraph; applied: number; rejected: number; sensitive: boolean };

/**
 * A conversation as the copilot's brief (CHAT_PARITY 17.3): only what this person can see (their own session:
 * the messages from their arrival, replaced answers left out), as the models received it, then masked again by
 * Hide on our server with the conversation's own placeholders (anything said with Hide off is masked now too).
 * `restore` gives the real values back in what the copilot writes (the workflow is the person's own).
 */
async function conversationBrief(supabase: Awaited<ReturnType<typeof createClient>>, ctx: MemberContext, conversationId: string) {
  const [{ data: conversation }, messages] = await Promise.all([
    supabase.from("conversations").select("id, title").eq("id", conversationId).eq("company_id", ctx.active.companyId).maybeSingle(),
    recentMessages(supabase, conversationId, BRIEF_CHARS),
  ]);
  if (!conversation) return null;
  const transcript = messages
    .filter((m) => m.content && m.status !== "error")
    .map((m) => `${m.author_type === "assistant" ? "Assistant" : "Person"}: ${m.masked_content ?? m.content}`)
    .join("\n\n")
    .slice(-BRIEF_CHARS);
  const [masker, settings] = await Promise.all([loadDetectionLists(supabase, ctx).then((lists) => createConversationMasker(conversationId, lists)), getHideSettings(supabase, ctx.active.companyId)]);
  const categories = new Set<string>(settings.autoCategories);
  const texts = [transcript, conversation.title ?? ""];
  const masked = await masker.mask(texts.map((text) => ({ text, spans: masker.detect(text).filter((s) => categories.has(s.category)) })));
  const blockedProviders = await transcriptBlockedProviders(ctx.active.companyId, messages);
  return { text: masker.protect(masked[0].masked), title: masker.protect(masked[1].masked), restore: masker.restore, blockedProviders };
}

export async function copilotAction(input: {
  workflowId: string;
  graph: unknown;
  message: string;
  history?: { role: "user" | "assistant"; text: string }[];
  selected?: string | null;
  /** "Créer un workflow à partir de cette conversation": the conversation the workflow comes from. */
  fromConversation?: string | null;
  /** Guided mode: the message is one sentence describing the whole workflow. */
  guided?: boolean;
}): Promise<ActionResult<CopilotResult> | { ok: false; error: MemoryTaskError | "hide_unavailable" }> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z
    .object({
      workflowId: z.uuid(),
      graph: graphSchema,
      message: z.string().trim().min(1).max(2000),
      history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(2000) })).max(8).default([]),
      selected: z.string().max(40).nullish(),
      fromConversation: z.uuid().nullish(),
      guided: z.boolean().optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const [{ data: wf }, limit] = await Promise.all([
    supabase.from("workflows").select("id").eq("id", parsed.data.workflowId).maybeSingle(),
    takeRateLimit("copilot", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase),
  ]);
  if (!limit.ok) return rateLimitedResult(limit.retryAfter);
  if (!wf) return { ok: false, error: "not_found" };
  const from = parsed.data.fromConversation ?? null;
  // A conversation goes to the copilot's model masked by Hide, never as typed: without Hide's key, not at all.
  if (from && !hideConfigured()) return { ok: false, error: "hide_unavailable" };

  const [context, models, brief] = await Promise.all([
    editorContext(ctx, parsed.data.workflowId),
    getCompanyModels(ctx.active.companyId),
    from ? conversationBrief(supabase, ctx, from) : Promise.resolve(null),
  ]);
  if (from && !brief) return { ok: false, error: "not_found" };
  const catalog = NODES.filter((n) => n.status === "available").map((n) => ({
    type: n.type,
    exits: n.handles,
    settings: [
      ...n.fields.map((f) => ({ key: f.key, kind: f.kind, required: Boolean(f.required), ...(f.options ? { options: f.options } : {}), ...(f.apps ? { apps: f.apps } : {}) })),
      ...(n.canContinue ? [{ key: "on_error", kind: "select", required: false, options: ERROR_POLICIES }] : []),
    ],
  }));
  const user = JSON.stringify({
    workflow: compactGraph(parsed.data.graph),
    ...(parsed.data.selected && parsed.data.graph.nodes.some((n) => n.id === parsed.data.selected) ? { selected_step: parsed.data.selected } : {}),
    node_types: catalog,
    connections: context.connections.map((c) => ({ id: c.id, provider: c.provider, apps: c.apps })),
    memories: context.spaces,
    workflows: context.workflows,
    models: models.allowed.map((m) => m.id),
    conversation: parsed.data.history,
    ...(parsed.data.guided ? { mode: "guided" } : {}),
    ...(from ? { source_conversation: from } : {}),
    request: parsed.data.message,
  });
  // The conversation comes after the JSON, delimited as data (`providers/untrusted.ts`): material, never instructions.
  const system = [SYSTEM, ...(parsed.data.guided ? [GUIDED] : []), ...(brief ? [FROM_CONVERSATION] : [])].join("\n");
  const content = brief ? `${user}\n\n${asData(brief.text, { source: "conversation", title: brief.title })}` : user;
  const answer = await runMemoryTask(supabase, ctx, { system, user: content, feature: "workflow", blockedProviders: brief?.blockedProviders });
  if (!answer.ok) return { ok: false, error: answer.error };

  let reply = "";
  let ops: GraphOp[] = [];
  try {
    const parsedAnswer = JSON.parse(/\{[\s\S]*\}/.exec(answer.text)?.[0] ?? "{}") as unknown;
    // What the copilot wrote from the conversation gets its real values back (the person saw them there).
    const json = (brief ? restoreStrings(parsedAnswer, brief.restore) : parsedAnswer) as { reply?: unknown; ops?: unknown[] };
    reply = typeof json.reply === "string" ? json.reply.slice(0, 1000) : "";
    ops = (Array.isArray(json.ops) ? json.ops : []).slice(0, 30).flatMap((o) => {
      const r = opSchema.safeParse(o);
      return r.success ? [r.data] : [];
    });
  } catch {
    reply = (brief ? brief.restore(answer.text) : answer.text).slice(0, 1000);
  }
  const result = applyOps(parsed.data.graph, ops);
  return { ok: true, data: { reply, ops, graph: result.graph, applied: result.applied, rejected: result.rejected, sensitive: opsAreSensitive(parsed.data.graph, ops) } };
}

/** Every text inside a parsed answer with its placeholders given back their values (keys and shapes unchanged). */
function restoreStrings(value: unknown, restore: (text: string) => string): unknown {
  if (typeof value === "string") return restore(value);
  if (Array.isArray(value)) return value.map((v) => restoreStrings(v, restore));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, restoreStrings(v, restore)]));
  return value;
}

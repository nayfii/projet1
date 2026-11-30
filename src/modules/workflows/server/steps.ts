import "server-only";
import { capability, isProviderId, PROVIDERS } from "@/modules/integrations/providers";
import { runCapability, usableConnection, type RunError } from "@/modules/integrations/server/access";
import { asData, DATA_RULE } from "@/modules/providers/untrusted";
import { compare, fill, fillForModel, fillText, type RunScope, type WfNode } from "../graph";
import { nodeDef, WORKFLOW_LIMITS } from "../nodes";
import { addMemoryEntry, postToConversation, runAI, searchMemory, type Actor, type RunBudget } from "./runtime";

/**
 * What each step does (docs/WORKFLOWS.md). A step reaches data only through its run's actor: the data
 * door bound to the run's company and actor (`actor.data`, `run-data.ts`), the integrations' single door
 * (`runCapability`, which checks the connection belongs to this company and person) and the AI and
 * memory helpers of `runtime.ts`. It receives no database client (lint: this file cannot import the
 * service-role client), so no step can read or write outside the run's company, whatever it forgets.
 */

export class StepError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** What a step may use of its run: no database client. */
export type StepContext = {
  /** `chain`: the workflows above this run, oldest first (written by our server when a run starts another). */
  run: { id: string; company_id: string; input: Record<string, unknown>; chain: string[]; mode: "live" | "test" };
  /**
   * The run may carry its actor's own data (it reads the Conscience or a connected app, or started from their
   * e-mail, a meeting or another workflow): its result is posted only where the actor is the only participant.
   */
  readsPrivate: boolean;
  actor: Actor;
  workflowId: string;
  /** The loop iteration this step runs in (0 outside a loop). */
  iteration: number;
  /** The run's credits and its budget per run (checked before each AI step and memory search). */
  budget: RunBudget;
  /** Providers kept away from the memories this run has read (later AI steps avoid them). */
  blockedProviders: Set<string>;
  /** Runs started by this one ("Déclencher un autre workflow"), executed after it if there is time. */
  follow: string[];
};

const AI_SYSTEM = (task: string, rules: string) =>
  [
    `Task: workflow ${task}.`,
    "You are one step of an automated business workflow, set up by a person of the company. Follow the step's instructions.",
    DATA_RULE,
    "Values in brackets such as [CLIENT_1] are protected placeholders: keep them exactly as they are.",
    rules,
  ].join("\n");

const listOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value.map(String) : String(value ?? "").split(/[\n,;]+/)).map((s) => s.trim()).filter(Boolean);

async function connectionCapability(ctx: StepContext, node: WfNode): Promise<{ connectionId: string; capabilityId: string }> {
  const def = nodeDef(node.type)!;
  const connectionId = String(node.config.connection ?? "");
  const found = await usableConnection(ctx.actor.ctx, connectionId);
  if (!found || found.row.status !== "active") throw new StepError("connection_unavailable");
  const app = Object.keys(def.capabilities ?? {}).find((a) => found.row.apps.includes(a));
  const capabilityId = app ? def.capabilities![app] : null;
  if (!capabilityId || !isProviderId(found.row.provider) || !capability(PROVIDERS[found.row.provider], capabilityId)) throw new StepError("not_granted");
  return { connectionId, capabilityId };
}

async function callApp(ctx: StepContext, node: WfNode, input: unknown): Promise<unknown> {
  const { connectionId, capabilityId } = await connectionCapability(ctx, node);
  const result = await runCapability(ctx.actor.ctx, connectionId, capabilityId, input);
  if (!result.ok) throw new StepError(result.error satisfies RunError);
  return result.data;
}

export async function executeStep(ctx: StepContext, node: WfNode, scope: RunScope): Promise<unknown> {
  const c = node.config;
  const text = (key: string) => fillText(c[key], scope);
  // What an AI step reads: the author's own words as instructions; every value that came from outside
  // (the trigger, an app, the memory, an earlier AI step) delimited as data (`fillForModel`).
  const forModel = (key: string) => fillForModel(c[key], scope);
  const model = typeof c.model === "string" && c.model ? c.model : null;
  // Every AI step: the chosen model, unless memories read by this run are kept away from its provider.
  const answer = (system: string, user: string) => runAI(ctx.actor, { system, user, model, blockedProviders: [...ctx.blockedProviders] }, ctx.budget);
  const ai = async (system: string, user: string) => (await answer(system, user)).text;
  switch (node.type) {
    // A text an answer may be posted from keeps the model that wrote it (its label is shown with it).
    case "ai.generate":
      return await answer(AI_SYSTEM("generate", "Write only what is asked, ready to use, in the language of the request."), forModel("prompt"));
    case "ai.summarize": {
      const length = c.length === "long" ? "about 15 lines" : c.length === "medium" ? "about 6 lines" : "3 short bullet points";
      return await answer(AI_SYSTEM("summarize", `Summarise the text in ${length}, in its language. Facts only.`), asData(text("input"), { source: "workflow_step" }));
    }
    case "ai.classify": {
      const labels = listOf(c.labels);
      const answer = await ai(AI_SYSTEM("classify", `Answer with exactly one of these labels and nothing else: ${labels.join(" | ")}`), asData(text("input"), { source: "workflow_step" }));
      const label = labels.find((l) => answer.trim().toLowerCase() === l.toLowerCase()) ?? labels.find((l) => answer.toLowerCase().includes(l.toLowerCase())) ?? labels[0];
      return { label };
    }
    case "ai.extract": {
      const fields = listOf(c.fields);
      const answer = await ai(AI_SYSTEM("extract", `Return ONLY a JSON object with exactly these keys: ${fields.map((f) => JSON.stringify(f)).join(", ")}. Use null when the text does not say.`), asData(text("input"), { source: "workflow_step" }));
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(/\{[\s\S]*\}/.exec(answer)?.[0] ?? "{}");
      } catch {
        throw new StepError("invalid_answer");
      }
      return Object.fromEntries(fields.map((f) => [f, parsed[f] ?? null]));
    }
    case "ai.decide": {
      const answer = await ai(AI_SYSTEM("decide", 'Answer the question about the text with "yes" or "no" on the first line, then one short sentence of reason.'), `Question: ${forModel("question")}\n\nText:\n${asData(text("input"), { source: "workflow_step" })}`);
      return { answer: /^\s*(yes|oui)\b/i.test(answer), reason: answer.split("\n").slice(1).join(" ").trim().slice(0, 300) };
    }
    case "ai.memory": {
      const { passages, blockedProviders } = await searchMemory(ctx.actor, text("query"), Math.min(Number(c.limit ?? 5), 10), ctx.budget);
      for (const p of blockedProviders) ctx.blockedProviders.add(p);
      // The providers are kept with the step (ids only), so a resumed run still avoids them.
      return { passages, text: passages.map((p) => `${p.title}: ${p.content}`).join("\n\n"), count: passages.length, ...(blockedProviders.length ? { blocked_providers: blockedProviders } : {}) };
    }
    case "app.search_email": {
      const items = (await callApp(ctx, node, { query: text("query"), limit: Number(c.limit ?? 10) })) as { subject?: string; from?: string; snippet?: string }[];
      return { items, count: items.length, text: items.map((m) => `${m.from ?? ""} — ${m.subject ?? ""}\n${m.snippet ?? ""}`).join("\n\n") };
    }
    case "app.search_files": {
      const items = (await callApp(ctx, node, { query: text("query"), limit: Number(c.limit ?? 10) })) as { id: string; name: string }[];
      return { items, count: items.length, first: items[0]?.id ?? null };
    }
    case "app.read_file":
      return await callApp(ctx, node, { id: text("file") });
    case "app.calendar_events": {
      const to = new Date(Date.now() + Number(c.days ?? 7) * 86_400_000).toISOString();
      const items = (await callApp(ctx, node, { from: new Date().toISOString(), to, limit: 50 })) as { title: string; start: string | null }[];
      return { items, count: items.length, text: items.map((e) => `${e.start ?? ""} — ${e.title}`).join("\n") };
    }
    case "logic.condition":
      return { result: compare(fill(c.left, scope), String(c.operator), fill(c.right, scope)) };
    case "logic.filter":
      return { passed: compare(fill(c.left, scope), String(c.operator), fill(c.right, scope)) };
    case "logic.set":
      return { value: fill(c.value, scope) };
    case "logic.transform": {
      let out = text("template");
      if (c.operation === "uppercase") out = out.toUpperCase();
      else if (c.operation === "lowercase") out = out.toLowerCase();
      else if (c.operation === "trim") out = out.trim();
      else if (c.operation === "first_line") out = out.split("\n")[0] ?? "";
      return { text: out };
    }
    case "logic.loop": {
      const raw = fill(c.items, scope);
      let items: unknown[] = Array.isArray(raw) ? raw : [];
      if (!Array.isArray(raw) && typeof raw === "string") {
        try {
          const parsed = JSON.parse(raw);
          items = Array.isArray(parsed) ? parsed : listOf(raw);
        } catch {
          items = listOf(raw);
        }
      }
      return { items: items.slice(0, Math.min(Number(c.max ?? 20), WORKFLOW_LIMITS.loopItems)) };
    }
    case "action.email_draft":
    case "action.email_send":
      return await callApp(ctx, node, { to: listOf(text("to")), subject: text("subject"), body: text("body") });
    case "action.slack_post":
      return await callApp(ctx, node, { channel: String(c.channel ?? ""), text: text("text") });
    case "action.teams_post":
      return await callApp(ctx, node, { teamId: String(c.team ?? ""), channelId: String(c.channel ?? ""), text: text("text") });
    case "action.notion_page":
      return await callApp(ctx, node, { parentPageId: String(c.parent ?? ""), title: text("title"), text: text("text") });
    case "action.calendar_event": {
      const start = new Date(text("start"));
      if (Number.isNaN(start.getTime())) throw new StepError("validation");
      const end = new Date(start.getTime() + Number(c.duration ?? 30) * 60_000);
      return await callApp(ctx, node, { title: text("title"), start: start.toISOString(), end: end.toISOString(), attendees: listOf(text("attendees")) });
    }
    case "action.canva_design":
      return await callApp(ctx, node, { title: text("title"), type: String(c.kind ?? "presentation") });
    case "action.memory_entry":
      return await addMemoryEntry(ctx.actor, String(c.space ?? ""), { title: text("title"), content: text("content"), workflowId: ctx.workflowId, runId: ctx.run.id }, ctx.budget);
    case "action.post_conversation": {
      // The label of the model that wrote the text posted ({{steps.<id>.text}} of an AI step), when there is one.
      const source = /\{\{\s*steps\.([\w-]+)\./.exec(String(c.content ?? ""))?.[1];
      const wrote = source ? (scope.steps[source] as { model?: unknown } | undefined)?.model : undefined;
      const conversationId = String(c.conversation ?? "");
      const posted = await postToConversation(ctx.actor, {
        conversationId,
        content: text("content"),
        model: typeof wrote === "string" ? wrote : null,
        workflowId: ctx.workflowId,
        runId: ctx.run.id,
        test: ctx.run.mode === "test",
        readsPrivate: ctx.readsPrivate,
      });
      if (!posted.ok) throw new StepError(posted.error);
      return { message: posted.id, conversation: conversationId, ...(ctx.run.mode === "test" ? { test: true } : {}) };
    }
    case "action.run_workflow": {
      // Loop protection: the chain of workflows above this run is the server's (`workflow_runs.chain`),
      // never the run's input (a webhook caller writes that). A workflow already in the chain — this one
      // included — is never started again (A → B → A), and a chain stops at three levels.
      const target = String(c.workflow ?? "");
      const chain = [...ctx.run.chain, ctx.workflowId];
      if (chain.includes(target)) throw new StepError("workflow_loop");
      if (chain.length > WORKFLOW_LIMITS.chainDepth) throw new StepError("chain_depth");
      const queued = await ctx.actor.data.startWorkflow(target, {
        triggeredBy: ctx.actor.ctx.user.id,
        // The data may hold memory this run read: the started run keeps it away from the same providers.
        input: { data: text("input"), from_run: ctx.run.id, ...(ctx.blockedProviders.size ? { __blocked_providers: [...ctx.blockedProviders] } : {}) },
        // One run per step and loop item (a loop starting a workflow for each item starts it for each).
        idempotencyKey: `from:${ctx.run.id}:${node.id}${ctx.iteration ? `:${ctx.iteration}` : ""}`,
        parentRunId: ctx.run.id,
        chain,
      });
      if (!queued) throw new StepError("forbidden");
      if (!queued.duplicate) ctx.follow.push(queued.id);
      return { run: queued.id };
    }
    default:
      throw new StepError("invalid");
  }
}

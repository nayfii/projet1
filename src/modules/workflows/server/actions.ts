"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { memberOrNull, type MemberContext } from "@/lib/auth/guards";
import { hasScope } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { toErrorCode, type ActionResult } from "@/lib/errors";
import { usableConnection } from "@/modules/integrations/server/access";
import { readPreview, type ApprovalView } from "../approval";
import { graphSchema, nextRun, sensitivities, validateGraph, type GraphIssue, type WfGraph } from "../graph";
import { nodeDef } from "../nodes";
import type { Sensitivity } from "../nodes";
import { templateGraph, TEMPLATES } from "../templates";
import { createVersion, logWorkflow, rotateWebhookSecret, setActive, setPaused } from "./control";
import { enqueueRun, executeRun } from "./engine";
import { rateLimitedResult, takeRateLimit } from "@/modules/usage/server/rate-limit";
import { actorFor } from "./runtime";

/**
 * Workflows, as the person sees them. Every change checks their right to edit with their own session
 * (RLS) first; our server then does what only it may do (versions, status, runs).
 */

export async function createWorkflowAction(input: { name: string; template?: string | null; scope?: "personal" | "company" }): Promise<ActionResult<{ id: string }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ name: z.string().trim().min(1).max(120), template: z.string().max(60).nullish(), scope: z.enum(["personal", "company"]).default("personal") }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const template = parsed.data.template && TEMPLATES.some((t) => t.key === parsed.data.template) ? parsed.data.template : null;
  const draft = template ? templateGraph(template, (await getLocale()) === "en" ? "en" : "fr")! : { nodes: [{ id: "n1", type: "trigger.manual", position: { x: 0, y: 0 }, config: {} }], edges: [] };
  const { data, error } = await (await createClient())
    .from("workflows")
    .insert({ company_id: ctx.active.companyId, scope: parsed.data.scope, name: parsed.data.name, template_key: template, draft: draft as never })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/workflows");
  return { ok: true, data: { id: data.id } };
}

/** Autosave of the draft. `revision` must be the one the editor started from (no silent overwrite). */
export async function saveDraftAction(input: { id: string; graph: unknown; revision: number; name?: string }): Promise<ActionResult<{ revision: number }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const id = z.uuid().safeParse(input.id);
  const graph = graphSchema.safeParse(input.graph);
  if (!id.success || !graph.success || !Number.isInteger(input.revision)) return { ok: false, error: "validation" };
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 120) : undefined;
  const { data, error } = await (await createClient())
    .from("workflows")
    .update({ draft: graph.data as never, draft_revision: input.revision + 1, ...(name ? { name } : {}) })
    .eq("id", id.data)
    .eq("draft_revision", input.revision)
    .select("draft_revision")
    .maybeSingle();
  if (error) return { ok: false, error: toErrorCode(error) };
  if (!data) return { ok: false, error: "conflict" };
  return { ok: true, data: { revision: data.draft_revision } };
}

/**
 * The workflow, if this person may change it: its author, or for a company workflow the Owner or an
 * Admin with the "models" scope (the same rule as the database's update policy). Seeing a workflow is
 * not enough to turn it on, run it, pause it or get its webhook secret.
 */
async function editable(ctx: MemberContext, id: string) {
  const { data } = await (await createClient()).from("workflows").select("id, company_id, owner_id, scope, status, draft, active_version_id").eq("id", id).maybeSingle();
  if (!data || data.company_id !== ctx.active.companyId) return null;
  const governs = ctx.active.role === "owner" || hasScope(ctx.active, "models");
  return data.owner_id === ctx.user.id || (data.scope === "company" && governs) ? data : null;
}

/** Checks a graph for the workflow's author: settings and connections they may use. */
async function checkGraph(companyId: string, ownerId: string, graph: WfGraph): Promise<GraphIssue[]> {
  const actor = await actorFor(companyId, ownerId).catch(() => null);
  if (!actor) return [{ node: null, code: "bad_connection" }];
  const usable = new Map<string, string[]>();
  for (const n of graph.nodes) {
    const id = n.config.connection;
    if (typeof id === "string" && id && !usable.has(id)) {
      const found = await usableConnection(actor.ctx, id);
      usable.set(id, found && found.row.status === "active" ? found.row.apps : []);
    }
  }
  return validateGraph(graph, (type, connectionId) => {
    const apps = usable.get(connectionId) ?? [];
    return Object.keys(nodeDef(type)?.capabilities ?? {}).some((a) => apps.includes(a));
  });
}

export type PlayResult = { status: "active" } | { status: "confirm"; sensitivities: Sensitivity[] } | { status: "invalid"; issues: GraphIssue[] };

/**
 * PLAY: the draft becomes a new immutable version and the workflow runs automatically from now on.
 * When it may write to clients, publish or change data, the person confirms once, knowing what.
 */
export async function playWorkflowAction(input: { id: string; confirmed?: boolean }): Promise<ActionResult<PlayResult & { webhookSecret?: string }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const id = z.uuid().safeParse(input.id);
  if (!id.success) return { ok: false, error: "validation" };
  const wf = await editable(ctx, id.data);
  if (!wf) return { ok: false, error: "not_found" };
  const graph = graphSchema.safeParse(wf.draft);
  if (!graph.success) return { ok: true, data: { status: "invalid", issues: [{ node: null, code: "no_trigger" }] } };
  // A workflow runs with the rights of the person who turns it on: their connections and memories.
  const issues = await checkGraph(wf.company_id, ctx.user.id, graph.data);
  if (issues.length) return { ok: true, data: { status: "invalid", issues } };
  const sensitive = sensitivities(graph.data);
  if (sensitive.length && !input.confirmed) return { ok: true, data: { status: "confirm", sensitivities: sensitive } };

  const versionId = await createVersion(wf.id, wf.company_id, ctx.user.id, graph.data);
  const trigger = graph.data.nodes.find((n) => nodeDef(n.type)?.category === "trigger")!;
  const next = trigger.type === "trigger.schedule" ? nextRun(trigger.config, new Date()).toISOString() : trigger.type === "trigger.email" ? new Date().toISOString() : null;
  await setActive(wf.id, versionId, next, ctx.user.id);
  let webhookSecret: string | undefined;
  if (trigger.type === "trigger.webhook") {
    const { data } = await (await createClient()).from("workflows").select("webhook_secret_hash").eq("id", wf.id).maybeSingle();
    if (!data?.webhook_secret_hash) webhookSecret = await rotateWebhookSecret(wf.id);
  }
  await logWorkflow(wf.company_id, ctx.user.id, "workflow.activated", wf.id, { sensitivities: sensitive, confirmed: Boolean(input.confirmed), approval: Boolean(graph.data.settings?.approveSensitive) });
  revalidatePath(`/workflows/${wf.id}`);
  revalidatePath("/workflows");
  return { ok: true, data: { status: "active", webhookSecret } };
}

/** PAUSE: no new automatic run; runs waiting in the queue are cancelled. What was already done stays done. */
export async function pauseWorkflowAction(input: { id: string }): Promise<ActionResult<{ cancelled: number }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const id = z.uuid().safeParse(input.id);
  if (!id.success) return { ok: false, error: "validation" };
  const wf = await editable(ctx, id.data);
  if (!wf) return { ok: false, error: "not_found" };
  const cancelled = await setPaused(wf.id);
  await logWorkflow(wf.company_id, ctx.user.id, "workflow.paused", wf.id, { cancelled });
  revalidatePath(`/workflows/${wf.id}`);
  revalidatePath("/workflows");
  return { ok: true, data: { cancelled } };
}

/**
 * Runs now. "test": the current draft, with test data; reads and AI for real, actions only shown (never
 * sent). "live": the active version, actions for real (only when the workflow is on).
 */
export async function runWorkflowAction(input: { id: string; mode: "test" | "live"; data?: string }): Promise<ActionResult<{ runId: string }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ id: z.uuid(), mode: z.enum(["test", "live"]), data: z.string().max(50_000).optional() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  // Each run spends AI credits: a per-person rate limit, counted while the workflow is read.
  const [wf, limit] = await Promise.all([editable(ctx, parsed.data.id), takeRateLimit("workflow_run", { companyId: ctx.active.companyId, userId: ctx.user.id })]);
  if (!limit.ok) return rateLimitedResult(limit.retryAfter);
  if (!wf) return { ok: false, error: "not_found" };
  let payload: Record<string, unknown> = { text: parsed.data.data ?? "" };
  try {
    const json = JSON.parse(parsed.data.data ?? "");
    if (json && typeof json === "object" && !Array.isArray(json)) payload = { ...json, text: parsed.data.data };
  } catch {
    // Plain text: available as {{trigger.text}}.
  }
  if (parsed.data.mode === "test") {
    const graph = graphSchema.safeParse(wf.draft);
    if (!graph.success || !graph.data.nodes.some((n) => nodeDef(n.type)?.category === "trigger")) return { ok: false, error: "validation" };
    const run = await enqueueRun({ workflowId: wf.id, companyId: wf.company_id, mode: "test", trigger: "test", triggeredBy: ctx.user.id, input: payload, graph: graph.data });
    after(() => executeRun(run.id));
    return { ok: true, data: { runId: run.id } };
  }
  if (wf.status !== "active" || !wf.active_version_id) return { ok: false, error: "forbidden" };
  const run = await enqueueRun({ workflowId: wf.id, companyId: wf.company_id, mode: "live", trigger: "manual", triggeredBy: ctx.user.id, input: payload, versionId: wf.active_version_id });
  after(() => executeRun(run.id));
  return { ok: true, data: { runId: run.id } };
}

export type RunView = {
  id: string;
  mode: "live" | "test";
  trigger: string;
  status: string;
  errorCode: string | null;
  errorNode: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** When a waiting run goes on by itself (a delay's end, an approval's expiry). */
  resumeAt: string | null;
  /** What its AI steps and searches cost so far (credits). */
  credits: number;
  steps: { nodeId: string; nodeType: string; iteration: number; status: string; output: unknown; errorCode: string | null; durationMs: number | null }[];
  /** What it waits for from this person (null: nothing, or someone else is asked). */
  approval: ApprovalView | null;
};

/** A run and its steps (the editor polls it while it runs). */
export async function getRunAction(input: { runId: string }): Promise<ActionResult<RunView>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const id = z.uuid().safeParse(input.runId);
  if (!id.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const [{ data: run }, { data: steps }, { data: asked }] = await Promise.all([
    supabase.from("workflow_runs").select("id, workflow_id, mode, trigger, status, error_code, error_node, created_at, finished_at, resume_at, credits_used").eq("id", id.data).maybeSingle(),
    supabase.from("workflow_run_steps").select("node_id, node_type, iteration, status, output, error_code, duration_ms, started_at").eq("run_id", id.data).order("started_at"),
    // Only the person asked reads the request (the database's rule): others see the run waiting.
    supabase.from("workflow_approvals").select("id, node_id, message, preview, expires_at, created_at").eq("run_id", id.data).eq("status", "pending").order("created_at").limit(1).maybeSingle(),
  ]);
  if (!run) return { ok: false, error: "not_found" };
  return {
    ok: true,
    data: {
      id: run.id,
      mode: run.mode as RunView["mode"],
      trigger: run.trigger,
      status: run.status,
      errorCode: run.error_code,
      errorNode: run.error_node,
      createdAt: run.created_at,
      finishedAt: run.finished_at,
      resumeAt: run.resume_at,
      credits: Number(run.credits_used ?? 0),
      steps: (steps ?? []).map((s) => ({ nodeId: s.node_id, nodeType: s.node_type, iteration: s.iteration, status: s.status, output: s.output, errorCode: s.error_code, durationMs: s.duration_ms })),
      approval: asked
        ? { id: asked.id, runId: run.id, workflowId: run.workflow_id, workflowName: "", nodeId: asked.node_id, message: asked.message, preview: readPreview(asked.preview), expiresAt: asked.expires_at, createdAt: asked.created_at }
        : null,
    },
  };
}

/**
 * The person asked says yes or no to a waiting run ("À valider"). The database decides (only them, once,
 * before it expires) and logs it without content; the run then goes on at once — or stops, nothing sent.
 */
export async function decideApprovalAction(input: { approvalId: string; decision: "approve" | "refuse" }): Promise<ActionResult<{ status: "approved" | "refused" | "expired" | "cancelled"; changed: boolean }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ approvalId: z.uuid(), decision: z.enum(["approve", "refuse"]) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { data, error } = await (await createClient()).rpc("decide_workflow_approval", { p_approval: parsed.data.approvalId, p_approve: parsed.data.decision === "approve" });
  if (error) return { ok: false, error: error.code === "P0002" ? "not_found" : toErrorCode(error) };
  const row = data?.[0];
  if (!row) return { ok: false, error: "not_found" };
  // Approved: the next steps run now; refused or expired: the run records why it stops.
  if (row.changed) after(() => executeRun(row.run_id));
  revalidatePath("/workflows");
  return { ok: true, data: { status: row.status as "approved" | "refused" | "expired" | "cancelled", changed: row.changed } };
}

export async function deleteWorkflowAction(input: { id: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const id = z.uuid().safeParse(input.id);
  if (!id.success) return { ok: false, error: "validation" };
  const wf = await editable(ctx, id.data);
  if (!wf) return { ok: false, error: "not_found" };
  await setPaused(wf.id);
  const { error } = await (await createClient()).from("workflows").delete().eq("id", wf.id);
  if (error) return { ok: false, error: toErrorCode(error) };
  await logWorkflow(wf.company_id, ctx.user.id, "workflow.deleted", wf.id);
  revalidatePath("/workflows");
  return { ok: true };
}

/** A new secret for the webhook trigger (the old one stops working at once). Shown once. */
export async function rotateWebhookAction(input: { id: string }): Promise<ActionResult<{ secret: string }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const id = z.uuid().safeParse(input.id);
  if (!id.success) return { ok: false, error: "validation" };
  const wf = await editable(ctx, id.data);
  if (!wf) return { ok: false, error: "not_found" };
  const secret = await rotateWebhookSecret(wf.id);
  await logWorkflow(wf.company_id, ctx.user.id, "workflow.webhook_secret", wf.id);
  return { ok: true, data: { secret } };
}

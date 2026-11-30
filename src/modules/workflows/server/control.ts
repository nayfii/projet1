import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import type { WfGraph } from "../graph";

/**
 * Changes only our server makes (the person's right to edit is checked first, with their session):
 * versions at activation, status, scheduling, cancelling waiting runs, the webhook secret, the log.
 */

export async function createVersion(workflowId: string, companyId: string, userId: string, graph: WfGraph): Promise<string> {
  const admin = createAdminClient();
  const { data: last } = await admin.from("workflow_versions").select("version").eq("workflow_id", workflowId).order("version", { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await admin
    .from("workflow_versions")
    .insert({ workflow_id: workflowId, company_id: companyId, version: (last?.version ?? 0) + 1, graph: graph as never, created_by: userId })
    .select("id")
    .single();
  if (error || !data) throw error ?? new Error("version failed");
  return data.id;
}

/**
 * On: the new version runs automatically, with the rights of the person who turned it on (`ownerId`).
 * `conversationId`: the conversation it posts its results into, if any (the conversation's header names it).
 */
export async function setActive(workflowId: string, versionId: string, nextRunAt: string | null, ownerId: string, conversationId: string | null = null) {
  await createAdminClient()
    .from("workflows")
    .update({ status: "active", active_version_id: versionId, next_run_at: nextRunAt, trigger_state: {}, owner_id: ownerId, conversation_id: conversationId })
    .eq("id", workflowId);
}

/**
 * How late the workflows' clock is (its heartbeat, docs/WORKFLOWS.md "The clock"): when it last ran and how late
 * its due items were then. Numbers only (no company's data): what the "Planifier" card says about the time.
 */
export async function clockStatus(): Promise<{ lastAt: string | null; lagMs: number | null }> {
  const { data } = await createAdminClient().from("platform_heartbeats").select("at, detail").eq("name", "workflows.tick").maybeSingle();
  const lag = Number((data?.detail as { lag_ms?: unknown } | null)?.lag_ms);
  return { lastAt: data?.at ?? null, lagMs: Number.isFinite(lag) ? lag : null };
}

/** Pause: no new automatic run; queued and waiting runs are cancelled (an action already done stays done), and their approvals with them. */
export async function setPaused(workflowId: string): Promise<number> {
  const admin = createAdminClient();
  await admin.from("workflows").update({ status: "paused", next_run_at: null }).eq("id", workflowId);
  const { data } = await admin
    .from("workflow_runs")
    .update({ status: "cancelled", finished_at: new Date().toISOString(), error_code: "paused", lease_until: null })
    .eq("workflow_id", workflowId)
    .eq("mode", "live")
    .in("status", ["queued", "waiting"])
    .select("id");
  await admin.from("workflow_approvals").update({ status: "cancelled" }).eq("workflow_id", workflowId).eq("status", "pending");
  return data?.length ?? 0;
}

export const hashSecret = (secret: string) => createHash("sha256").update(secret).digest("hex");

/** A new webhook secret: only its hash is kept; the secret is shown once. */
export async function rotateWebhookSecret(workflowId: string): Promise<string> {
  const secret = `whs_${randomBytes(24).toString("base64url")}`;
  await createAdminClient().from("workflows").update({ webhook_secret_hash: hashSecret(secret) }).eq("id", workflowId);
  return secret;
}

export async function webhookTarget(workflowId: string, secret: string) {
  const { data } = await createAdminClient().from("workflows").select("id, company_id, status, active_version_id, webhook_secret_hash").eq("id", workflowId).maybeSingle();
  if (!data?.webhook_secret_hash || !secret) return null;
  const a = Buffer.from(data.webhook_secret_hash, "hex");
  const b = Buffer.from(hashSecret(secret), "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return data;
}

export async function recentRunCount(workflowId: string, sinceMs: number): Promise<number> {
  const { count } = await createAdminClient().from("workflow_runs").select("id", { count: "exact", head: true }).eq("workflow_id", workflowId).gte("created_at", new Date(Date.now() - sinceMs).toISOString());
  return count ?? 0;
}

export type WorkflowAuditAction = "workflow.activated" | "workflow.paused" | "workflow.deleted" | "workflow.webhook_secret" | "workflow.approval_requested" | "workflow.approval_expired";

/** The company's activity log: ids, codes and counts only, never a run's content. */
export async function logWorkflow(companyId: string, actorId: string | null, action: WorkflowAuditAction, workflowId: string, metadata: Record<string, string | number | boolean | string[] | null> = {}) {
  await createAdminClient().from("audit_log").insert({ scope: "company", company_id: companyId, actor_id: actorId, action, target_type: "workflow", target_id: workflowId, metadata });
}

/** The trigger type of a version (the webhook route checks it is a webhook trigger). */
export async function versionTriggerType(versionId: string): Promise<string | null> {
  const { data } = await createAdminClient().from("workflow_versions").select("graph").eq("id", versionId).maybeSingle();
  const nodes = ((data?.graph ?? {}) as { nodes?: { type?: string }[] }).nodes ?? [];
  return nodes.find((n) => typeof n.type === "string" && n.type.startsWith("trigger."))?.type ?? null;
}

// ─── Approvals (a person in the loop; the decision itself is `decide_workflow_approval`, with their session) ───

export type ApprovalState = { id: string; status: "pending" | "approved" | "refused" | "expired" | "cancelled"; expires_at: string; decided_at: string | null };

/** The approval a run's step asked for (one per run, step and loop item). */
export async function approvalFor(runId: string, nodeId: string, iteration: number): Promise<ApprovalState | null> {
  const { data } = await createAdminClient().from("workflow_approvals").select("id, status, expires_at, decided_at").eq("run_id", runId).eq("node_id", nodeId).eq("iteration", iteration).maybeSingle();
  return (data as ApprovalState | null) ?? null;
}

/** Asks the run's actor for a yes or a no. Asked once: a run that resumes finds the same request. */
export async function requestApproval(input: {
  runId: string;
  workflowId: string;
  companyId: string;
  nodeId: string;
  iteration: number;
  approverId: string;
  message: string;
  preview: unknown;
  expiresAt: string;
}): Promise<ApprovalState> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("workflow_approvals")
    .insert({
      run_id: input.runId,
      workflow_id: input.workflowId,
      company_id: input.companyId,
      node_id: input.nodeId,
      iteration: input.iteration,
      approver_id: input.approverId,
      message: input.message.slice(0, 2000),
      preview: input.preview as never,
      expires_at: input.expiresAt,
    })
    .select("id, status, expires_at, decided_at")
    .single();
  if (error?.code === "23505") {
    const existing = await approvalFor(input.runId, input.nodeId, input.iteration);
    if (existing) return existing;
  }
  if (error || !data) throw error ?? new Error("approval failed");
  await logWorkflow(input.companyId, null, "workflow.approval_requested", input.workflowId, { run: input.runId, node: input.nodeId, expires_at: input.expiresAt });
  return data as ApprovalState;
}

/** Nobody answered in time: the request is closed (the run stops). Returns false when it was answered meanwhile. */
export async function expireApproval(id: string, companyId: string, workflowId: string, runId: string, nodeId: string): Promise<boolean> {
  const { data } = await createAdminClient().from("workflow_approvals").update({ status: "expired" }).eq("id", id).eq("status", "pending").select("id").maybeSingle();
  if (data) await logWorkflow(companyId, null, "workflow.approval_expired", workflowId, { run: runId, node: nodeId });
  return Boolean(data);
}

/** A run that ends (or a branch the run no longer waits for) withdraws what it still asked. */
export async function cancelApprovals(runId: string, only?: { nodeId: string; iteration: number }) {
  let query = createAdminClient().from("workflow_approvals").update({ status: "cancelled" }).eq("run_id", runId).eq("status", "pending");
  if (only) query = query.eq("node_id", only.nodeId).eq("iteration", only.iteration);
  await query;
}

/** Whether a person already answered one of these requests (the run then goes on at once instead of waiting). */
export async function anyDecided(ids: string[]): Promise<boolean> {
  if (ids.length === 0) return false;
  const { data } = await createAdminClient().from("workflow_approvals").select("id").in("id", ids).neq("status", "pending").limit(1);
  return (data ?? []).length > 0;
}

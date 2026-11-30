import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { integrationsPageData } from "@/modules/integrations/server/queries";
import { listMemorySpaces } from "@/modules/memory/server/queries";
import { getCompanyModels } from "@/modules/providers/server/models";
import { readPreview, type ApprovalView } from "../approval";
import { graphSchema, EMPTY_GRAPH } from "../graph";

export type WorkflowSummary = { id: string; name: string; scope: "personal" | "company"; status: "active" | "paused"; templateKey: string | null; lastRunAt: string | null; updatedAt: string; mine: boolean; lastRunStatus: string | null };

/** The workflows this person may see (theirs, the company's). */
export async function listWorkflows(ctx: MemberContext): Promise<{ ready: boolean; workflows: WorkflowSummary[] }> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workflows")
    .select("id, name, scope, status, template_key, last_run_at, updated_at, owner_id")
    .eq("company_id", ctx.active.companyId)
    .order("updated_at", { ascending: false });
  if (error) return { ready: false, workflows: [] };
  const ids = (data ?? []).map((w) => w.id);
  const { data: runs } = ids.length ? await supabase.from("workflow_runs").select("workflow_id, status, created_at").in("workflow_id", ids).order("created_at", { ascending: false }).limit(200) : { data: [] };
  const last = new Map<string, string>();
  for (const r of runs ?? []) if (!last.has(r.workflow_id)) last.set(r.workflow_id, r.status);
  return {
    ready: true,
    workflows: (data ?? []).map((w) => ({
      id: w.id,
      name: w.name,
      scope: w.scope as WorkflowSummary["scope"],
      status: w.status as WorkflowSummary["status"],
      templateKey: w.template_key,
      lastRunAt: w.last_run_at,
      updatedAt: w.updated_at,
      mine: w.owner_id === ctx.user.id,
      lastRunStatus: last.get(w.id) ?? null,
    })),
  };
}

/**
 * The conversations a workflow of this person may post into ("Publier dans une conversation"): their latest ones
 * where they may write, and those the workflow already names. Read with their session (RLS: theirs only).
 */
async function postableConversations(ctx: MemberContext, named: string[]): Promise<{ id: string; title: string | null }[]> {
  const supabase = await createClient();
  const query = () =>
    supabase
      .from("conversations")
      .select("id, title, last_message_at, conversation_participants!inner(user_id, role)")
      .eq("company_id", ctx.active.companyId)
      .eq("conversation_participants.user_id", ctx.user.id)
      .neq("conversation_participants.role", "reader");
  const [{ data: recent }, { data: chosen }] = await Promise.all([
    query().order("last_message_at", { ascending: false, nullsFirst: false }).limit(30),
    named.length ? query().in("id", named.slice(0, 20)) : Promise.resolve({ data: [] as { id: string; title: string | null }[] }),
  ]);
  const seen = new Set<string>();
  return [...(chosen ?? []), ...(recent ?? [])].flatMap((c) => (seen.has(c.id) ? [] : (seen.add(c.id), [{ id: c.id, title: c.title }])));
}

/** What the editor and the copilot may offer: the person's usable connections, writable memories, other workflows, models. */
export async function editorContext(ctx: MemberContext, workflowId: string, options: { conversations?: string[] } = {}) {
  const supabase = await createClient();
  const [integrations, spaces, { data: others }, models, conversations] = await Promise.all([
    integrationsPageData(ctx),
    listMemorySpaces(ctx),
    supabase.from("workflows").select("id, name").eq("company_id", ctx.active.companyId).neq("id", workflowId).eq("status", "active").limit(50),
    getCompanyModels(ctx.active.companyId),
    // The copilot is never given conversations (their titles would go to its model): the editor only.
    options.conversations ? postableConversations(ctx, options.conversations) : Promise.resolve([]),
  ]);
  const ready = new Set(integrations.availability.filter((a) => a.ready).map((a) => a.id as string));
  return {
    connections: integrations.connections
      .filter((c) => c.status === "active" && ready.has(c.provider) && (c.mine || c.scope === "company"))
      .map((c) => ({ id: c.id, provider: c.provider, apps: c.apps, label: c.accountLabel })),
    spaces: spaces.filter((s) => s.canWrite && !s.clientArchived).map((s) => ({ id: s.spaceId, kind: s.kind, name: s.clientName })),
    workflows: (others ?? []).map((w) => ({ id: w.id, name: w.name })),
    models: models.allowed.map((m) => ({ id: m.id, label: m.label, available: models.configured.has(m.provider) })),
    conversations,
  };
}

/**
 * The scheduled tasks (active workflows of this person) that post into this conversation: what its header says
 * ("1 tâche planifiée"). Read with the person's session; only their own workflows, even for the Owner (who sees
 * that colleagues' workflows exist, never where they post).
 */
export async function scheduledTasksFor(ctx: MemberContext, conversationId: string): Promise<{ id: string; name: string }[]> {
  const { data } = await (await createClient())
    .from("workflows")
    .select("id, name")
    .eq("company_id", ctx.active.companyId)
    .eq("conversation_id", conversationId)
    .eq("owner_id", ctx.user.id)
    .eq("status", "active")
    .order("created_at")
    .limit(20);
  return (data ?? []).map((w) => ({ id: w.id, name: w.name }));
}

export async function workflowForEditor(ctx: MemberContext, id: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("workflows")
    .select("id, name, scope, status, owner_id, draft, draft_revision, active_version_id, webhook_secret_hash, updated_at")
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  const [{ data: versions }, { data: runs }, { data: active }] = await Promise.all([
    supabase.from("workflow_versions").select("id, version, created_at").eq("workflow_id", id).order("version", { ascending: false }).limit(10),
    supabase.from("workflow_runs").select("id, mode, trigger, status, error_code, created_at, finished_at").eq("workflow_id", id).order("created_at", { ascending: false }).limit(20),
    // The version that runs, to tell the editor whether the draft has changes not turned on yet.
    data.active_version_id ? supabase.from("workflow_versions").select("graph").eq("id", data.active_version_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return {
    id: data.id,
    name: data.name,
    scope: data.scope as "personal" | "company",
    status: data.status as "active" | "paused",
    mine: data.owner_id === ctx.user.id,
    graph: graphSchema.safeParse(data.draft).data ?? EMPTY_GRAPH,
    revision: data.draft_revision,
    activeVersion: (versions ?? []).find((v) => v.id === data.active_version_id)?.version ?? null,
    activeGraph: active ? (graphSchema.safeParse(active.graph).data ?? null) : null,
    versions: (versions ?? []).map((v) => ({ id: v.id, version: v.version, createdAt: v.created_at })),
    hasWebhookSecret: Boolean(data.webhook_secret_hash),
    runs: (runs ?? []).map((r) => ({ id: r.id, mode: r.mode, trigger: r.trigger, status: r.status, errorCode: r.error_code, createdAt: r.created_at, finishedAt: r.finished_at })),
  };
}

/** A run that stopped on an error or a limit rather than by someone's choice (a pause, a refusal). */
const CHOSEN_STOPS = new Set(["paused", "cancelled", "approval_refused"]);

/**
 * The workflows this person is the author of whose latest real run (not a test) in the last 7 days failed or
 * was stopped by a limit (approval expired, budget, steps…): for the home page's "À regarder". Bounded; read with
 * their session (a run is readable by whoever may edit its workflow).
 */
export async function myWorkflowProblems(ctx: MemberContext, limit = 5): Promise<{ workflowId: string; name: string; status: "failed" | "cancelled"; errorCode: string | null; at: string }[]> {
  const supabase = await createClient();
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  // One request: the runs of the workflows they are the author of (the join filters on the workflow's author).
  const { data: runs } = await supabase
    .from("workflow_runs")
    .select("workflow_id, status, error_code, created_at, finished_at, workflow:workflows!inner(name, owner_id)")
    .eq("company_id", ctx.active.companyId)
    .eq("workflow.owner_id", ctx.user.id)
    .eq("mode", "live")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(200);
  const latest = new Map<string, NonNullable<typeof runs>[number]>();
  for (const r of runs ?? []) if (!latest.has(r.workflow_id)) latest.set(r.workflow_id, r);
  return [...latest.values()]
    .filter((r) => r.status === "failed" || (r.status === "cancelled" && r.error_code !== null && !CHOSEN_STOPS.has(r.error_code)))
    .slice(0, limit)
    .map((r) => ({
      workflowId: r.workflow_id,
      name: (r.workflow as unknown as { name: string } | null)?.name ?? "",
      status: r.status as "failed" | "cancelled",
      errorCode: r.error_code,
      at: r.finished_at ?? r.created_at,
    }));
}

/**
 * What waits for this person's yes or no ("À valider"): live requests only, newest first. Read with
 * their own session: the database shows a request to the person asked and nobody else.
 */
export async function pendingApprovals(ctx: MemberContext): Promise<ApprovalView[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("workflow_approvals")
    .select("id, run_id, workflow_id, node_id, message, preview, expires_at, created_at, workflow:workflows(name)")
    .eq("company_id", ctx.active.companyId)
    .eq("status", "pending")
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(50);
  return (data ?? []).map((a) => ({
    id: a.id,
    runId: a.run_id,
    workflowId: a.workflow_id,
    workflowName: (a.workflow as { name?: string } | null)?.name ?? "",
    nodeId: a.node_id,
    message: a.message,
    preview: readPreview(a.preview),
    expiresAt: a.expires_at,
    createdAt: a.created_at,
  }));
}

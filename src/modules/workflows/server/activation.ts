import "server-only";
import { createClient } from "@/lib/supabase/server";
import { usableConnection } from "@/modules/integrations/server/access";
import { nextRun, postTargets, readsPrivateData, sensitivities, validateGraph, type GraphIssue, type WfGraph } from "../graph";
import { nodeDef, type Sensitivity } from "../nodes";
import { createVersion, logWorkflow, rotateWebhookSecret, setActive } from "./control";
import { actorFor } from "./runtime";

/**
 * Turning a workflow on (Play), shared by the editor's Play and the chat's "Planifier" (CHAT_PARITY 17.2): one
 * path, so a workflow made from the chat is checked, frozen and logged exactly like any other. The caller has
 * checked, with the person's own session, that they may change this workflow.
 */

/**
 * Checks a graph for the person who turns it on: settings, the connections they may use, and the conversations
 * a step posts into — one they take part in and may write in; and, when the workflow reads their own data (the
 * Conscience, a connected app, their e-mails or meetings), one where nobody else reads.
 */
export async function checkGraph(companyId: string, ownerId: string, graph: WfGraph): Promise<GraphIssue[]> {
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
  const targets = new Map<string, { allowed: boolean; others: number }>();
  for (const id of postTargets(graph)) targets.set(id, (await actor.data.postTarget(id)) ?? { allowed: false, others: 0 });
  const issues = validateGraph(
    graph,
    (type, connectionId) => {
      const apps = usable.get(connectionId) ?? [];
      return Object.keys(nodeDef(type)?.capabilities ?? {}).some((a) => apps.includes(a));
    },
    (conversationId) => targets.get(conversationId)?.allowed === true,
  );
  if (readsPrivateData(graph)) {
    for (const n of graph.nodes) {
      const target = n.type === "action.post_conversation" ? targets.get(String(n.config.conversation ?? "")) : undefined;
      if (target?.allowed && target.others > 0) issues.push({ node: n.id, code: "shared_private", field: "conversation" });
    }
  }
  return issues;
}

export type Activation = { status: "active"; webhookSecret?: string; nextRunAt: string | null } | { status: "confirm"; sensitivities: Sensitivity[] } | { status: "invalid"; issues: GraphIssue[] };

/**
 * PLAY: the graph becomes a new immutable version and the workflow runs automatically from now on, with the
 * rights of `userId`. When it may write outside (send, publish, change data), the person confirms once, knowing
 * what (`confirmed`).
 */
export async function activate(wf: { id: string; company_id: string }, userId: string, graph: WfGraph, confirmed: boolean): Promise<Activation> {
  const issues = await checkGraph(wf.company_id, userId, graph);
  if (issues.length) return { status: "invalid", issues };
  const sensitive = sensitivities(graph);
  if (sensitive.length && !confirmed) return { status: "confirm", sensitivities: sensitive };

  const versionId = await createVersion(wf.id, wf.company_id, userId, graph);
  const trigger = graph.nodes.find((n) => nodeDef(n.type)?.category === "trigger")!;
  const next = trigger.type === "trigger.schedule" ? nextRun(trigger.config, new Date()).toISOString() : trigger.type === "trigger.email" ? new Date().toISOString() : null;
  await setActive(wf.id, versionId, next, userId, postTargets(graph)[0] ?? null);
  let webhookSecret: string | undefined;
  if (trigger.type === "trigger.webhook") webhookSecret = await rotateWebhookSecretOnce(wf.id);
  await logWorkflow(wf.company_id, userId, "workflow.activated", wf.id, { sensitivities: sensitive, confirmed, approval: Boolean(graph.settings?.approveSensitive) });
  return { status: "active", webhookSecret, nextRunAt: next };
}

/** The webhook's secret the first time it is turned on (shown once); later Plays keep the one there is. */
async function rotateWebhookSecretOnce(workflowId: string): Promise<string | undefined> {
  const { data } = await (await createClient()).from("workflows").select("webhook_secret_hash").eq("id", workflowId).maybeSingle();
  return data?.webhook_secret_hash ? undefined : rotateWebhookSecret(workflowId);
}

import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { CompanyModelRows } from "@/modules/providers/server/models";
import type { WfGraph } from "../graph";

/**
 * The only door between a workflow run's steps and the database (docs/WORKFLOWS.md "Rights of a run",
 * risk R5 of docs/ARCHITECTURE.md §A6.2).
 *
 * A run has no signed-in session (schedule, webhook, e-mail), so our server reads with its own key —
 * and this file is the only one of the runtime that holds it. What it hands out is bound, when the run
 * starts, to ONE company and ONE person (the actor); a step never chooses either:
 * - content is read and written through SECURITY DEFINER functions that take the company and the actor
 *   and check the actor's rights in SQL (`workflow_match_memory`, `workflow_add_memory_entry`,
 *   `workflow_member_spaces`, `workflow_quota_status`, and a conversation's: `workflow_post_target`,
 *   `workflow_post_message`) — a step cannot pass a memory id to a search;
 * - every other row is filtered here by the bound company, never by the caller.
 * Steps (`steps.ts`) receive this object and no database client: the lint rule on `@/lib/supabase/admin`
 * keeps the service-role client out of every other runtime file, so a filter forgotten in a new step
 * cannot become a read in another company.
 */

const db = () => createAdminClient();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RunData = NonNullable<Awaited<ReturnType<typeof openRunData>>>["data"];

/**
 * The actor, as an active member of an active company today, and the data door bound to them.
 * Null when they are not (the run stops: `owner_inactive`).
 */
export async function openRunData(companyId: string, userId: string) {
  const admin = db();
  const { data: member } = await admin
    .from("company_members")
    .select("role, admin_scopes, status, companies!inner(status, name)")
    .eq("company_id", companyId)
    .eq("user_id", userId)
    .maybeSingle();
  const company = member?.companies as unknown as { status: string; name: string } | undefined;
  if (!member || member.status !== "active" || company?.status !== "active") return null;

  const data = {
    companyId,
    userId,

    /** The actor's credits this period (company and personal limits), as the chat would count them. */
    async quota() {
      const { data: rows } = await admin.rpc("workflow_quota_status", { p_company: companyId, p_user: userId });
      return rows?.[0] ?? null;
    },

    /** The company's model rules (allowed models, Auto, default): configuration of this company only. */
    async modelRows(): Promise<CompanyModelRows> {
      const [allowed, settings] = await Promise.all([
        admin.from("company_allowed_models").select("model_id").eq("company_id", companyId),
        admin.from("company_ai_settings").select("auto_enabled, default_model_id").eq("company_id", companyId).maybeSingle(),
      ]);
      return { allowedIds: (allowed.data ?? []).map((r) => r.model_id), settings: settings.data ?? null };
    },

    /** Memory search over what the actor may read in this company (the memories are chosen in SQL). */
    async searchMemory(query: { keywords: string; embedding: string | null; embeddingModel: string | null; limit: number }) {
      const { data: rows } = await admin.rpc("workflow_match_memory", {
        p_company: companyId,
        p_user: userId,
        p_keywords: query.keywords,
        p_embedding: query.embedding ?? undefined,
        p_limit: query.limit,
        p_embedding_model: query.embeddingModel ?? undefined,
      });
      return (rows ?? []).map((r) => ({ spaceId: r.space_id, title: r.title, content: r.content, date: r.source_date, blockedProviders: r.blocked_providers ?? [] }));
    },

    /** A new entry in a memory of this company the actor may write in; null when refused. */
    async addMemoryEntry(entry: { spaceId: string; title: string; content: string; workflowId: string; runId: string }): Promise<string | null> {
      const { data: id, error } = await admin.rpc("workflow_add_memory_entry", {
        p_company: companyId,
        p_user: userId,
        p_space: entry.spaceId,
        p_title: entry.title,
        p_content: entry.content,
        p_workflow: entry.workflowId,
        p_run: entry.runId,
      });
      return error || !id ? null : id;
    },

    /** The providers a memory of this company is kept away from (empty when none; null when not found). */
    async spaceBlockedProviders(spaceId: string): Promise<string[] | null> {
      const { data, error } = await admin.from("memory_spaces").select("blocked_providers").eq("id", spaceId).eq("company_id", companyId).maybeSingle();
      return error || !data ? null : ((data.blocked_providers ?? []) as string[]);
    },

    /** The search index of an entry this run just added (this company, this actor, a workflow entry). */
    async setEntryEmbedding(entryId: string, embedding: string, model: string): Promise<boolean> {
      const { error } = await admin
        .from("memory_entries")
        .update({ embedding, embedding_model: model })
        .eq("id", entryId)
        .eq("company_id", companyId)
        .eq("author_id", userId)
        .eq("source_type", "workflow");
      return !error;
    },

    /** May the actor post into this conversation of this company now (checked in SQL), and how many others read it. */
    async postTarget(conversationId: string): Promise<{ allowed: boolean; others: number } | null> {
      if (!UUID.test(conversationId)) return null;
      const { data, error } = await admin.rpc("workflow_post_target", { p_company: companyId, p_user: userId, p_conversation: conversationId });
      const row = data?.[0];
      return error || !row ? null : { allowed: row.allowed, others: row.others };
    },

    /**
     * "Publier dans une conversation": the result as an answer of the assistant, written for the actor in a
     * conversation of this company they may write in — the rights checked again in SQL at the insert
     * (`workflow_post_message`). `masked`: the same text as Hide masked it, what later models will read.
     */
    async postMessage(post: { conversationId: string; workflowId: string; runId: string; content: string; masked: string | null; model: string | null; test: boolean; readsPrivate: boolean }): Promise<{ id: string } | { error: "forbidden" | "shared_private" }> {
      if (!UUID.test(post.conversationId)) return { error: "forbidden" };
      const { data, error } = await admin.rpc("workflow_post_message", {
        p_company: companyId,
        p_user: userId,
        p_conversation: post.conversationId,
        p_workflow: post.workflowId,
        p_run: post.runId,
        p_content: post.content,
        p_masked: post.masked ?? "",
        // Null when no model wrote the text (the generated types do not mark this argument as nullable).
        p_model: post.model as string,
        p_test: post.test,
        p_private: post.readsPrivate,
      });
      if (error || !data) return { error: error?.message === "shared_private" ? "shared_private" : "forbidden" };
      return { id: data };
    },

    /**
     * "Déclencher un autre workflow": an active workflow of THIS company that the actor owns or that is
     * shared with the company, queued in this company (the company comes from the run, never the target).
     */
    async startWorkflow(target: string, run: { input: Record<string, unknown>; idempotencyKey: string; triggeredBy: string; parentRunId: string; chain: string[] }): Promise<{ id: string; duplicate: boolean } | null> {
      const { data: wf } = await admin
        .from("workflows")
        .select("id, owner_id, scope, status, active_version_id")
        .eq("id", target)
        .eq("company_id", companyId)
        .maybeSingle();
      if (!wf || wf.status !== "active" || !wf.active_version_id || (wf.owner_id !== userId && wf.scope !== "company")) return null;
      return enqueueRun({ workflowId: wf.id, companyId, mode: "live", trigger: "workflow", triggeredBy: run.triggeredBy, input: run.input, idempotencyKey: run.idempotencyKey, versionId: wf.active_version_id, parentRunId: run.parentRunId, chain: run.chain });
    },
  };
  return { role: member.role, adminScopes: member.admin_scopes ?? [], companyName: company.name, data };
}

/**
 * Puts a run in the queue. The same idempotency key for the same workflow runs once (an e-mail, a
 * webhook delivery, a schedule slot, the step that started it).
 */
export async function enqueueRun(input: {
  workflowId: string;
  companyId: string;
  mode: "live" | "test";
  trigger: "manual" | "schedule" | "webhook" | "email" | "workflow" | "test" | "meeting";
  triggeredBy: string | null;
  input?: Record<string, unknown>;
  idempotencyKey?: string | null;
  versionId?: string | null;
  graph?: WfGraph | null;
  /** A run started by another ("Lancer un autre workflow"): that run, and the workflows above this one. */
  parentRunId?: string | null;
  chain?: string[];
}): Promise<{ id: string; duplicate: boolean }> {
  const admin = db();
  const { data, error } = await admin
    .from("workflow_runs")
    .insert({
      workflow_id: input.workflowId,
      company_id: input.companyId,
      mode: input.mode,
      trigger: input.trigger,
      triggered_by: input.triggeredBy,
      input: (input.input ?? {}) as never,
      idempotency_key: input.idempotencyKey ?? null,
      version_id: input.versionId ?? null,
      graph: (input.graph ?? null) as never,
      parent_run_id: input.parentRunId ?? null,
      chain: input.chain ?? [],
    })
    .select("id")
    .single();
  if (error?.code === "23505" && input.idempotencyKey) {
    const { data: existing } = await admin.from("workflow_runs").select("id").eq("workflow_id", input.workflowId).eq("idempotency_key", input.idempotencyKey).single();
    return { id: existing!.id, duplicate: true };
  }
  if (error || !data) throw error ?? new Error("enqueue failed");
  return { id: data.id, duplicate: false };
}

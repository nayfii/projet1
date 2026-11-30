import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import { embeddingsConfig } from "@/lib/env";
import { hideConfigured } from "@/modules/hide/server/crypto";
import { createConversationMasker, createEphemeralMasker } from "@/modules/hide/server/masker";
import { loadCompanyLists } from "@/modules/hide/server/store";
import { blockedProvidersOf } from "@/modules/memory/server/retrieval";
import { toCatalogModel } from "@/modules/providers/catalog";
import { readCatalog } from "@/modules/providers/server/catalog-store";
import { embeddingModelName, embeddingsAvailable, embedTexts, toVectorLiteral } from "@/modules/providers/server/embeddings";
import { callModel, gateFallback, gateModelCall } from "@/modules/providers/server/call-model";
import { getCompanyModels } from "@/modules/providers/server/models";
import { computeCharge } from "@/modules/usage/credits";
import { evaluateQuota } from "@/modules/usage/quota";
import { CreditBudget } from "@/modules/usage/budget";
import { recordUsage } from "@/modules/usage/server/record";
import { WORKFLOW_LIMITS } from "../nodes";
import { openRunData, type RunData } from "./run-data";

/**
 * A workflow runs with ITS AUTHOR'S rights, also when nobody is signed in (schedule, webhook, e-mail).
 * Our server acts for that person: every right is re-checked at each run with the database's own rules
 * (company and membership active, the author's credits, the memories they may read or write); nothing a
 * workflow does goes beyond what its author could do by hand. Every read and write goes through the
 * run's data door (`run-data.ts`), bound to the run's company and actor: this file holds no database client.
 */

export type Actor = { ctx: MemberContext; data: RunData };

export class RunStop extends Error {
  constructor(
    readonly code:
      | "owner_inactive"
      | "quota_exceeded"
      | "no_model_available"
      | "provider_restricted"
      | "provider_error"
      | "forbidden"
      | "not_found"
      | "timeout"
      | "invalid"
      | "interrupted"
      | "limit"
      | "budget_exceeded",
  ) {
    super(code);
  }
}

/**
 * The credits a run has spent and the most it may spend (the workflow's "budget per run", in credits;
 * null: only the author's own credits limit it). With a limit, it is the engine's own credit budget
 * (`usage/budget.ts`, passed to `callModel({ budget })`): an AI call that cannot fit is refused before
 * anything is sent, its answer is capped to what is left, and the real usage is charged to it. A memory
 * search's embedding is charged to it here. Kept on the run (`credits_used`), so a resumed run goes on
 * counting; once spent, the run stops before its next AI step or search ("budget_exceeded").
 */
export type RunBudget = { readonly limit: number | null; readonly spent: number; readonly credit: CreditBudget | null; add(credits: number): void };

export function runBudget(limit: number | null, spent = 0): RunBudget {
  const credit = limit && limit > 0 ? new CreditBudget(limit, spent) : null;
  let own = Math.max(0, spent);
  return {
    limit: credit ? limit : null,
    credit,
    get spent() {
      return credit ? credit.used : own;
    },
    add(credits) {
      if (!Number.isFinite(credits) || credits <= 0) return;
      if (credit) credit.charge(credits);
      else own += credits;
    },
  };
}

function checkBudget(budget: RunBudget | undefined) {
  if (budget?.credit && (budget.credit.exceeded || budget.credit.left <= 0)) throw new RunStop("budget_exceeded");
}

/** The author, as a member of the workflow's company today (or the run stops). */
export async function actorFor(companyId: string, userId: string): Promise<Actor> {
  const opened = await openRunData(companyId, userId);
  if (!opened) throw new RunStop("owner_inactive");
  const ctx = {
    user: { id: userId, email: "" },
    active: { companyId, companyName: opened.companyName, role: opened.role, adminScopes: opened.adminScopes },
    profile: { fullName: null },
  } as unknown as MemberContext;
  return { ctx, data: opened.data };
}

/** An AI step gives up (and aborts its request) a little before the step's own limit: the call is charged and stopped, never left running. */
const AI_STEP_TIMEOUT_MS = WORKFLOW_LIMITS.stepTimeoutMs - 5_000;

/**
 * One AI step: the author's credits first, the company's allowed models, the text masked by Hide (the
 * model gets placeholders; the answer gets the real values back), usage recorded as "workflow".
 * `blockedProviders`: providers kept away from memories this run has read ("Recherche dans
 * Consciousness"): the model is chosen among the others (`resolveModelAvoiding`), or the step stops
 * with "provider_restricted" and nothing is sent. Since Mission 08: the engine's gate, then its call
 * (`providers/server/call-model.ts`), with a timeout that aborts the request ("timeout").
 */
export async function runAI(actor: Actor, task: { system: string; user: string; model?: string | null; blockedProviders?: readonly string[] }, budget?: RunBudget): Promise<{ text: string; model: string }> {
  const { ctx, data } = actor;
  checkBudget(budget);
  const gateInput = {
    models: data.modelRows().then((rows) => getCompanyModels(ctx.active.companyId, rows)),
    choice: task.model || null,
    route: { text: task.user.slice(0, 2000), imageCount: 0, attachmentChars: 0, historyTokens: Math.ceil(task.user.length / 3.5) },
    blockedProviders: task.blockedProviders,
    quota: data.quota().then((row) =>
      row
        ? evaluateQuota({ periodStart: row.period_start, companyLimit: Number(row.company_limit), companyUsed: Number(row.company_used), userLimit: row.user_limit === null ? null : Number(row.user_limit), userUsed: Number(row.user_used) })
        : null,
    ),
    first: "quota" as const,
  };
  const gate = await gateModelCall(gateInput);
  if (!gate.ok) {
    if (gate.error === "quota_blocked" || gate.error === "quota_unavailable") throw new RunStop("quota_exceeded");
    throw new RunStop(gate.error === "provider_restricted" ? "provider_restricted" : "no_model_available");
  }

  const masker = createEphemeralMasker(await loadCompanyLists(ctx.active.companyId, new Set()));
  const [masked] = await masker.mask([{ text: task.user, spans: masker.detect(task.user).filter((s) => s.category !== "amount") }]);

  const result = await callModel({
    model: gate.model,
    autoRouted: Boolean(gate.routing),
    system: task.system,
    messages: [{ role: "user", content: [{ type: "text", text: masked.masked }] }],
    maxOutputTokens: 3000,
    charge: { companyId: ctx.active.companyId, userId: ctx.user.id, feature: "workflow" },
    timeoutMs: AI_STEP_TIMEOUT_MS,
    budget: budget?.credit ?? null,
    // Mission 09: a provider outage before any word moves to the next allowed model (same rules as the chat).
    fallback: gateFallback(gateInput, gate.models),
  });
  // With a limit, the call charged the run's budget itself; without one, the run only counts.
  if (!budget?.credit) budget?.add(result.credits);
  if (result.refusal?.error === "budget_exceeded") throw new RunStop("budget_exceeded");
  if (result.status !== "ok") throw new RunStop(result.timedOut ? "timeout" : "provider_error");
  // The model that really answered (a failover may have changed it): an answer posted from it says so.
  return { text: masker.restore(result.text), model: result.model?.id ?? gate.model.id };
}

/**
 * "Publier dans une conversation" (CHAT_PARITY 17.2): the step's text posted as an answer of the assistant, for
 * the run's actor — only into a conversation of this company they take part in and may write in, checked in SQL
 * before anything is prepared and again at the insert. Like a chat answer, the participants read the real values
 * and later models what Hide masks: the text is masked with the conversation's own placeholders (stable for the
 * whole conversation), so the next answers read placeholders, never the values. A run that read its actor's own
 * data posts only where they are the only participant (`readsPrivate`).
 */
export async function postToConversation(
  actor: Actor,
  post: { conversationId: string; content: string; model: string | null; workflowId: string; runId: string; test: boolean; readsPrivate: boolean },
): Promise<{ ok: true; id: string } | { ok: false; error: "conversation_unavailable" | "shared_private" | "empty_result" | "hide_unavailable" }> {
  if (!post.content.trim()) return { ok: false, error: "empty_result" };
  const target = await actor.data.postTarget(post.conversationId);
  if (!target?.allowed) return { ok: false, error: "conversation_unavailable" };
  if (post.readsPrivate && target.others > 0) return { ok: false, error: "shared_private" };
  // Without Hide's key (a server set up wrong) nothing could be masked for later models: nothing is posted.
  if (!hideConfigured()) return { ok: false, error: "hide_unavailable" };
  const masker = await createConversationMasker(post.conversationId, await loadCompanyLists(actor.ctx.active.companyId, new Set()));
  const spans = masker.detect(post.content).filter((s) => s.category !== "amount");
  const [first] = spans.length ? await masker.mask([{ text: post.content, spans }]) : [{ masked: post.content }];
  // Values already protected in this conversation stay protected too.
  const shielded = masker.protect(first.masked);
  const masked = shielded === post.content ? null : shielded;
  const posted = await actor.data.postMessage({ conversationId: post.conversationId, workflowId: post.workflowId, runId: post.runId, content: post.content, masked, model: post.model, test: post.test, readsPrivate: post.readsPrivate });
  if ("error" in posted) return { ok: false, error: posted.error === "shared_private" ? "shared_private" : "conversation_unavailable" };
  return { ok: true, id: posted.id };
}

/**
 * One embedding for a run (a search, an entry it adds), counted as usage with the embedding model's
 * price, like the chat's (`memory/server/indexer.ts`). Null when embeddings are unavailable or fail:
 * word search still works and the entry stays findable by its words.
 */
async function embedForRun(ctx: MemberContext, text: string, budget?: RunBudget): Promise<string | null> {
  if (!embeddingsAvailable() || !text.trim()) return null;
  const started = Date.now();
  const result = await embedTexts([text.slice(0, 8000)]);
  const config = embeddingsConfig();
  const priced = (await readCatalog()).find((m) => m.provider === config.provider && m.api_model_id === config.model) ?? null;
  const tokens = result.ok ? result.tokens : 0;
  const charge = priced ? computeCharge(toCatalogModel(priced).pricing, { inputTokens: tokens, outputTokens: 0, cachedInputTokens: 0 }) : { credits: 0, estimatedCostUsd: 0 };
  budget?.add(charge.credits);
  await recordUsage({
    companyId: ctx.active.companyId,
    userId: ctx.user.id,
    feature: "embedding",
    conversationId: null,
    messageId: null,
    provider: config.provider,
    modelId: priced?.id ?? embeddingModelName(),
    apiModelId: embeddingModelName(),
    autoRouted: false,
    inputTokens: tokens,
    outputTokens: 0,
    cachedInputTokens: 0,
    tokensEstimated: false,
    credits: charge.credits,
    estimatedCostUsd: charge.estimatedCostUsd,
    status: result.ok ? "ok" : "error",
    errorCode: result.ok ? null : result.error.code,
    latencyMs: Date.now() - started,
  }).catch(() => undefined);
  return result.ok ? toVectorLiteral(result.vectors[0]) : null;
}

/**
 * "Recherche dans Consciousness": only the memories the author may read, as the chat would find them
 * (current facts only: `match_memory` leaves replaced and expired ones out) — chosen in SQL from the
 * actor's rights, never passed by the step. `blockedProviders`: the providers the memories found are
 * kept away from; the run's later AI steps avoid them.
 */
export async function searchMemory(actor: Actor, query: string, limit: number, budget?: RunBudget): Promise<{ passages: { title: string; content: string; date: string | null }[]; blockedProviders: string[] }> {
  if (!query.trim()) return { passages: [], blockedProviders: [] };
  checkBudget(budget);
  const embedding = await embedForRun(actor.ctx, query, budget);
  const rows = await actor.data.searchMemory({ keywords: query.slice(0, 500), embedding, embeddingModel: embedding ? embeddingModelName() : null, limit });
  return {
    passages: rows.map((r) => ({ title: r.title, content: r.content, date: r.date })),
    blockedProviders: blockedProvidersOf(rows.map((r) => ({ blockedProviders: r.blockedProviders }))),
  };
}

/** "Ajouter à la Conscience": only into a memory the author may write in (checked in SQL); indexed like any entry. */
export async function addMemoryEntry(actor: Actor, spaceId: string, entry: { title: string; content: string; workflowId: string; runId: string }, budget?: RunBudget): Promise<{ id: string }> {
  const id = await actor.data.addMemoryEntry({ spaceId, ...entry });
  if (!id) throw new RunStop("forbidden");
  // A memory kept away from the embeddings provider is never sent to it: the entry is found by its words.
  const blocked = await actor.data.spaceBlockedProviders(spaceId);
  if (!blocked || blocked.includes(embeddingsConfig().provider)) return { id };
  const embedding = await embedForRun(actor.ctx, `${entry.title.slice(0, 200)}\n${entry.content.slice(0, 20_000)}`, budget).catch(() => null);
  if (embedding) await actor.data.setEntryEmbedding(id, embedding, embeddingModelName()).catch(() => false);
  return { id };
}

/**
 * What Hide finds sensitive in the values an approval shows (the company's lists — clients, colleagues,
 * custom terms — and the patterns: IBAN, card, e-mail, phone…), detected on our server. The person asked
 * may see the values; the screen blurs these passages until clicked. Amounts are left visible, as in AI steps.
 */
export async function sensitiveSpans(actor: Actor, texts: string[]): Promise<{ start: number; end: number; category: string }[][]> {
  if (texts.every((t) => !t.trim())) return texts.map(() => []);
  const masker = createEphemeralMasker(await loadCompanyLists(actor.ctx.active.companyId, new Set()));
  return texts.map((text) => masker.detect(text).filter((s) => s.category !== "amount").map((s) => ({ start: s.start, end: s.end, category: s.category })));
}

import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import { embeddingsConfig } from "@/lib/env";
import { createEphemeralMasker } from "@/modules/hide/server/masker";
import { loadCompanyLists } from "@/modules/hide/server/store";
import { blockedProvidersOf } from "@/modules/memory/server/retrieval";
import { toCatalogModel } from "@/modules/providers/catalog";
import { readCatalog } from "@/modules/providers/server/catalog-store";
import { embeddingModelName, embeddingsAvailable, embedTexts, toVectorLiteral } from "@/modules/providers/server/embeddings";
import { defaultChoice, getCompanyModels, resolveModelAvoiding } from "@/modules/providers/server/models";
import { getProvider } from "@/modules/providers/server/registry";
import type { ChatUsage } from "@/modules/providers/types";
import { computeCharge } from "@/modules/usage/credits";
import { evaluateQuota } from "@/modules/usage/quota";
import { recordUsage } from "@/modules/usage/server/record";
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
  constructor(readonly code: "owner_inactive" | "quota_exceeded" | "no_model_available" | "provider_restricted" | "provider_error" | "forbidden" | "not_found" | "timeout" | "invalid" | "interrupted" | "limit") {
    super(code);
  }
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

/**
 * One AI step: the author's credits first, the company's allowed models, the text masked by Hide (the
 * model gets placeholders; the answer gets the real values back), usage recorded as "workflow".
 * `blockedProviders`: providers kept away from memories this run has read ("Recherche dans
 * Consciousness"): the model is chosen among the others (`resolveModelAvoiding`), or the step stops
 * with "provider_restricted" and nothing is sent.
 */
export async function runAI(actor: Actor, task: { system: string; user: string; model?: string | null; blockedProviders?: readonly string[] }): Promise<string> {
  const { ctx, data } = actor;
  const row = await data.quota();
  if (!row) throw new RunStop("quota_exceeded");
  const state = evaluateQuota({ periodStart: row.period_start, companyLimit: Number(row.company_limit), companyUsed: Number(row.company_used), userLimit: row.user_limit === null ? null : Number(row.user_limit), userUsed: Number(row.user_used) });
  if (state.state === "blocked") throw new RunStop("quota_exceeded");

  const models = await getCompanyModels(ctx.active.companyId, await data.modelRows());
  const resolution = resolveModelAvoiding(
    task.model || defaultChoice(models),
    models,
    { text: task.user.slice(0, 2000), imageCount: 0, attachmentChars: 0, historyTokens: Math.ceil(task.user.length / 3.5) },
    task.blockedProviders,
  );
  if (!resolution.ok) throw new RunStop(resolution.error === "provider_restricted" ? "provider_restricted" : "no_model_available");
  const model = resolution.model;

  const masker = createEphemeralMasker(await loadCompanyLists(ctx.active.companyId, new Set()));
  const [masked] = await masker.mask([{ text: task.user, spans: masker.detect(task.user).filter((s) => s.category !== "amount") }]);

  const started = Date.now();
  let text = "";
  let usage: ChatUsage | null = null;
  let failed: string | null = null;
  for await (const event of getProvider(model.provider).stream(
    { apiModelId: model.apiModelId, system: task.system, messages: [{ role: "user", content: [{ type: "text", text: masked.masked }] }], maxOutputTokens: 3000 },
    new AbortController().signal,
  )) {
    if (event.type === "text") text += event.delta;
    else if (event.type === "usage") usage = event.usage;
    else if (event.type === "error") failed = event.error.code;
  }
  const counted = usage ?? { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
  const charge = computeCharge(model.pricing, counted);
  await recordUsage({
    companyId: ctx.active.companyId,
    userId: ctx.user.id,
    feature: "workflow",
    conversationId: null,
    messageId: null,
    provider: model.provider,
    modelId: model.id,
    apiModelId: model.apiModelId,
    autoRouted: Boolean(resolution.routing),
    inputTokens: counted.inputTokens,
    outputTokens: counted.outputTokens,
    cachedInputTokens: counted.cachedInputTokens,
    tokensEstimated: false,
    credits: charge.credits,
    estimatedCostUsd: charge.estimatedCostUsd,
    status: failed ? "error" : "ok",
    errorCode: failed,
    latencyMs: Date.now() - started,
  });
  if (failed) throw new RunStop("provider_error");
  return masker.restore(text);
}

/**
 * One embedding for a run (a search, an entry it adds), counted as usage with the embedding model's
 * price, like the chat's (`memory/server/indexer.ts`). Null when embeddings are unavailable or fail:
 * word search still works and the entry stays findable by its words.
 */
async function embedForRun(ctx: MemberContext, text: string): Promise<string | null> {
  if (!embeddingsAvailable() || !text.trim()) return null;
  const started = Date.now();
  const result = await embedTexts([text.slice(0, 8000)]);
  const config = embeddingsConfig();
  const priced = (await readCatalog()).find((m) => m.provider === config.provider && m.api_model_id === config.model) ?? null;
  const tokens = result.ok ? result.tokens : 0;
  const charge = priced ? computeCharge(toCatalogModel(priced).pricing, { inputTokens: tokens, outputTokens: 0, cachedInputTokens: 0 }) : { credits: 0, estimatedCostUsd: 0 };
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
export async function searchMemory(actor: Actor, query: string, limit: number): Promise<{ passages: { title: string; content: string; date: string | null }[]; blockedProviders: string[] }> {
  if (!query.trim()) return { passages: [], blockedProviders: [] };
  const embedding = await embedForRun(actor.ctx, query);
  const rows = await actor.data.searchMemory({ keywords: query.slice(0, 500), embedding, embeddingModel: embedding ? embeddingModelName() : null, limit });
  return {
    passages: rows.map((r) => ({ title: r.title, content: r.content, date: r.date })),
    blockedProviders: blockedProvidersOf(rows.map((r) => ({ blockedProviders: r.blockedProviders }))),
  };
}

/** "Ajouter à la Conscience": only into a memory the author may write in (checked in SQL); indexed like any entry. */
export async function addMemoryEntry(actor: Actor, spaceId: string, entry: { title: string; content: string; workflowId: string; runId: string }): Promise<{ id: string }> {
  const id = await actor.data.addMemoryEntry({ spaceId, ...entry });
  if (!id) throw new RunStop("forbidden");
  const embedding = await embedForRun(actor.ctx, `${entry.title.slice(0, 200)}\n${entry.content.slice(0, 20_000)}`).catch(() => null);
  if (embedding) await actor.data.setEntryEmbedding(id, embedding, embeddingModelName()).catch(() => false);
  return { id };
}

import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { MODEL_CHOICE_AUTO, toCatalogModel, type CatalogModel } from "../catalog";
import type { ModelHealth } from "../health";
import { nextTier, routeRequest, tierOf, type RouterInput, type RoutingDecision } from "../router";
import type { ProviderId } from "../types";
import { readCatalog } from "./catalog-store";
import { modelHealth } from "./health";
import { configuredProviders } from "./registry";

export type CompanyModels = {
  /** Every enabled model of the platform catalogue. */
  catalog: CatalogModel[];
  /** Models the company allows (enabled ones only). */
  allowed: CatalogModel[];
  autoEnabled: boolean;
  /** Null = Auto. */
  defaultModelId: string | null;
  /** Providers whose API key is present on the server. */
  configured: Set<ProviderId>;
  /** An explicit choice may be answered by another allowed model when its provider is down (Auto always may). */
  fallbackEnabled: boolean;
  /** Which models are down or slow right now (Mission 09; read from memory, never waited for). */
  health: ModelHealth;
};

/** The company's two rows of model rules, when the caller read them itself (a workflow run, `run-data.ts`). */
export type CompanyModelRows = {
  allowedIds: readonly string[];
  settings: { auto_enabled: boolean; default_model_id: string | null; model_fallback_enabled?: boolean | null } | null;
};

/**
 * The company's settings with the user's session (RLS); the catalogue and its prices from the server.
 * `rows`: a workflow running on its own (no signed-in session) passes the rows its data door read for its
 * company — no database client written for a session ever receives our server's key.
 */
export async function getCompanyModels(companyId: string, rows?: CompanyModelRows): Promise<CompanyModels> {
  const read = async (): Promise<CompanyModelRows> => {
    const supabase = await createClient();
    const { data } = await supabase.rpc("company_model_rules", { p_company: companyId });
    return modelRulesFrom(data);
  };
  const [catalogRows, own] = await Promise.all([readCatalog(), rows ?? read()]);
  const catalog = catalogRows.filter((r) => r.is_enabled && r.kind === "chat").map(toCatalogModel);
  const allowedIds = new Set(own.allowedIds);
  const allowed = catalog.filter((m) => allowedIds.has(m.id));
  const autoEnabled = own.settings?.auto_enabled ?? true;
  const defaultModelId = own.settings?.default_model_id && allowedIds.has(own.settings.default_model_id) ? own.settings.default_model_id : null;
  return { catalog, allowed, autoEnabled, defaultModelId, configured: configuredProviders(), fallbackEnabled: own.settings?.model_fallback_enabled === true, health: modelHealth() };
}

/**
 * The company's rules as SQL `company_model_rules` gives them (one request; also read inside the chat screen's
 * `chat_page_data`): the models it allows and its settings row (null without one).
 */
export function modelRulesFrom(value: Json | null | undefined): CompanyModelRows {
  const rules = value as { allowed_ids: string[] | null; settings: CompanyModelRows["settings"] } | null | undefined;
  return { allowedIds: rules?.allowed_ids ?? [], settings: rules?.settings ?? null };
}

/** The choice preselected in a new conversation: the company default, else Auto, else the first usable model. */
export function defaultChoice(models: CompanyModels): string {
  if (models.defaultModelId) return models.defaultModelId;
  if (models.autoEnabled) return MODEL_CHOICE_AUTO;
  return models.allowed.find((m) => models.configured.has(m.provider))?.id ?? models.allowed[0]?.id ?? MODEL_CHOICE_AUTO;
}

export type ModelResolution =
  | { ok: true; model: CatalogModel; routing: RoutingDecision | null }
  | { ok: false; error: "model_not_allowed" | "auto_disabled" | "no_model_available" | "missing_key"; model?: CatalogModel };

/** Turns "auto" or a model id into the model that will answer, enforcing the company's rules. */
export function resolveModel(choice: string, models: CompanyModels, input: RouterInput): ModelResolution {
  if (choice === MODEL_CHOICE_AUTO) {
    if (!models.autoEnabled) return { ok: false, error: "auto_disabled" };
    const usable = models.allowed.filter((m) => models.configured.has(m.provider));
    const decision = routeRequest(input, usable, models.health);
    if (!decision) return { ok: false, error: "no_model_available" };
    return { ok: true, model: usable.find((m) => m.id === decision.modelId)!, routing: decision };
  }
  const model = models.allowed.find((m) => m.id === choice);
  if (!model) return { ok: false, error: "model_not_allowed" };
  if (!models.configured.has(model.provider)) return { ok: false, error: "missing_key", model };
  return { ok: true, model, routing: null };
}

export type PolicyResolution = ModelResolution | { ok: false; error: "provider_restricted" };

/**
 * `resolveModel` for content that some memories keep away from certain providers (the company rule
 * `memory_spaces.blocked_providers`, docs/CONSCIOUSNESS.md §6). Used by every one-shot AI task that
 * sends memory content (`runMemoryTask`, the workflows' `runAI`); the chat applies the same rule in
 * its Context Gateway by leaving such memories out.
 *
 * - Nothing blocked: exactly `resolveModel`.
 * - The model chosen (explicitly, or by Auto) belongs to a provider that may receive the content: kept.
 * - Otherwise: picked like Auto among the company's allowed and configured models whose provider is not
 *   blocked; none → "provider_restricted", and nothing is sent.
 * A choice that fails for another reason (not allowed, no key, Auto off) fails as before.
 */
export function resolveModelAvoiding(choice: string, models: CompanyModels, input: RouterInput, blocked: Iterable<string> = []): PolicyResolution {
  const avoid = new Set<string>(blocked);
  const resolution = resolveModel(choice, models, input);
  if (avoid.size === 0 || !resolution.ok || !avoid.has(resolution.model.provider)) return resolution;
  const permitted = models.allowed.filter((m) => models.configured.has(m.provider) && !avoid.has(m.provider));
  const decision = routeRequest(input, permitted, models.health);
  if (!decision) return { ok: false, error: "provider_restricted" };
  return { ok: true, model: permitted.find((m) => m.id === decision.modelId)!, routing: decision };
}

/** A model that had an outage during this call (`providers/health.ts` OUTAGE_CODES), and its code. */
export type FailedAttempt = { model: CatalogModel; code: string };

/** Outages that concern one model only: another model of the same provider may still answer. */
const MODEL_ONLY = new Set(["model_not_found"]);

/**
 * Failover (Mission 09): who answers after `failed` had an outage before writing anything, or null.
 *
 * - Auto: routed again among the company's other allowed and configured models — one tier up after a light
 *   model (escalation), never a provider that just failed (unless only that model was missing).
 * - An explicit choice: the same, only when the company allows it (`fallbackEnabled`, Administration →
 *   Modèles); its answer then has no Auto reason (routing null) — the note under it says who answered.
 * - Never a provider in `blocked` (memory provider policy, docs/CONSCIOUSNESS.md §6, as `resolveModelAvoiding`).
 */
export function resolveFallback(
  choice: string,
  models: CompanyModels,
  input: RouterInput,
  failed: FailedAttempt[],
  blocked: Iterable<string> = [],
): { model: CatalogModel; routing: RoutingDecision | null } | null {
  const auto = choice === MODEL_CHOICE_AUTO;
  if (failed.length === 0 || (!auto && !models.fallbackEnabled)) return null;
  const avoid = new Set<string>(blocked);
  const failedIds = new Set(failed.map((f) => f.model.id));
  const failedProviders = new Set(failed.filter((f) => !MODEL_ONLY.has(f.code)).map((f) => f.model.provider));
  const usable = models.allowed.filter((m) => models.configured.has(m.provider) && !avoid.has(m.provider) && !failedIds.has(m.id) && !failedProviders.has(m.provider));
  const last = failed[failed.length - 1].model;
  const escalate = tierOf(last) === "light" ? nextTier("light") : input.escalate;
  const decision = routeRequest({ ...input, escalate }, usable, models.health);
  if (!decision) return null;
  return { model: usable.find((m) => m.id === decision.modelId)!, routing: auto ? decision : null };
}

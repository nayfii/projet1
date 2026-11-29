import "server-only";
import { createClient } from "@/lib/supabase/server";
import { MODEL_CHOICE_AUTO, toCatalogModel, type CatalogModel } from "../catalog";
import { routeRequest, type RouterInput, type RoutingDecision } from "../router";
import type { ProviderId } from "../types";
import { readCatalog } from "./catalog-store";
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
};

/** The company's two rows of model rules, when the caller read them itself (a workflow run, `run-data.ts`). */
export type CompanyModelRows = { allowedIds: readonly string[]; settings: { auto_enabled: boolean; default_model_id: string | null } | null };

/**
 * The company's settings with the user's session (RLS); the catalogue and its prices from the server.
 * `rows`: a workflow running on its own (no signed-in session) passes the rows its data door read for its
 * company — no database client written for a session ever receives our server's key.
 */
export async function getCompanyModels(companyId: string, rows?: CompanyModelRows): Promise<CompanyModels> {
  const read = async (): Promise<CompanyModelRows> => {
    const supabase = await createClient();
    const [allowedRes, settingsRes] = await Promise.all([
      supabase.from("company_allowed_models").select("model_id").eq("company_id", companyId),
      supabase.from("company_ai_settings").select("auto_enabled, default_model_id").eq("company_id", companyId).maybeSingle(),
    ]);
    return { allowedIds: (allowedRes.data ?? []).map((r) => r.model_id), settings: settingsRes.data ?? null };
  };
  const [catalogRows, own] = await Promise.all([readCatalog(), rows ?? read()]);
  const catalog = catalogRows.filter((r) => r.is_enabled && r.kind === "chat").map(toCatalogModel);
  const allowedIds = new Set(own.allowedIds);
  const allowed = catalog.filter((m) => allowedIds.has(m.id));
  const autoEnabled = own.settings?.auto_enabled ?? true;
  const defaultModelId = own.settings?.default_model_id && allowedIds.has(own.settings.default_model_id) ? own.settings.default_model_id : null;
  return { catalog, allowed, autoEnabled, defaultModelId, configured: configuredProviders() };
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
    const decision = routeRequest(input, usable);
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
  const decision = routeRequest(input, permitted);
  if (!decision) return { ok: false, error: "provider_restricted" };
  return { ok: true, model: permitted.find((m) => m.id === decision.modelId)!, routing: decision };
}

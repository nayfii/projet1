import "server-only";
import type { CatalogModel } from "@/modules/providers/catalog";
import type { CompanyModels } from "@/modules/providers/server/models";
import { getMyQuota } from "@/modules/usage/server/quota";
import { researchRate, webSearchRate } from "@/modules/usage/server/record";
import { estimateResearch, lightModelOf } from "../plan";
import type { ResearchCost } from "../types";

export type ResearchQuote =
  | { ok: true; light: CatalogModel; cost: ResearchCost; /** Credits left this month (the tighter of the company's and the person's). */ remaining: number }
  | { ok: false; reason: "quota_user" | "quota_company" };

/**
 * What a deep research with `chosen` should cost, and what is left to pay for it: shown before running (the plan's
 * dialog) and checked again when it runs (the chat turn). Rates and the budget per research come from our console
 * (`platform_settings`), never from the code. Read only for a research: an ordinary turn never comes here.
 */
export async function quoteResearch(p: { companyId: string; models: CompanyModels; chosen: CatalogModel; historyChars: number }): Promise<ResearchQuote> {
  const [quota, search, budget] = await Promise.all([getMyQuota(p.companyId), webSearchRate(), researchRate()]);
  if (!quota || budget.credits <= 0) return { ok: false, reason: "quota_company" };
  if (quota.state.state === "blocked") return { ok: false, reason: quota.state.scope === "user" ? "quota_user" : "quota_company" };
  const usable = p.models.allowed.filter((m) => p.models.configured.has(m.provider));
  const light = lightModelOf(usable, p.chosen);
  // Same rough rule as the context builder: about 3.5 characters per token.
  const historyTokens = Math.ceil(Math.min(p.historyChars, 400_000) / 3.5);
  const cost = estimateResearch({ chosen: p.chosen, light, historyTokens, searchCredits: search.credits, budget: budget.credits });
  const s = quota.status;
  const remaining = Math.max(0, Math.min(s.companyLimit - s.companyUsed, s.userLimit === null ? Infinity : s.userLimit - s.userUsed));
  return { ok: true, light, cost, remaining };
}

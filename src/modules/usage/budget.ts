import type { CatalogModel } from "@/modules/providers/catalog";
import { computeCharge } from "./credits";

/**
 * A credit budget for one piece of work (Mission 10): an app's answer, a workflow run — whatever the caller
 * gives one to. Credits are the business unit (CLAUDE.md §11: customers see credits only); tokens convert
 * through the model's prices (`computeCharge`). Pure: no database. The engine uses it around each model call
 * (`providers/server/call-model.ts` `callModel({ budget })`):
 *
 * 1. `plan` before the call: the input's estimated cost must leave room for a useful answer, and the answer's
 *    `maxOutputTokens` is capped to what is left — otherwise nothing is sent ("budget_exceeded");
 * 2. `charge` after it, with the credits really counted (the provider's tokens);
 * 3. `exceeded` says whether the work went past its limit (the answer then explains it stopped).
 *
 * A model without credit prices costs nothing here (like in the quotas). The company's quotas still apply on
 * top: a budget only narrows them.
 */

/** Below this many output tokens left, an answer is not worth starting. */
export const BUDGET_MIN_OUTPUT_TOKENS = 256;

export type BudgetPlan =
  | { ok: true; maxOutputTokens: number; /** The cap came from the budget (an answer stopped there ran out of it). */ capped: boolean }
  | { ok: false; /** Credits the call would need at least (input + a minimal answer). */ needed: number; left: number };

export class CreditBudget {
  private spent: number;

  constructor(
    /** The limit, in credits (> 0). */
    readonly limit: number,
    /** Already used before this object (e.g. earlier steps of the same run). */
    used = 0,
  ) {
    if (!(limit > 0)) throw new Error("budget limit must be positive");
    this.spent = Math.max(0, used);
  }

  get used(): number {
    return round(this.spent);
  }

  get left(): number {
    return round(Math.max(0, this.limit - this.spent));
  }

  get exceeded(): boolean {
    return this.spent > this.limit + 1e-9;
  }

  /** Room for one call of `model`: `inputTokens` estimated, at most `maxOutputTokens` wanted. */
  plan(pricing: CatalogModel["pricing"], inputTokens: number, maxOutputTokens: number): BudgetPlan {
    const input = computeCharge(pricing, { inputTokens: Math.max(0, inputTokens), outputTokens: 0, cachedInputTokens: 0 }).credits;
    const perOutput = pricing.outputCreditsPerMtok / 1_000_000;
    const left = this.limit - this.spent;
    const minimum = input + perOutput * BUDGET_MIN_OUTPUT_TOKENS;
    if (minimum > left + 1e-9) return { ok: false, needed: round(minimum), left: round(Math.max(0, left)) };
    if (perOutput <= 0) return { ok: true, maxOutputTokens, capped: false };
    // A hair of slack: credits are decimals, and 474.9999… tokens are 475.
    const affordable = Math.floor((left - input) / perOutput + 1e-6);
    return affordable < maxOutputTokens ? { ok: true, maxOutputTokens: Math.max(BUDGET_MIN_OUTPUT_TOKENS, affordable), capped: true } : { ok: true, maxOutputTokens, capped: false };
  }

  /** Credits really used by a call (its usage row's). */
  charge(credits: number): void {
    if (credits > 0) this.spent += credits;
  }
}

function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

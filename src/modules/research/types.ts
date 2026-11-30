import type { ProviderId } from "@/modules/providers/types";

/**
 * Deep research (docs/CHAT_PARITY.md 17.4, CP-35): a light model of the chosen provider writes a plan the person
 * reads and edits, the searches run side by side through the providers' own web search (`callModel({ webSearch })`),
 * then the chosen model writes a cited report, stored in the answer as an `artifact-document` (the workspace on the
 * right opens it). Shared by the browser and our server: nothing here reads anything.
 */

export const RESEARCH_LIMITS = {
  /** Searches in a plan: at least one, at most six (the person may add or remove some). */
  minSteps: 1,
  maxSteps: 6,
  /** One search's text, and the report's title. */
  stepChars: 300,
  titleChars: 120,
  /** At most this many searches at once. */
  concurrency: 3,
  /** Web pages kept for the report and shown under the answer. */
  maxSources: 30,
} as const;

/** What the person runs: the report's title and one line per search. */
export type ResearchPlan = { title: string; steps: string[] };

export type ResearchModel = { id: string; provider: ProviderId; label: string };

/** A search, or the report: running, done, failed, or not made (the budget or the time ran out, or Stop). */
export type ResearchStepStatus = "running" | "complete" | "error" | "skipped";

/** Progress shown while a research runs (this browser only; the answer holds the report once done). */
export type ResearchState = { steps: string[]; status: (ResearchStepStatus | null)[]; report: ResearchStepStatus | null };

/**
 * Expected sizes, in tokens, for the credit estimate shown before running (like Confronter's `CONFRONT_ESTIMATE`):
 * a search reads pages through the provider's tool (counted as input), writes notes; the report reads every note.
 */
export const RESEARCH_ESTIMATE = {
  searchInputTokens: 15_000,
  searchOutputTokens: 1_200,
  searchesPerStep: 2,
  reportOverheadTokens: 3_000,
  notesTokensPerStep: 1_200,
  reportOutputTokens: 4_000,
} as const;

/** The estimate shown before running: the report (`base`) plus each search (`perStep`), never above `budget`. */
export type ResearchCost = { base: number; perStep: number; budget: number };

/** Credits a research of `steps` searches is expected to use (rounded up), within its budget. */
export function researchCredits(cost: ResearchCost, steps: number): number {
  return Math.min(cost.budget, Math.ceil(cost.base + cost.perStep * Math.max(0, steps)));
}

/** The plan as typed: trimmed, one line each, bounded, without duplicates or empty lines. */
export function cleanPlan(plan: ResearchPlan): ResearchPlan {
  const line = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max).trim();
  const seen = new Set<string>();
  const steps: string[] = [];
  for (const raw of plan.steps) {
    const step = line(raw.replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/, ""), RESEARCH_LIMITS.stepChars);
    const key = step.toLocaleLowerCase();
    if (!step || seen.has(key)) continue;
    seen.add(key);
    steps.push(step);
    if (steps.length === RESEARCH_LIMITS.maxSteps) break;
  }
  return { title: line(plan.title, RESEARCH_LIMITS.titleChars), steps };
}

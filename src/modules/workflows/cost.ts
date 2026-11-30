import type { CatalogModel } from "@/modules/providers/catalog";
import { computeCharge } from "@/modules/usage/credits";
import { variablesIn, type WfGraph, type WfNode } from "./graph";
import { handlesOf, nodeDef, WORKFLOW_LIMITS } from "./nodes";

/**
 * What one run of a workflow should cost, in credits, before it runs (Mission 22). An ESTIMATE: the prices are
 * the catalogue's (`ai_models`, set in our console: credits per million tokens, `usage/credits.ts`
 * `computeCharge` — the same rule that charges a real run), the token counts are assumptions written below, since
 * what a step will read (an e-mail, a memory passage, an earlier answer) is only known when it runs. Two numbers:
 * a typical run, and a bound with every AI step writing its longest answer and every value at its largest.
 * Pure: the caller resolves which model each AI step would use (the company's rules, Auto's choice).
 */

/** Token counts the estimate assumes (no price here: prices come from the catalogue). */
export const COST_ASSUMPTIONS = {
  /** The same ratio as an AI step's own estimate (`runtime.ts` `runAI`). */
  charsPerToken: 3.5,
  /** A step's fixed instructions (the step's task and rules, about 600 characters). */
  systemTokens: 180,
  /** Each value put into a step's text ({{trigger.text}}, {{steps.x.text}}…): typical, and largest. */
  valueTokens: 400,
  valueTokensMax: 4000,
  /** A typical answer per kind of AI step; the bound is every step's cap (`runAI`: 3,000 tokens). */
  outputTokens: { "ai.generate": 600, "ai.summarize": 300, "ai.classify": 10, "ai.extract": 200, "ai.decide": 60 } as Record<string, number>,
  summaryTokens: { short: 150, medium: 300, long: 600 } as Record<string, number>,
  outputTokensMax: 3000,
  /** Items a loop goes through in a typical run (the bound: its own "at most", 20 by default). */
  loopItems: 5,
  /** A memory search's question, embedded once. */
  searchTokens: 40,
} as const;

const AI_STEPS = new Set(["ai.generate", "ai.summarize", "ai.classify", "ai.extract", "ai.decide"]);

/** The model an AI step would use: its own choice (null: the company's default or Auto), given its text. */
export type ModelPicker = (choice: string | null, text: string) => { model: CatalogModel; auto: boolean } | null;

export type StepEstimate = { id: string; type: string; credits: number; max: number; model: string | null; times: number; maxTimes: number };

export type RunEstimate = {
  /** A typical run, in credits. */
  credits: number;
  /** At most (every answer at its longest, every value at its largest, every loop at its limit). */
  max: number;
  steps: StepEstimate[];
  /** An AI step's model is Auto's choice: the model that answers may differ, and so may the price. */
  auto: boolean;
  /** An AI step's model could not be known (none available): it counts for nothing here. */
  unpriced: boolean;
  /** It starts other workflows ("Lancer un autre workflow"): their own runs are not counted. */
  startsOthers: boolean;
  /** The workflow's own budget per run, when it has one: a run stops before going past it. */
  budget: number | null;
};

const round = (value: number) => Math.round(value * 10_000) / 10_000;

/** How many times each step runs: once, or once per item of each loop it sits in ("Chaque"). */
function multiplicity(graph: WfGraph): Map<string, { times: number; maxTimes: number }> {
  const result = new Map<string, { times: number; maxTimes: number }>();
  const trigger = graph.nodes.find((n) => nodeDef(n.type)?.category === "trigger");
  if (!trigger) return result;
  const queue: { node: WfNode; times: number; maxTimes: number }[] = [{ node: trigger, times: 1, maxTimes: 1 }];
  // A step reached again with more repetitions is walked again (bounded: the graph has no cycle, and 4 visits each at most).
  const visits = new Map<string, number>();
  while (queue.length) {
    const { node, times, maxTimes } = queue.shift()!;
    const known = result.get(node.id);
    if (known && known.times >= times && known.maxTimes >= maxTimes) continue;
    if ((visits.get(node.id) ?? 0) >= 4) continue;
    visits.set(node.id, (visits.get(node.id) ?? 0) + 1);
    result.set(node.id, { times: Math.max(times, known?.times ?? 0), maxTimes: Math.max(maxTimes, known?.maxTimes ?? 0) });
    for (const handle of handlesOf(node)) {
      let next = { times, maxTimes };
      if (node.type === "logic.loop" && handle === "each") {
        const limit = Math.min(Math.max(1, Number(node.config.max) || 20), WORKFLOW_LIMITS.loopItems);
        next = { times: times * Math.min(COST_ASSUMPTIONS.loopItems, limit), maxTimes: maxTimes * limit };
      }
      for (const e of graph.edges) {
        if (e.source !== node.id || e.handle !== handle) continue;
        const target = graph.nodes.find((n) => n.id === e.target);
        if (target) queue.push({ node: target, ...next });
      }
    }
  }
  return result;
}

/** The text an AI step reads, as written by the author, and how many values the run will put in it. */
function readText(node: WfNode): { text: string; values: number } {
  const def = nodeDef(node.type);
  const parts = (def?.fields ?? []).filter((f) => f.template).map((f) => String(node.config[f.key] ?? ""));
  const text = parts.join("\n");
  return { text, values: variablesIn(text).length };
}

export function estimateRun(graph: WfGraph, pick: ModelPicker, search: CatalogModel["pricing"] | null): RunEstimate {
  const times = multiplicity(graph);
  const steps: StepEstimate[] = [];
  let auto = false;
  let unpriced = false;
  let startsOthers = false;
  for (const node of graph.nodes) {
    const count = times.get(node.id);
    if (!count) continue;
    if (node.type === "action.run_workflow") startsOthers = true;
    if (node.type === "ai.memory") {
      const query = String(node.config.query ?? "");
      const tokens = COST_ASSUMPTIONS.searchTokens + Math.ceil(query.replace(/\{\{[^}]*\}\}/g, "").length / COST_ASSUMPTIONS.charsPerToken);
      const one = search ? computeCharge(search, { inputTokens: tokens, outputTokens: 0, cachedInputTokens: 0 }).credits : 0;
      steps.push({ id: node.id, type: node.type, credits: round(one * count.times), max: round(one * count.maxTimes), model: null, times: count.times, maxTimes: count.maxTimes });
      continue;
    }
    if (!AI_STEPS.has(node.type)) continue;
    const { text, values } = readText(node);
    const choice = typeof node.config.model === "string" && node.config.model ? node.config.model : null;
    const picked = pick(choice, text);
    if (!picked) {
      unpriced = true;
      steps.push({ id: node.id, type: node.type, credits: 0, max: 0, model: null, times: count.times, maxTimes: count.maxTimes });
      continue;
    }
    if (picked.auto) auto = true;
    const words = Math.ceil(text.replace(/\{\{[^}]*\}\}/g, "").length / COST_ASSUMPTIONS.charsPerToken);
    const input = COST_ASSUMPTIONS.systemTokens + words + values * COST_ASSUMPTIONS.valueTokens;
    const inputMax = COST_ASSUMPTIONS.systemTokens + words + values * COST_ASSUMPTIONS.valueTokensMax;
    const output =
      node.type === "ai.summarize" ? (COST_ASSUMPTIONS.summaryTokens[String(node.config.length ?? "short")] ?? COST_ASSUMPTIONS.summaryTokens.short) : (COST_ASSUMPTIONS.outputTokens[node.type] ?? 600);
    const typical = computeCharge(picked.model.pricing, { inputTokens: input, outputTokens: output, cachedInputTokens: 0 }).credits;
    const most = computeCharge(picked.model.pricing, { inputTokens: inputMax, outputTokens: COST_ASSUMPTIONS.outputTokensMax, cachedInputTokens: 0 }).credits;
    steps.push({ id: node.id, type: node.type, credits: round(typical * count.times), max: round(most * count.maxTimes), model: picked.model.id, times: count.times, maxTimes: count.maxTimes });
  }
  return {
    credits: round(steps.reduce((sum, s) => sum + s.credits, 0)),
    max: round(steps.reduce((sum, s) => sum + s.max, 0)),
    steps,
    auto,
    unpriced,
    startsOthers,
    budget: graph.settings?.budget ?? null,
  };
}

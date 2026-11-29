import type { CatalogModel, ModelTier } from "./catalog";
import type { ModelHealth } from "./health";
import { estimateTokens, IMAGE_TOKEN_ESTIMATE } from "./tokens";

/**
 * Smart Router (Auto mode): deterministic rules, no AI call (Mission 10 keeps it that way: no extra model call
 * per turn). The decision is returned as codes so the UI can explain it in one line, in the user's language,
 * and every code says what really decided (CLAUDE.md §4.1, §11 "the explanation must stay truthful").
 *
 * Tiers, cheapest first:
 * 0. **deterministic** — no chat model: the rules of the chat turn decide before the router (a group message
 *    without a mention is posted, an app runs its own models, "@Albert" brings his app). **Media** go to their
 *    specialised models, never through this router: images to the image model (`images/intent.ts`), voice to
 *    the transcription model (dictation);
 * 1. **light** (catalogue tier `fast`) — simple questions: short, no attachment, a short conversation;
 * 2. **medium** (`balanced`) — writing, analysis, code, images to read, long content, general requests;
 * 3. **advanced** — long or complex analysis, multi-part or in-depth requests.
 *
 * Escalation (one tier up, said in the reason): a simple question deep in a long conversation, a complex
 * request, and a retry — Regenerate of an answer Auto gave, or a light model that failed (`escalate`).
 * Among the company's allowed and configured models, the router then prefers the tier, the task's strength,
 * then the cheaper model at equal fit; a model reported down is skipped when another can answer, and when
 * speed is the criterion the model observed to answer faster is preferred (`health`, Mission 09).
 */

export type TaskType = "quick" | "writing" | "analysis" | "code" | "long_context" | "vision" | "general";
/** What decided, as shown in the reason line ("Auto : analyse, demande complexe"). */
export type RoutingBasis = "speed" | "quality" | "balance" | "capacity" | "vision" | "complex" | "long_history" | "retry";
export type RoutingTier = "light" | "medium" | "advanced";
export type RoutingDecision = { modelId: string; task: TaskType; basis: RoutingBasis; tier: RoutingTier };

export type RouterInput = {
  text: string;
  imageCount: number;
  /** Characters of document text attached to this message. */
  attachmentChars: number;
  /** Estimated tokens of the conversation so far. */
  historyTokens: number;
  /** At least this tier: a retry (Regenerate of an Auto answer one tier up, a light model that failed). */
  escalate?: RoutingTier;
};

const LONG_CONTEXT_TOKENS = 30_000;
const QUICK_MAX_CHARS = 220;
const DEEP_ANALYSIS_CHARS = 1_500;
/** A simple question in a conversation longer than this is answered by a medium model (it must read it all). */
const LONG_HISTORY_TOKENS = 12_000;

// Matched on lower-case text without accents, as whole words or prefixes.
const CODE = /```|\b(du code|ce code|mon code|this code|my code|some code|coder|script|function|fonction|python|javascript|typescript|sql|regex|json|debug|html|css|vba|macro|formule excel|excel formula)\b|=somme\(|=sum\(/;
const WRITING = /\b(redige|rediger|redaction|ecris|ecrire|reecris|reformule|reformuler|rephrase|rewrite|write|draft|compose|email|e-mail|mail|courrier|lettre|letter|post linkedin|linkedin|article|newsletter|slogan|annonce|communique|proposition commerciale|proposal|traduis|traduire|translate|corrige|relis|proofread)/;
const ANALYSIS = /\b(analyse|analyser|analyze|analysis|compare|comparer|comparison|pourquoi|why|strategie|strategy|evalue|evaluer|evaluate|calcule|calculer|calculate|prevision|forecast|risque|risk|avantages et inconvenients|pros and cons|recommande|recommend|plan d.action|action plan|marge|margin|rentabilite|profitability|diagnostic)/;
/** Requests that ask for depth: the advanced tier. */
const COMPLEX = /\b(etape par etape|step by step|en detail|in detail|detaillee?s?|detailed|approfondi|approfondie|in depth|in-depth|en profondeur|exhaustif|exhaustive|comprehensive|business plan|plan complet|complete plan|strategie complete|full strategy|plusieurs scenarios|several scenarios|scenarios chiffres|due diligence|demontre|demonstrate|prove)\b/;

function normalize(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

export function classifyTask(input: RouterInput): TaskType {
  if (input.imageCount > 0) return "vision";
  const needed = estimateTokens(input.text) + Math.ceil(input.attachmentChars / 3.5) + input.historyTokens;
  if (needed > LONG_CONTEXT_TOKENS) return "long_context";
  const text = normalize(input.text);
  if (CODE.test(text)) return "code";
  // When both appear, the first cue wins: "rédige un email sur la marge" is writing.
  const analysis = ANALYSIS.exec(text)?.index ?? Infinity;
  const writing = WRITING.exec(text)?.index ?? Infinity;
  if (analysis < writing) return "analysis";
  if (writing < analysis) return "writing";
  if (input.text.trim().length <= QUICK_MAX_CHARS && input.attachmentChars === 0) return "quick";
  return "general";
}

/** Several distinct asks in one message (questions, or a numbered list of things to do). */
function multiPart(text: string): boolean {
  const questions = (text.match(/\?/g) ?? []).length;
  const items = (text.match(/^\s*(?:\d+[.)]|[-•*])\s+\S/gm) ?? []).length;
  return questions >= 3 || items >= 4;
}

/** A request that asks for depth (the advanced tier), whatever its task. */
export function isComplex(input: Pick<RouterInput, "text">): boolean {
  return COMPLEX.test(normalize(input.text)) || multiPart(input.text);
}

const PREFERENCES: Record<TaskType, { tier: RoutingTier; strength: string | null; basis: RoutingBasis }> = {
  quick: { tier: "light", strength: "speed", basis: "speed" },
  writing: { tier: "medium", strength: "writing", basis: "quality" },
  analysis: { tier: "medium", strength: "reasoning", basis: "quality" },
  code: { tier: "medium", strength: "code", basis: "quality" },
  long_context: { tier: "medium", strength: "long_context", basis: "capacity" },
  vision: { tier: "medium", strength: "vision", basis: "vision" },
  general: { tier: "medium", strength: null, basis: "balance" },
};

const RANK: Record<RoutingTier, number> = { light: 0, medium: 1, advanced: 2 };
const TIER_OF: Record<ModelTier, RoutingTier> = { fast: "light", balanced: "medium", advanced: "advanced" };

/** The routing tier of a catalogue model. */
export function tierOf(model: Pick<CatalogModel, "tier">): RoutingTier {
  return TIER_OF[model.tier];
}

/** One tier up (a retry), capped at advanced. */
export function nextTier(tier: RoutingTier): RoutingTier {
  return tier === "light" ? "medium" : "advanced";
}

/** What the router aims for, and the reason it will give: rules only. */
export function routingPreference(input: RouterInput): { task: TaskType; tier: RoutingTier; strength: string | null; basis: RoutingBasis } {
  const classified = classifyTask(input);
  // A short message that asks for several things, or for depth, is not a simple question.
  const task: TaskType = classified === "quick" && isComplex(input) ? "general" : classified;
  const pref = { task, ...PREFERENCES[task] };
  // Long, detailed or complex requests deserve the most capable tier (not images to read or long content:
  // there, capacity decides).
  if ((task === "analysis" && input.text.length >= DEEP_ANALYSIS_CHARS) || (["analysis", "code", "writing", "general"].includes(task) && isComplex(input))) {
    pref.tier = "advanced";
    pref.basis = task === "analysis" && input.text.length >= DEEP_ANALYSIS_CHARS && !isComplex(input) ? "quality" : "complex";
  }
  // A simple question deep in a long conversation: the model must read all of it.
  if (task === "quick" && input.historyTokens >= LONG_HISTORY_TOKENS) {
    pref.tier = "medium";
    pref.strength = null;
    pref.basis = "long_history";
  }
  if (input.escalate && RANK[input.escalate] > RANK[pref.tier]) {
    pref.tier = input.escalate;
    pref.basis = "retry";
  }
  return pref;
}

function blendedCost(m: CatalogModel): number {
  // Typical chat request: about 4 input tokens for 1 output token.
  return 4 * m.pricing.inputCreditsPerMtok + m.pricing.outputCreditsPerMtok;
}

/**
 * Picks a model among `models` (already filtered to allowed + enabled + configured).
 * Returns null when no model can take the request. `health`: models reported down are skipped when another
 * can answer; observed speed breaks near-ties when speed is the criterion.
 */
export function routeRequest(input: RouterInput, models: CatalogModel[], health?: ModelHealth): RoutingDecision | null {
  const pref = routingPreference(input);
  const needed =
    estimateTokens(input.text) + Math.ceil(input.attachmentChars / 3.5) + input.historyTokens + input.imageCount * IMAGE_TOKEN_ESTIMATE;
  const fitting = models.filter((m) => m.contextWindow - m.maxOutputTokens >= needed && (input.imageCount === 0 || m.supportsImages));
  if (fitting.length === 0) return null;
  const up = fitting.filter((m) => !health?.get(m.id)?.down);
  const candidates = up.length > 0 ? up : fitting;

  const costs = candidates.map(blendedCost);
  const maxCost = Math.max(...costs, 1);
  const speeds = candidates.map((m) => health?.get(m.id)?.firstTokenMs ?? null);
  const slowest = Math.max(1, ...speeds.filter((s): s is number => s !== null));
  const scored = candidates.map((m, i) => {
    const tierDistance = Math.abs(RANK[TIER_OF[m.tier]] - RANK[pref.tier]);
    let score = 3 - 1.5 * tierDistance;
    // An escalation never settles for a lower tier when a higher one is allowed.
    if (input.escalate && RANK[TIER_OF[m.tier]] < RANK[input.escalate]) score -= 2;
    if (pref.strength && m.strengths.includes(pref.strength)) score += 2;
    if (pref.task === "long_context") score += m.contextWindow / 1_000_000;
    // Cheaper is better at equal fit (0 to -1).
    score -= costs[i] / maxCost;
    const view = health?.get(m.id);
    // A model failing often lately loses ground (up to -1.5), even when not down.
    if (view?.outageRate) score -= 1.5 * Math.min(1, view.outageRate * 2);
    // Speed as the criterion: the model observed to answer faster is preferred (up to +0.5).
    if (pref.basis === "speed" && speeds[i] !== null) score += 0.5 * (1 - speeds[i]! / slowest);
    return { m, score };
  });
  scored.sort((a, b) => b.score - a.score || a.m.sortOrder - b.m.sortOrder);
  return { modelId: scored[0].m.id, task: pref.task, basis: pref.basis, tier: pref.tier };
}

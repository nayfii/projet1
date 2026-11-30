import "server-only";
import { logEvent } from "@/lib/log";
import type { StageTimings } from "@/lib/stage-clock";
import { BUDGET_MIN_OUTPUT_TOKENS, type CreditBudget } from "@/modules/usage/budget";
import { computeCharge } from "@/modules/usage/credits";
import type { QuotaState } from "@/modules/usage/quota";
import { recordUsage, webSearchRate, type UsageEvent } from "@/modules/usage/server/record";
import type { CatalogModel } from "../catalog";
import { normalizeProviderError } from "../errors";
import { isOutage } from "../health";
import type { RouterInput, RoutingDecision } from "../router";
import { estimateTokens } from "../tokens";
import type { ChatMessage, ChatTools, ChatUsage, ProviderError, ProviderId } from "../types";
import { circuitOpen, recordCallOutcome } from "./health";
import { defaultChoice, resolveFallback, resolveModelAvoiding, type CompanyModels, type FailedAttempt } from "./models";
import { getProvider } from "./registry";

/**
 * Cendr Intelligence Engine — the one door to a model (docs/ARCHITECTURE.md §A3, Mission 08). Every path
 * that asks a model something goes through here: the chat's answers, Confronter, the one-shot tasks
 * (`runMemoryTask`: titles, learning, summaries, handovers, suggestions, promotion, import, dictation
 * cleanup, tool drafts, workflow copilot) and the workflows' AI steps (`runAI`). Two halves:
 *
 * 1. `gateModelCall` — the rules before anything is sent: the company's allowed models and Auto
 *    (`resolveModelAvoiding`, the memory provider policy included), and the credits left. The chat runs
 *    it in its "model" stage, before the person's message is saved; the others let `callModel` run it.
 * 2. `callModel` — the call: the provider from the registry, streamed or not, with a timeout that really
 *    aborts the request (the signal reaches the provider SDK: it stops writing and charging), the caller's
 *    own Stop, provider errors mapped to our codes, the usage row written exactly once (real counts, else
 *    the caller's estimate), and one log line of codes and numbers (never content).
 *
 * Since Mission 09 (Model Gateway) a call **fails over**: when the model has an outage (provider down,
 * overloaded, out of credit… `providers/health.ts` OUTAGE_CODES) before writing anything, or its circuit is open,
 * the next model the caller's `fallback` allows is tried (Auto: routed again among the others; an explicit
 * choice: only if the company allows it; never a provider a memory keeps away) — each attempt charged and
 * logged on its own, the switch announced (`fallback` event) so the answer can say it. Since Mission 10 a call
 * may carry a credit **budget** (`usage/budget.ts`): refused before sending when it cannot fit, its answer
 * capped to what is left. Hide stays with the caller: it decides what is masked, saved and restored; the engine
 * only carries what it is given. Media models (speech, images) go through `callMedia`: same registry door, timeout, errors
 * and log line; their usage keeps its own rates (per minute, per image).
 */

/** How long one call may take before it is aborted. The chat's answer stays under the route's 300 s. */
export const CALL_TIMEOUT_MS = {
  /** A chat answer or a Confronter run (its route allows 300 s). */
  answer: 270_000,
  /** One background task (learning, summaries, import, handovers…). */
  task: 120_000,
  /** Short tasks someone waits for: titles, dictation cleanup. */
  quick: 30_000,
} as const;

// ─── 1. The gate: rules and credits, before anything is sent ─────────────────

export type GateRefusal =
  | "model_not_allowed"
  | "auto_disabled"
  | "no_model_available"
  | "missing_key"
  | "provider_restricted"
  | "quota_blocked"
  | "quota_unavailable"
  /** The call's credit budget cannot pay for its input and a minimal answer (`usage/budget.ts`). */
  | "budget_exceeded";

export type ModelGate =
  | { ok: true; model: CatalogModel; routing: RoutingDecision | null; quota: QuotaState; /** The rules read (for a failover). */ models: CompanyModels }
  | { ok: false; error: GateRefusal; /** Which limit stopped it (quota_blocked). */ scope?: "company" | "user"; model?: CatalogModel };

export type GateInput = {
  /** The company's model rules (read with the person's session, or the rows a workflow run read). */
  models: CompanyModels | Promise<CompanyModels>;
  /** "auto", a model id, or nothing: the company's default (`defaultChoice`). */
  choice?: string | null;
  route: RouterInput;
  /** Providers that must not receive this content (memory provider policy, docs/CONSCIOUSNESS.md §6). */
  blockedProviders?: Iterable<string>;
  /** The credits left, read with the caller's rights; null when they could not be read. */
  quota: Promise<QuotaState | null>;
  /**
   * The refusal given when both apply: the chat names the model first (as it always did), background
   * tasks the credits. Both are read side by side either way.
   */
  first: "model" | "quota";
};

export async function gateModelCall(input: GateInput): Promise<ModelGate> {
  // Read side by side. A failed read of the rules is an error, unless the credits already refuse first.
  const [read, quota] = await Promise.all([
    Promise.resolve(input.models).then(
      (models) => ({ ok: true as const, models }),
      (error: unknown) => ({ ok: false as const, error }),
    ),
    input.quota.catch(() => null),
  ]);
  const quotaRefusal: ModelGate | null = !quota
    ? { ok: false, error: "quota_unavailable" }
    : quota.state === "blocked"
      ? { ok: false, error: "quota_blocked", scope: quota.scope === "user" ? "user" : "company" }
      : null;
  if (input.first === "quota" && quotaRefusal) return quotaRefusal;
  if (!read.ok) throw read.error;
  const models = read.models;
  const resolution = resolveModelAvoiding(input.choice ?? defaultChoice(models), models, input.route, input.blockedProviders);
  const modelRefusal: ModelGate | null = resolution.ok ? null : { ok: false, error: resolution.error, ...("model" in resolution && resolution.model ? { model: resolution.model } : {}) };
  const refusal = input.first === "model" ? (modelRefusal ?? quotaRefusal) : (quotaRefusal ?? modelRefusal);
  if (refusal) return refusal;
  if (!resolution.ok || !quota) throw new Error("unreachable");
  return { ok: true, model: resolution.model, routing: resolution.routing, quota, models };
}

/** The failover a gated call allows: the same rules, the same memory policy (Auto, or the company's choice). */
export function gateFallback(input: GateInput, models: CompanyModels): ModelFallback {
  const choice = input.choice ?? defaultChoice(models);
  return { next: (failed) => resolveFallback(choice, models, input.route, failed, input.blockedProviders) };
}

// ─── 2. The call ──────────────────────────────────────────────────────────────

export type ModelCallCharge = {
  companyId: string;
  userId: string;
  feature: UsageEvent["feature"];
  conversationId?: string | null;
  messageId?: string | null;
};

/** Who may answer when a model has an outage before writing anything (Mission 09). */
export type ModelFallback = {
  /** The next model after these failed attempts (in order), or null: the call ends with the last error. */
  next: (failed: FailedAttempt[]) => { model: CatalogModel; routing: RoutingDecision | null } | null;
};

/** At most this many models are tried for one call (the first one and two others). */
export const MAX_ATTEMPTS = 3;

type CallBase = {
  system: string;
  /** The system prompt is the same at every turn: marked for providers that cache at marks (R7). */
  cacheSystem?: boolean;
  messages: ChatMessage[];
  maxOutputTokens: number;
  /** The provider's own web search tool (each search is charged at our team's rate). */
  webSearch?: boolean;
  /**
   * Tools our server runs during the answer (the connected apps, Mission 18). Their results reach the model
   * as more input, charged like any other through the provider's counts for all the steps.
   */
  tools?: ChatTools;
  /** Who is charged, for what (one usage row). */
  charge: ModelCallCharge;
  /** The caller's own stop (the Stop button): the call ends as "aborted". */
  signal?: AbortSignal;
  /** Gives up after this long: the request is aborted (provider SDK signal) and ends as an error. */
  timeoutMs: number;
  /**
   * Tokens charged when the provider sent no counts. "partial": only when something was written or the
   * call was stopped (the chat); "always": whenever counts are missing (Confronter). Absent: nothing.
   */
  estimate?: { inputTokens: number | (() => number); when: "partial" | "always" };
  /** Start of the latency recorded (Date.now() clock); default: when the call starts. */
  startedAt?: number;
  /** Stage timings stored with the usage row (the chat turn's, docs/OBSERVABILITY.md); read at record time. */
  stages?: () => StageTimings;
  /** Another model may answer when this one has an outage before writing anything. A gated call has its own (`null`: none). */
  fallback?: ModelFallback | null;
  /** A credit budget this call must fit in (refused before sending otherwise); charged with the real usage. */
  budget?: CreditBudget | null;
};

/** An already gated model (the chat, Confronter, a workflow step that masked between gate and call). */
type WithModel = CallBase & { model: CatalogModel; /** Auto chose it (from the gate's `routing`): said in the usage row. */ autoRouted?: boolean; gate?: never };
/** The gate runs first; refused → nothing is sent, nothing is charged. */
type WithGate = CallBase & { gate: GateInput; model?: never; autoRouted?: never };

export type ModelCallSpec = WithModel | WithGate;

export type ModelCallEvent =
  | { type: "text"; delta: string }
  | { type: "web_search" }
  | { type: "web_source"; url: string; title: string | null }
  /** The model asked one of our tools; `tool_result` once our server answered it. */
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; name: string }
  /** `from` had an outage before writing anything: `to` answers instead (its routing when Auto chose it). */
  | { type: "fallback"; from: CatalogModel; to: CatalogModel; code: string; routing: RoutingDecision | null };

export type ModelCallResult = {
  status: "ok" | "error" | "aborted" | "refused";
  /** Refused by the gate (nothing sent, nothing charged). */
  refusal: Extract<ModelGate, { ok: false }> | null;
  model: CatalogModel | null;
  /** The gate's routing decision (Auto), when the call ran the gate. */
  routing: RoutingDecision | null;
  /** Everything the model wrote (with placeholders when the caller masked). */
  text: string;
  /** The provider's error, or ours: a timeout is `unavailable` (retryable), with `timedOut`. */
  error: ProviderError | null;
  timedOut: boolean;
  /** What the provider reported (null: nothing). */
  providerUsage: ChatUsage | null;
  /** What was charged: the provider's counts, else the estimate, else zero. */
  counted: ChatUsage;
  tokensEstimated: boolean;
  webSearches: number;
  credits: number;
  estimatedCostUsd: number;
  /** From the start of the call to its first character (null: none). */
  firstTokenMs: number | null;
  /** From the start of the call to the end of the provider's stream. */
  ms: number;
  /** The provider's finish reason ("stop", "length"…), null when it sent none. */
  finishReason: string | null;
  /** The model that should have answered, when another one did (failover), and why. */
  fallbackFrom: { model: CatalogModel; code: string } | null;
  /** Models tried (1 without failover). */
  attempts: number;
  /** The answer's length was capped by the budget (an answer stopped at "length" ran out of it). */
  budgetCapped: boolean;
  /**
   * A loop of tool calls stopped between two steps because the next one would have gone past the budget (Mission
   * 23): what was written so far is kept, nothing more was sent.
   */
  budgetStopped: boolean;
  /** Calls the model made to our tools (`tools`). */
  toolCalls: number;
};

const ZERO: ChatUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };

/**
 * One model call. `stream: true` yields the text as it comes (and the web searches) and returns the
 * result; otherwise the promise gives the result once the answer is complete. Never throws for provider
 * failures: they are in `status` / `error`. Usage is recorded once, before the result is returned, also
 * when the caller stops reading early.
 */
export function callModel(spec: ModelCallSpec & { stream: true }): AsyncGenerator<ModelCallEvent, ModelCallResult>;
export function callModel(spec: ModelCallSpec & { stream?: false }): Promise<ModelCallResult>;
export function callModel(spec: ModelCallSpec & { stream?: boolean }): AsyncGenerator<ModelCallEvent, ModelCallResult> | Promise<ModelCallResult> {
  const events = run(spec);
  if (spec.stream) return events;
  return (async () => {
    for (;;) {
      const next = await events.next();
      if (next.done) return next.value;
    }
  })();
}

async function* run(spec: ModelCallSpec): AsyncGenerator<ModelCallEvent, ModelCallResult> {
  const startedAt = spec.startedAt ?? Date.now();
  let model: CatalogModel;
  let routing: RoutingDecision | null = null;
  let autoRouted: boolean;
  let fallback = spec.fallback ?? null;
  if (spec.gate) {
    const gate = await gateModelCall(spec.gate);
    if (!gate.ok) return refused(gate);
    model = gate.model;
    routing = gate.routing;
    autoRouted = Boolean(gate.routing);
    // A gated call fails over by the same rules, unless its caller said `fallback: null`.
    if (spec.fallback === undefined) fallback = gateFallback(spec.gate, gate.models);
  } else {
    model = spec.model;
    autoRouted = Boolean(spec.autoRouted);
  }

  // One deadline for every attempt: a failover never extends the caller's time.
  const deadline = performance.now() + Math.max(1, spec.timeoutMs);
  const failed: FailedAttempt[] = [];
  let fallbackFrom: ModelCallResult["fallbackFrom"] = null;
  // A model whose circuit is open (it failed several times just now) is skipped when another may answer.
  if (fallback && circuitOpen(model.id)) {
    const next = fallback.next([{ model, code: "unavailable" }]);
    if (next) {
      failed.push({ model, code: "unavailable" });
      fallbackFrom = { model, code: "unavailable" };
      yield { type: "fallback", from: model, to: next.model, code: "unavailable", routing: next.routing };
      model = next.model;
      routing = next.routing;
      autoRouted = Boolean(next.routing);
    }
  }

  for (;;) {
    const outcome = yield* attempt(spec, { model, routing, autoRouted, startedAt, deadline });
    const code = outcome.error ? (outcome.timedOut ? "timeout" : outcome.error.code) : null;
    if (outcome.status === "ok") recordCallOutcome(model.id, { ok: true });
    else if (outcome.status === "error") recordCallOutcome(model.id, { ok: false, code });
    const canSwitch =
      outcome.status === "error" &&
      outcome.text === "" &&
      // A tool already ran (an app was read, a write proposed): another model would do it again.
      outcome.toolCalls === 0 &&
      !outcome.timedOut &&
      isOutage(code) &&
      !spec.signal?.aborted &&
      failed.length + 1 < MAX_ATTEMPTS &&
      performance.now() < deadline;
    const next = canSwitch && fallback ? fallback.next([...failed, { model, code: code! }]) : null;
    if (!next) {
      return { ...outcome, fallbackFrom: fallbackFrom ?? null, attempts: failed.length + 1 };
    }
    failed.push({ model, code: code! });
    fallbackFrom ??= { model, code: code! };
    yield { type: "fallback", from: model, to: next.model, code: code!, routing: next.routing };
    model = next.model;
    routing = next.routing;
    autoRouted = Boolean(next.routing);
  }
}

/** One model, once: streamed, timed, charged (its own usage row) and logged. */
async function* attempt(
  spec: ModelCallSpec,
  a: { model: CatalogModel; routing: RoutingDecision | null; autoRouted: boolean; startedAt: number; deadline: number },
): AsyncGenerator<ModelCallEvent, Omit<ModelCallResult, "fallbackFrom" | "attempts">> {
  const { model } = a;
  // The budget first: nothing is sent when the input and a minimal answer cannot be paid for.
  let maxOutputTokens = spec.maxOutputTokens;
  let budgetCapped = false;
  if (spec.budget) {
    const inputTokens = estimateInput(spec);
    const plan = spec.budget.plan(model.pricing, inputTokens, maxOutputTokens);
    if (!plan.ok) {
      logEvent("info", "ai.call", { feature: spec.charge.feature, provider: model.provider, model: model.id, status: "refused", code: "budget_exceeded", needed: plan.needed, left: plan.left });
      return { ...refused({ ok: false, error: "budget_exceeded", model }), model, routing: a.routing };
    }
    maxOutputTokens = plan.maxOutputTokens;
    budgetCapped = plan.capped;
  }
  // A loop of tool calls under a budget (Mission 23): after each step, the next one must still fit — its input is
  // at least the last step's, and it needs room for a minimal answer — or the answer ends there.
  let budgetStopped = false;
  const budget = spec.budget;
  const tools: ChatTools | undefined =
    spec.tools && budget
      ? {
          ...spec.tools,
          stopAfter: (u) => {
            if (spec.tools!.stopAfter?.(u)) return true;
            const spent = computeCharge(model.pricing, u.total).credits;
            const next = computeCharge(model.pricing, { inputTokens: u.last.inputTokens, outputTokens: BUDGET_MIN_OUTPUT_TOKENS, cachedInputTokens: 0 }).credits;
            if (spent + next <= budget.left + 1e-9) return false;
            budgetStopped = true;
            return true;
          },
        }
      : spec.tools;

  const t0 = performance.now();
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (spec.signal?.aborted) controller.abort();
  else spec.signal?.addEventListener("abort", stop, { once: true });
  let timedOut = false;
  const timer = setTimeout(
    () => {
      timedOut = true;
      controller.abort();
    },
    Math.max(1, a.deadline - performance.now()),
  );

  let text = "";
  let usage: ChatUsage | null = null;
  let error: ProviderError | null = null;
  let finishReason: string | null = null;
  let searches = 0;
  let toolCalls = 0;
  let firstTokenMs: number | null = null;
  let streamMs = 0;
  let finished = false;
  let result: Omit<ModelCallResult, "fallbackFrom" | "attempts"> | null = null;
  try {
    const stream = getProvider(model.provider).stream(
      {
        apiModelId: model.apiModelId,
        system: spec.system,
        messages: spec.messages,
        maxOutputTokens,
        webSearch: spec.webSearch,
        ...(spec.cacheSystem ? { cacheSystem: true } : {}),
        ...(tools ? { tools } : {}),
      },
      controller.signal,
    );
    try {
      for await (const event of untilAborted(stream, controller.signal)) {
        if (event.type === "text") {
          if (!event.delta) continue;
          if (firstTokenMs === null) firstTokenMs = performance.now() - t0;
          text += event.delta;
          yield { type: "text", delta: event.delta };
        } else if (event.type === "usage") usage = event.usage;
        else if (event.type === "done") finishReason = event.finishReason;
        else if (event.type === "web_search") {
          searches += 1;
          yield { type: "web_search" };
        } else if (event.type === "web_source") yield { type: "web_source", url: event.url, title: event.title };
        else if (event.type === "tool_call") {
          toolCalls += 1;
          yield { type: "tool_call", id: event.id, name: event.name, input: event.input };
        } else if (event.type === "tool_result") yield { type: "tool_result", id: event.id, name: event.name };
        else if (event.type === "error") error = event.error;
      }
    } catch (thrown) {
      // Adapters never throw (their contract); an unexpected failure is still an error, never a crash.
      if (!controller.signal.aborted) error = normalizeProviderError(thrown);
    }
    finished = true;
  } finally {
    clearTimeout(timer);
    spec.signal?.removeEventListener("abort", stop);
    streamMs = performance.now() - t0;
    // The caller stopped reading (it left early): the request is aborted, and still charged.
    if (!finished) controller.abort();
    if (timedOut && !error) error = { code: "unavailable", retryable: true };
    const settled = await settle({ spec, model, routing: a.routing, autoRouted: a.autoRouted, text, usage, error, timedOut, searches, toolCalls, firstTokenMs, streamMs, startedAt: a.startedAt, aborted: controller.signal.aborted && !error });
    spec.budget?.charge(settled.credits);
    result = { ...settled, finishReason, budgetCapped, budgetStopped, toolCalls };
  }
  return result;
}

/** Tokens a request will be charged for at least (its caller's estimate, else its text). */
function estimateInput(spec: ModelCallSpec): number {
  const given = spec.estimate?.inputTokens;
  if (typeof given === "number") return given;
  if (typeof given === "function") return given();
  return estimateTokens(spec.system) + spec.messages.reduce((n, m) => n + m.content.reduce((k, p) => k + (p.type === "text" ? estimateTokens(p.text) : 1500), 0), 0);
}

/** Charges the call (once) and logs it. */
async function settle(c: {
  spec: ModelCallSpec;
  model: CatalogModel;
  routing: RoutingDecision | null;
  autoRouted: boolean;
  text: string;
  usage: ChatUsage | null;
  error: ProviderError | null;
  timedOut: boolean;
  aborted: boolean;
  searches: number;
  toolCalls: number;
  firstTokenMs: number | null;
  streamMs: number;
  startedAt: number;
}): Promise<Omit<ModelCallResult, "finishReason" | "fallbackFrom" | "attempts" | "budgetCapped" | "budgetStopped" | "toolCalls">> {
  const { spec, model, error, aborted } = c;
  const status = error ? "error" : aborted ? "aborted" : "ok";
  const estimated = !c.usage && Boolean(spec.estimate) && (spec.estimate!.when === "always" || aborted || c.text.length > 0);
  const counted: ChatUsage =
    c.usage ??
    (estimated
      ? {
          inputTokens: typeof spec.estimate!.inputTokens === "function" ? spec.estimate!.inputTokens() : spec.estimate!.inputTokens,
          outputTokens: estimateTokens(c.text),
          cachedInputTokens: 0,
        }
      : ZERO);
  const tokenCharge = computeCharge(model.pricing, counted);
  // Each web search the provider ran is charged at our team's rate, on top of the tokens.
  const searchRate = c.searches > 0 ? await webSearchRate() : { credits: 0, costUsd: 0 };
  const credits = tokenCharge.credits + c.searches * searchRate.credits;
  const estimatedCostUsd = tokenCharge.estimatedCostUsd + c.searches * searchRate.costUsd;
  const errorCode = error ? (c.timedOut ? "timeout" : error.code) : null;
  let stages: StageTimings | null = null;
  try {
    stages = spec.stages?.() ?? null;
  } catch {
    stages = null;
  }
  const firstTokenMs = c.firstTokenMs === null ? null : Math.round(c.firstTokenMs);
  await recordUsage({
    companyId: spec.charge.companyId,
    userId: spec.charge.userId,
    feature: spec.charge.feature,
    conversationId: spec.charge.conversationId ?? null,
    messageId: spec.charge.messageId ?? null,
    provider: model.provider,
    modelId: model.id,
    apiModelId: model.apiModelId,
    autoRouted: c.autoRouted,
    inputTokens: counted.inputTokens,
    outputTokens: counted.outputTokens,
    cachedInputTokens: counted.cachedInputTokens,
    tokensEstimated: estimated,
    credits,
    estimatedCostUsd,
    status,
    errorCode,
    latencyMs: Date.now() - c.startedAt,
    webSearches: c.searches,
    firstTokenMs,
    stages,
  });
  logEvent(status === "error" ? "warn" : "info", "ai.call", {
    feature: spec.charge.feature,
    provider: model.provider,
    model: model.id,
    status,
    code: errorCode,
    stream_ms: Math.round(c.streamMs),
    first_token_ms: firstTokenMs,
    in_tokens: counted.inputTokens,
    out_tokens: counted.outputTokens,
    estimated,
    cached_tokens: counted.cachedInputTokens,
    cache_write_tokens: c.usage?.cacheWriteInputTokens ?? null,
    searches: c.searches,
    tool_calls: c.toolCalls,
  });
  return {
    status,
    refusal: null,
    model,
    routing: c.routing,
    text: c.text,
    error,
    timedOut: c.timedOut,
    providerUsage: c.usage,
    counted,
    tokensEstimated: estimated,
    webSearches: c.searches,
    credits,
    estimatedCostUsd,
    firstTokenMs,
    ms: Math.round(c.streamMs),
  };
}

function refused(refusal: Extract<ModelGate, { ok: false }>): ModelCallResult {
  return {
    finishReason: null,
    fallbackFrom: null,
    attempts: 0,
    budgetCapped: false,
    budgetStopped: false,
    toolCalls: 0,
    status: "refused",
    refusal,
    model: null,
    routing: null,
    text: "",
    error: null,
    timedOut: false,
    providerUsage: null,
    counted: ZERO,
    tokensEstimated: false,
    webSearches: 0,
    credits: 0,
    estimatedCostUsd: 0,
    firstTokenMs: null,
    ms: 0,
  };
}

/**
 * Reads `source` until it ends or `signal` aborts — whichever comes first. A provider that ignored the
 * signal can no longer hold the caller: the iteration ends at the abort, and the source is asked to end
 * without being waited for.
 */
async function* untilAborted<T>(source: AsyncIterable<T>, signal: AbortSignal): AsyncGenerator<T> {
  const iterator = source[Symbol.asyncIterator]();
  const aborted = new Promise<"aborted">((resolve) => {
    if (signal.aborted) resolve("aborted");
    else signal.addEventListener("abort", () => resolve("aborted"), { once: true });
  });
  let done = false;
  try {
    for (;;) {
      const next = await Promise.race([iterator.next(), aborted]);
      if (next === "aborted" || next.done) {
        done = next !== "aborted";
        return;
      }
      yield next.value;
    }
  } finally {
    if (!done) void Promise.resolve(iterator.return?.()).catch(() => undefined);
  }
}

// ─── Media models (speech, images) ───────────────────────────────────────────

export type MediaCallResult<T> = { ok: true; value: T; ms: number } | { ok: false; error: ProviderError; timedOut: boolean; ms: number };

/**
 * One call to a media model (speech → text, an image), through the registry's door (`registry.ts`
 * `transcriptionModel` / `imageModel`): a timeout that aborts the request, errors mapped to our codes,
 * one log line. Usage stays with the caller (its rate is per minute or per image, set by our team).
 */
export async function callMedia<T>(
  spec: { kind: "transcription" | "image"; feature: UsageEvent["feature"]; provider: ProviderId; model: string; timeoutMs: number; signal?: AbortSignal },
  run: (signal: AbortSignal) => Promise<T>,
): Promise<MediaCallResult<T>> {
  const t0 = performance.now();
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (spec.signal?.aborted) controller.abort();
  else spec.signal?.addEventListener("abort", stop, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(1, spec.timeoutMs));
  const aborted = new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));
  aborted.catch(() => undefined);
  let outcome: MediaCallResult<T>;
  try {
    const value = await Promise.race([run(controller.signal), aborted]);
    outcome = { ok: true, value, ms: Math.round(performance.now() - t0) };
  } catch (thrown) {
    const error: ProviderError = timedOut ? { code: "unavailable", retryable: true } : normalizeProviderError(thrown);
    outcome = { ok: false, error, timedOut, ms: Math.round(performance.now() - t0) };
  } finally {
    clearTimeout(timer);
    spec.signal?.removeEventListener("abort", stop);
  }
  logEvent(outcome.ok ? "info" : "warn", "ai.call", {
    feature: spec.feature,
    kind: spec.kind,
    provider: spec.provider,
    model: spec.model,
    status: outcome.ok ? "ok" : "error",
    code: outcome.ok ? null : outcome.timedOut ? "timeout" : outcome.error.code,
    stream_ms: outcome.ms,
  });
  return outcome;
}

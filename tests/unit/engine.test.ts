import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogModel } from "@/modules/providers/catalog";
import type { CompanyModels } from "@/modules/providers/server/models";
import type { ChatEvent, ChatProvider, ChatRequest } from "@/modules/providers/types";
import type { UsageEvent } from "@/modules/usage/server/record";
import { startStageClock, stageFields } from "@/lib/stage-clock";

/**
 * Cendr Intelligence Engine (Mission 08): the one door to a model (`providers/server/call-model.ts`).
 * The provider is a stand-in here; the usage writer and the log are recorded, so each test sees what the
 * engine charged and what it wrote in the logs. The real flows (chat, Confronter, tasks, workflows) are
 * covered by the integration and end-to-end tests that already existed before the engine.
 */

const state = vi.hoisted(() => ({
  provider: null as null | ((request: ChatRequest, signal: AbortSignal) => AsyncIterable<ChatEvent>),
  signals: [] as AbortSignal[],
  calls: 0,
  usage: [] as UsageEvent[],
  logs: [] as { event: string; fields: Record<string, unknown> }[],
}));
vi.mock("@/modules/providers/server/registry", () => ({
  getProvider: (id: string): ChatProvider => ({
    id: id as ChatProvider["id"],
    isConfigured: () => true,
    stream: (request, signal) => {
      state.calls += 1;
      state.signals.push(signal);
      return state.provider!(request, signal);
    },
  }),
  configuredProviders: () => new Set(["openai", "anthropic", "google"]),
}));
vi.mock("@/modules/usage/server/record", () => ({
  recordUsage: async (event: UsageEvent) => {
    state.usage.push(event);
  },
  webSearchRate: async () => ({ credits: 2, costUsd: 0.01 }),
}));
vi.mock("@/lib/log", () => ({
  logEvent: (_level: string, event: string, fields: Record<string, unknown>) => {
    state.logs.push({ event, fields });
  },
}));

const { callModel, callMedia, gateModelCall } = await import("@/modules/providers/server/call-model");
const { resetModelHealth } = await import("@/modules/providers/server/health");
const { resolveFallback } = await import("@/modules/providers/server/models");
const { CreditBudget } = await import("@/modules/usage/budget");

const pricing = { inputUsdPerMtok: 1, outputUsdPerMtok: 4, cachedInputUsdPerMtok: 0.1, inputCreditsPerMtok: 1000, outputCreditsPerMtok: 4000, cachedInputCreditsPerMtok: 100 };
const model = (id: string, provider: CatalogModel["provider"], tier: CatalogModel["tier"] = "balanced"): CatalogModel => ({
  id,
  provider,
  apiModelId: `${id}-api`,
  label: id,
  tier,
  contextWindow: 200_000,
  maxOutputTokens: 8000,
  supportsImages: false,
  strengths: [],
  sortOrder: 0,
  pricing,
});
const claude = model("claude", "anthropic");
const charge = { companyId: "c1", userId: "u1", feature: "memory" as const };
const base = { model: claude, system: "Task: test.", messages: [{ role: "user" as const, content: [{ type: "text" as const, text: "Bonjour, budget Atlas 18 000 €" }] }], maxOutputTokens: 100, charge, timeoutMs: 5_000 };

/** A provider that writes `words`, then its counts (unless `counts` is false). */
function writes(words: string[], counts = true) {
  return async function* (_request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
    for (const word of words) {
      if (signal.aborted) return;
      await new Promise((r) => setTimeout(r, 1));
      yield { type: "text", delta: word };
    }
    if (counts) yield { type: "usage", usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0 } };
    yield { type: "done", finishReason: "stop" };
  };
}

beforeEach(() => {
  resetModelHealth();
  state.provider = null;
  state.signals = [];
  state.calls = 0;
  state.usage = [];
  state.logs = [];
});

describe("callModel: one call, charged once", () => {
  it("returns the text, charges the provider's counts once, and logs codes and numbers only", async () => {
    state.provider = writes(["Le ", "budget ", "est ", "validé."]);
    const result = await callModel(base);
    expect(result).toMatchObject({ status: "ok", text: "Le budget est validé.", error: null, tokensEstimated: false, counted: { inputTokens: 100, outputTokens: 20 } });
    expect(result.credits).toBeCloseTo(0.18, 6);
    expect(result.firstTokenMs).not.toBeNull();
    expect(state.usage).toHaveLength(1);
    expect(state.usage[0]).toMatchObject({ companyId: "c1", userId: "u1", feature: "memory", provider: "anthropic", modelId: "claude", apiModelId: "claude-api", status: "ok", errorCode: null, inputTokens: 100, outputTokens: 20, tokensEstimated: false, autoRouted: false, webSearches: 0 });
    expect(state.usage[0].firstTokenMs).toEqual(result.firstTokenMs);
    // One log line, without the prompt or the answer.
    expect(state.logs.map((l) => l.event)).toEqual(["ai.call"]);
    const line = JSON.stringify(state.logs[0].fields);
    expect(line).not.toContain("budget");
    expect(line).not.toContain("Bonjour");
    expect(state.logs[0].fields).toMatchObject({ feature: "memory", provider: "anthropic", model: "claude", status: "ok", in_tokens: 100, out_tokens: 20 });
  });

  it("streams: yields the text as it comes and returns the same result; still charged once", async () => {
    state.provider = writes(["a", "b", "c"]);
    const call = callModel({ ...base, stream: true });
    const seen: string[] = [];
    let next = await call.next();
    while (!next.done) {
      if (next.value.type === "text") seen.push(next.value.delta);
      next = await call.next();
    }
    expect(seen).toEqual(["a", "b", "c"]);
    expect(next.value).toMatchObject({ status: "ok", text: "abc" });
    expect(state.usage).toHaveLength(1);
  });

  it("a reader that stops early aborts the request, and the call is still charged once (as aborted)", async () => {
    state.provider = writes(["un ", "deux ", "trois ", "quatre "]);
    const call = callModel({ ...base, stream: true, estimate: { inputTokens: 50, when: "partial" } });
    await call.next();
    await call.return(undefined as never);
    expect(state.signals[0].aborted).toBe(true);
    expect(state.usage).toHaveLength(1);
    expect(state.usage[0]).toMatchObject({ status: "aborted", tokensEstimated: true, inputTokens: 50 });
  });

  it("the caller's Stop ends it as aborted; the words written are estimated so stopping is never free", async () => {
    const stop = new AbortController();
    state.provider = async function* (_request, signal) {
      yield { type: "text", delta: "Une réponse " };
      stop.abort();
      await new Promise((r) => setTimeout(r, 5));
      if (signal.aborted) return;
      yield { type: "text", delta: "jamais lue" };
    };
    const result = await callModel({ ...base, signal: stop.signal, estimate: { inputTokens: 42, when: "partial" } });
    expect(result).toMatchObject({ status: "aborted", text: "Une réponse ", tokensEstimated: true, counted: { inputTokens: 42, outputTokens: 4 } });
    expect(state.usage).toHaveLength(1);
    expect(state.usage[0]).toMatchObject({ status: "aborted", errorCode: null });
  });

  it("charges web searches at our team's rate, on top of the tokens", async () => {
    state.provider = async function* () {
      yield { type: "web_search" };
      yield { type: "web_source", url: "https://example.com/a", title: "A" };
      yield { type: "text", delta: "D'après example.com…" };
      yield { type: "usage", usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0 } };
      yield { type: "done", finishReason: "stop" };
    };
    const events: string[] = [];
    const call = callModel({ ...base, webSearch: true, stream: true });
    let next = await call.next();
    while (!next.done) {
      events.push(next.value.type);
      next = await call.next();
    }
    expect(events).toEqual(["web_search", "web_source", "text"]);
    expect(next.value.webSearches).toBe(1);
    expect(next.value.credits).toBeCloseTo(2.18, 6);
    expect(state.usage[0]).toMatchObject({ webSearches: 1 });
  });
});

describe("callModel: a timeout really aborts", () => {
  it("the provider receives the abort: it stops writing, the call ends as a retryable error, charged once as a timeout", async () => {
    let wrote = 0;
    state.provider = async function* (_request, signal) {
      for (;;) {
        await new Promise((r) => setTimeout(r, 5));
        if (signal.aborted) return;
        wrote += 1;
        yield { type: "text", delta: "x" };
      }
    };
    const started = Date.now();
    const result = await callModel({ ...base, timeoutMs: 60, estimate: { inputTokens: 10, when: "partial" } });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(state.signals[0].aborted).toBe(true);
    expect(result).toMatchObject({ status: "error", timedOut: true, error: { code: "unavailable", retryable: true }, tokensEstimated: true });
    // Nothing more is written once aborted.
    const after = wrote;
    await new Promise((r) => setTimeout(r, 40));
    expect(wrote).toBe(after);
    expect(state.usage).toHaveLength(1);
    expect(state.usage[0]).toMatchObject({ status: "error", errorCode: "timeout" });
    expect(state.logs[0].fields).toMatchObject({ status: "error", code: "timeout" });
  });

  it("a provider that ignores the signal cannot hold the caller past the timeout", async () => {
    state.provider = async function* () {
      await new Promise(() => undefined); // never answers
      yield { type: "text", delta: "never" } as ChatEvent;
    };
    const started = Date.now();
    const result = await callModel({ ...base, timeoutMs: 50 });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(result).toMatchObject({ status: "error", timedOut: true, text: "" });
    // Nothing written, nothing estimated (background tasks): a zero row, still recorded once.
    expect(state.usage).toHaveLength(1);
    expect(state.usage[0]).toMatchObject({ inputTokens: 0, outputTokens: 0, credits: 0, errorCode: "timeout" });
  });
});

describe("callModel: errors mapped to our codes", () => {
  it("a provider error event keeps its code and retryability", async () => {
    state.provider = async function* () {
      yield { type: "error", error: { code: "rate_limited", retryable: true, status: 429 } };
    };
    const result = await callModel(base);
    expect(result).toMatchObject({ status: "error", timedOut: false, error: { code: "rate_limited", retryable: true } });
    expect(state.usage[0]).toMatchObject({ status: "error", errorCode: "rate_limited", tokensEstimated: false, credits: 0 });
  });

  it("an unexpected throw is mapped (never a crash, never the provider's message)", async () => {
    state.provider = async function* () {
      yield { type: "text", delta: "début" };
      throw Object.assign(new Error("secret prompt echoed by the SDK"), { statusCode: 503 });
    };
    const result = await callModel(base);
    expect(result).toMatchObject({ status: "error", error: { code: "unavailable", retryable: true, status: 503 } });
    expect(JSON.stringify(state.logs)).not.toContain("secret prompt");
  });

  it("estimates when counts are missing: 'always' (Confronter) even with nothing written; 'partial' (chat) only when something was", async () => {
    state.provider = async function* () {
      yield { type: "error", error: { code: "unavailable", retryable: true } };
    };
    const always = await callModel({ ...base, estimate: { inputTokens: () => 70, when: "always" } });
    expect(always).toMatchObject({ tokensEstimated: true, counted: { inputTokens: 70, outputTokens: 0 } });
    const partial = await callModel({ ...base, estimate: { inputTokens: 70, when: "partial" } });
    expect(partial).toMatchObject({ tokensEstimated: false, counted: { inputTokens: 0, outputTokens: 0 } });
    expect(state.usage.map((u) => u.tokensEstimated)).toEqual([true, false]);
  });

  it("stores the caller's stage timings with the usage row (numbers only)", async () => {
    state.provider = writes(["ok"]);
    await callModel({ ...base, stages: () => ({ scope: 12, intent: 1, execution: 30, total: 43 }) });
    expect(state.usage[0].stages).toEqual({ scope: 12, intent: 1, execution: 30, total: 43 });
  });
});

describe("gate: rules and credits before anything is sent", () => {
  const gpt = model("gpt", "openai");
  const models: CompanyModels = { catalog: [claude, gpt], allowed: [claude, gpt], autoEnabled: true, defaultModelId: "claude", configured: new Set(["anthropic", "openai"]), fallbackEnabled: false, health: new Map() };
  const route = { text: "Bonjour", imageCount: 0, attachmentChars: 0, historyTokens: 0 };
  const ok = { state: "ok" as const, scope: null, ratio: 0.1 };
  const blocked = { state: "blocked" as const, scope: "user" as const, ratio: 1.2 };

  it("passes with the company's default, or the model asked for", async () => {
    expect(await gateModelCall({ models, route, quota: Promise.resolve(ok), first: "quota" })).toMatchObject({ ok: true, model: { id: "claude" }, routing: null });
    expect(await gateModelCall({ models, choice: "gpt", route, quota: Promise.resolve(ok), first: "quota" })).toMatchObject({ ok: true, model: { id: "gpt" } });
  });

  it("the chat names the model first, background tasks the credits (both read side by side)", async () => {
    const both = { models, choice: "mistral", route, quota: Promise.resolve(blocked) };
    expect(await gateModelCall({ ...both, first: "model" })).toEqual({ ok: false, error: "model_not_allowed" });
    expect(await gateModelCall({ ...both, first: "quota" })).toEqual({ ok: false, error: "quota_blocked", scope: "user" });
    expect(await gateModelCall({ models, route, quota: Promise.resolve(null), first: "model" })).toEqual({ ok: false, error: "quota_unavailable" });
  });

  it("keeps content away from a blocked provider, or refuses", async () => {
    expect(await gateModelCall({ models, route, blockedProviders: ["anthropic"], quota: Promise.resolve(ok), first: "quota" })).toMatchObject({ ok: true, model: { provider: "openai" } });
    expect(await gateModelCall({ models, route, blockedProviders: ["anthropic", "openai"], quota: Promise.resolve(ok), first: "quota" })).toEqual({ ok: false, error: "provider_restricted" });
  });

  it("a refused call sends nothing and charges nothing", async () => {
    state.provider = writes(["never"]);
    const { model: _m, ...rest } = base;
    void _m;
    const result = await callModel({ ...rest, gate: { models, route, quota: Promise.resolve(blocked), first: "quota" } });
    expect(result).toMatchObject({ status: "refused", refusal: { error: "quota_blocked" }, model: null });
    expect(state.calls).toBe(0);
    expect(state.usage).toHaveLength(0);
  });

  it("a call through the gate is charged as routed by Auto when Auto chose", async () => {
    state.provider = writes(["ok"]);
    const { model: _m, ...rest } = base;
    void _m;
    const result = await callModel({ ...rest, gate: { models, choice: "auto", route, quota: Promise.resolve(ok), first: "quota" } });
    expect(result.status).toBe("ok");
    expect(result.routing).not.toBeNull();
    expect(state.usage[0].autoRouted).toBe(true);
  });
});

describe("callMedia: speech and images through the same door", () => {
  it("returns the value, or a mapped error; a timeout aborts the request", async () => {
    expect(await callMedia({ kind: "image", feature: "image", provider: "openai", model: "img", timeoutMs: 1_000 }, async () => "png")).toMatchObject({ ok: true, value: "png" });
    const failed = await callMedia({ kind: "transcription", feature: "dictation", provider: "openai", model: "stt", timeoutMs: 1_000 }, async () => {
      throw Object.assign(new Error("x"), { statusCode: 401 });
    });
    expect(failed).toMatchObject({ ok: false, timedOut: false, error: { code: "auth_failed" } });
    let seen: AbortSignal | null = null;
    const slow = await callMedia({ kind: "image", feature: "avatar", provider: "openai", model: "img", timeoutMs: 30 }, (signal) => {
      seen = signal;
      return new Promise(() => undefined);
    });
    expect(slow).toMatchObject({ ok: false, timedOut: true, error: { code: "unavailable", retryable: true } });
    expect(seen!.aborted).toBe(true);
    expect(state.logs.map((l) => l.fields.code)).toEqual([null, "auth_failed", "timeout"]);
  });
});

describe("stage clock: consecutive stages that add up", () => {
  it("closes each stage at the next, adds a stage closed twice, keeps the first point", () => {
    let t = 1000;
    const clock = startStageClock(() => t);
    t += 12;
    clock.end("scope");
    t += 3;
    clock.end("intent");
    t += 5;
    clock.point("first_token");
    t += 20;
    clock.end("execution");
    t += 4;
    clock.end("usage");
    t += 2;
    clock.point("first_token");
    clock.end("memory");
    t += 1;
    clock.end("usage");
    expect(clock.snapshot()).toEqual({ scope: 12, intent: 3, execution: 25, usage: 5, memory: 2, first_token: 20, total: 47 });
    expect(clock.elapsed()).toBe(47);
    expect(stageFields({ scope: 12, total: 47 })).toEqual({ scope_ms: 12, total_ms: 47 });
  });
});

// ─── Mission 09: failover ─────────────────────────────────────────────────────

/** A provider per id: `failing` ones answer with that error before writing anything. */
function byProvider(failing: Record<string, string>, words = ["Réponse ", "de ", "secours."]) {
  return async function* (request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
    const provider = request.apiModelId.split("-")[0];
    if (failing[provider]) {
      yield { type: "error", error: { code: failing[provider] as never, retryable: true } };
      return;
    }
    yield* writes(words)(request, signal);
  };
}

describe("callModel: failover when a model has an outage before writing anything (Mission 09)", () => {
  const gpt = model("gpt", "openai");
  const gemini = model("gemini", "google");
  const fast = model("haiku", "anthropic", "fast");
  const company = (extra: Partial<CompanyModels> = {}): CompanyModels => ({
    catalog: [claude, gpt, gemini, fast],
    allowed: [claude, gpt, gemini, fast],
    autoEnabled: true,
    defaultModelId: null,
    configured: new Set(["anthropic", "openai", "google"]),
    fallbackEnabled: false,
    health: new Map(),
    ...extra,
  });
  const route = { text: "Rédige un e-mail de relance", imageCount: 0, attachmentChars: 0, historyTokens: 0 };
  const next = (models: CompanyModels, choice = "auto", blocked: string[] = []) => ({ next: (failed: Parameters<typeof resolveFallback>[3]) => resolveFallback(choice, models, route, failed, blocked) });

  it("Auto: another provider answers; each attempt has its own usage row; the switch is announced", async () => {
    state.provider = byProvider({ claude: "unavailable" });
    const call = callModel({ ...base, stream: true, fallback: next(company()) });
    const events: unknown[] = [];
    let step = await call.next();
    while (!step.done) {
      events.push(step.value);
      step = await call.next();
    }
    const result = step.value;
    expect(result).toMatchObject({ status: "ok", text: "Réponse de secours.", attempts: 2, fallbackFrom: { model: { id: "claude" }, code: "unavailable" } });
    expect(result.model!.provider).not.toBe("anthropic");
    expect(events[0]).toMatchObject({ type: "fallback", from: { id: "claude" }, code: "unavailable" });
    expect(state.usage.map((u) => [u.modelId, u.status, u.errorCode])).toEqual([
      ["claude", "error", "unavailable"],
      [result.model!.id, "ok", null],
    ]);
    // The failed attempt is free (nothing was written, the provider sent no counts).
    expect(state.usage[0].credits).toBe(0);
  });

  it("never fails over once something was written, nor for a refusal that is not an outage", async () => {
    state.provider = async function* () {
      yield { type: "text", delta: "Début" } as ChatEvent;
      yield { type: "error", error: { code: "unavailable", retryable: true } } as ChatEvent;
    };
    expect(await callModel({ ...base, fallback: next(company()) })).toMatchObject({ status: "error", attempts: 1, fallbackFrom: null, text: "Début" });
    state.provider = byProvider({ claude: "content_filtered" });
    expect(await callModel({ ...base, fallback: next(company()) })).toMatchObject({ status: "error", error: { code: "content_filtered" }, attempts: 1 });
    state.provider = byProvider({ claude: "context_too_long" });
    expect(await callModel({ ...base, fallback: next(company()) })).toMatchObject({ status: "error", attempts: 1 });
  });

  it("an explicit choice falls back only if the company allows it; never to a provider a memory is kept away from", async () => {
    expect(resolveFallback("claude", company(), route, [{ model: claude, code: "unavailable" }])).toBeNull();
    const allowed = resolveFallback("claude", company({ fallbackEnabled: true }), route, [{ model: claude, code: "unavailable" }]);
    expect(allowed?.model.provider).not.toBe("anthropic");
    // No Auto reason for an explicit choice: the note under the answer says who answered.
    expect(allowed?.routing).toBeNull();
    const avoiding = resolveFallback("auto", company(), route, [{ model: claude, code: "unavailable" }], ["openai"]);
    expect(avoiding?.model.id).toBe("gemini");
    expect(resolveFallback("auto", company(), route, [{ model: claude, code: "unavailable" }], ["openai", "google"])).toBeNull();
  });

  it("a missing model (not the whole provider) may be replaced by another model of the same provider", () => {
    const only = company({ allowed: [claude, fast], configured: new Set(["anthropic"]) });
    expect(resolveFallback("auto", only, route, [{ model: claude, code: "unavailable" }])).toBeNull();
    expect(resolveFallback("auto", only, route, [{ model: claude, code: "model_not_found" }])?.model.id).toBe("haiku");
  });

  it("a light model that failed escalates: the stand-in is one tier up, and says so", () => {
    const light = model("gpt-mini", "openai", "fast");
    const models = company({ allowed: [light, claude, fast, gemini] });
    const quick = { text: "Quelle heure est-il à Lisbonne ?", imageCount: 0, attachmentChars: 0, historyTokens: 0 };
    const stand = resolveFallback("auto", models, quick, [{ model: light, code: "unavailable" }]);
    expect(stand?.model.tier).toBe("balanced");
    expect(stand?.routing).toMatchObject({ basis: "retry", tier: "medium" });
  });

  it("at most three models are tried, within the caller's one deadline", async () => {
    state.provider = byProvider({ claude: "unavailable", gpt: "unavailable", gemini: "unavailable" });
    const result = await callModel({ ...base, fallback: next(company({ allowed: [claude, gpt, gemini] })) });
    expect(result).toMatchObject({ status: "error", attempts: 3, error: { code: "unavailable" } });
    expect(state.usage).toHaveLength(3);
  });

  it("a circuit opened by repeated outages skips the model at once when another may answer", async () => {
    state.provider = byProvider({ claude: "unavailable" });
    for (let i = 0; i < 3; i++) await callModel(base);
    state.usage = [];
    const result = await callModel({ ...base, fallback: next(company()) });
    // Claude was not even called: one usage row, the stand-in's.
    expect(result).toMatchObject({ status: "ok", fallbackFrom: { model: { id: "claude" } } });
    expect(state.usage.map((u) => u.modelId)).toEqual([result.model!.id]);
  });

  it("a gated call fails over by the same rules, unless its caller says `fallback: null`", async () => {
    state.provider = byProvider({ claude: "unavailable" });
    const { model: _m, ...rest } = base;
    void _m;
    // The company lets an explicit choice be replaced: Claude is down, GPT answers.
    const gate = { models: company({ allowed: [claude, gpt], fallbackEnabled: true }), choice: "claude", route, quota: Promise.resolve({ state: "ok" as const, scope: null, ratio: 0 }), first: "quota" as const };
    expect(await callModel({ ...rest, gate })).toMatchObject({ status: "ok", model: { id: "gpt" }, fallbackFrom: { model: { id: "claude" } }, routing: null });
    resetModelHealth();
    expect(await callModel({ ...rest, gate, fallback: null })).toMatchObject({ status: "error", attempts: 1, model: { id: "claude" } });
  });
});

// ─── Mission 10: credit budget ────────────────────────────────────────────────

describe("callModel: a credit budget (Mission 10)", () => {
  it("refuses before sending when the input and a minimal answer cannot be paid for", async () => {
    state.provider = writes(["non"]);
    // Input ~10 tokens × 1,000 credits/Mtok + 256 output × 4,000 credits/Mtok ≈ 1.03 credits.
    const result = await callModel({ ...base, budget: new CreditBudget(0.5) });
    expect(result).toMatchObject({ status: "refused", refusal: { error: "budget_exceeded" } });
    expect(state.calls).toBe(0);
    expect(state.usage).toHaveLength(0);
  });

  it("caps the answer to what is left, charges the real usage, and says when it ran out", async () => {
    let asked = 0;
    state.provider = async function* (request: ChatRequest) {
      asked = request.maxOutputTokens;
      yield { type: "text", delta: "Réponse coupée" } as ChatEvent;
      yield { type: "usage", usage: { inputTokens: 100, outputTokens: asked, cachedInputTokens: 0 } } as ChatEvent;
      yield { type: "done", finishReason: "length" } as ChatEvent;
    };
    const budget = new CreditBudget(2);
    const result = await callModel({ ...base, maxOutputTokens: 8000, budget });
    // Planned on the input's estimate (13 tokens): (2 − 13 × 0.001) / 0.004 = 496 output tokens.
    expect(asked).toBe(496);
    expect(result).toMatchObject({ status: "ok", budgetCapped: true, finishReason: "length" });
    // Charged with the provider's real counts (100 input tokens, more than estimated): just past the limit.
    expect(budget.used).toBeCloseTo(result.credits, 6);
    expect(budget.exceeded).toBe(true);
    expect(budget.left).toBe(0);
  });

  it("leaves the answer alone when the budget is larger than it needs", async () => {
    state.provider = writes(["ok"]);
    const result = await callModel({ ...base, budget: new CreditBudget(1000) });
    expect(result).toMatchObject({ status: "ok", budgetCapped: false });
  });
});

// ─── Mission 18: tools our server runs (connected apps) ──────────────────────

describe("callModel: our tools (Mission 18)", () => {
  const gpt = model("gpt", "openai");
  const company: CompanyModels = {
    catalog: [claude, gpt],
    allowed: [claude, gpt],
    autoEnabled: true,
    defaultModelId: null,
    configured: new Set(["anthropic", "openai"]),
    fallbackEnabled: true,
    health: new Map(),
  };
  const route = { text: "Résume mes e-mails", imageCount: 0, attachmentChars: 0, historyTokens: 0 };
  const fallback = { next: (failed: Parameters<typeof resolveFallback>[3]) => resolveFallback("auto", company, route, failed, []) };
  const tools = { definitions: [{ name: "use_app", description: "d", parameters: { type: "object" } }], maxSteps: 3, run: async () => "<data>…</data>" };

  it("hands the tools to the provider and passes its calls on, counted in the result and the log line", async () => {
    state.provider = async function* (request) {
      expect(request.tools?.definitions.map((d) => d.name)).toEqual(["use_app"]);
      yield { type: "tool_call", id: "c1", name: "use_app", input: { capability: "gmail.search" } };
      yield { type: "tool_result", id: "c1", name: "use_app" };
      yield* writes(["Voici ", "vos ", "e-mails."])(request, new AbortController().signal);
    };
    const call = callModel({ ...base, stream: true, tools });
    const events: unknown[] = [];
    let step = await call.next();
    while (!step.done) {
      events.push(step.value);
      step = await call.next();
    }
    expect(events.slice(0, 2)).toEqual([
      { type: "tool_call", id: "c1", name: "use_app", input: { capability: "gmail.search" } },
      { type: "tool_result", id: "c1", name: "use_app" },
    ]);
    expect(step.value).toMatchObject({ status: "ok", toolCalls: 1, text: "Voici vos e-mails." });
    expect(state.logs.at(-1)!.fields).toMatchObject({ tool_calls: 1 });
    expect(JSON.stringify(state.logs)).not.toContain("gmail.search");
  });

  it("never fails over once a tool ran (another model would read or propose again)", async () => {
    state.provider = async function* () {
      yield { type: "tool_call", id: "c1", name: "use_app", input: {} } as ChatEvent;
      yield { type: "tool_result", id: "c1", name: "use_app" } as ChatEvent;
      yield { type: "error", error: { code: "unavailable", retryable: true } } as ChatEvent;
    };
    expect(await callModel({ ...base, tools, fallback })).toMatchObject({ status: "error", attempts: 1, toolCalls: 1, fallbackFrom: null });
    expect(state.calls).toBe(1);
  });
});

// ─── Mission 23: a loop of tool calls bounded by its run's budget (scenario L) ─

describe("callModel: a tool loop stops before the step that would go past its budget (Mission 23)", () => {
  /** A model that calls a tool at every step (1,000 input tokens, 20 output each), like an agent stuck in a loop. */
  function loops(steps: number) {
    return async function* (request: ChatRequest): AsyncIterable<ChatEvent> {
      const total = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
      for (let i = 1; i <= steps; i++) {
        yield { type: "tool_call", id: `c${i}`, name: "use_app", input: {} };
        await request.tools!.run({ id: `c${i}`, name: "use_app", input: {} }, new AbortController().signal);
        yield { type: "tool_result", id: `c${i}`, name: "use_app" };
        const last = { inputTokens: 1000, outputTokens: 20, cachedInputTokens: 0 };
        total.inputTokens += last.inputTokens;
        total.outputTokens += last.outputTokens;
        if (request.tools!.stopAfter?.({ total: { ...total }, last, steps: i })) {
          yield { type: "usage", usage: total };
          yield { type: "done", finishReason: "tool-calls" };
          return;
        }
      }
      yield* writes(["Fini."])(request, new AbortController().signal);
    };
  }
  let ran = 0;
  const tools = { definitions: [{ name: "use_app", description: "d", parameters: { type: "object" } }], maxSteps: 20, run: async () => (ran++, "<data>…</data>") };

  it("stops cleanly between two steps, charged for what ran, within the budget, and says why", async () => {
    ran = 0;
    state.provider = loops(10);
    const budget = new CreditBudget(4);
    // Each step: 1,000 × 0.001 + 20 × 0.004 = 1.08 credits; the next needs at least 1 + 256 × 0.004 = 2.024.
    const result = await callModel({ ...base, tools, budget });
    expect(result).toMatchObject({ status: "ok", budgetStopped: true, finishReason: "tool-calls", toolCalls: 2 });
    expect(ran).toBe(2);
    expect(result.credits).toBeCloseTo(2.16, 6);
    expect(budget.exceeded).toBe(false);
    expect(state.usage).toHaveLength(1);
  });

  it("leaves a loop alone when its budget is large enough, and adds nothing without a budget", async () => {
    ran = 0;
    state.provider = loops(3);
    expect(await callModel({ ...base, tools, budget: new CreditBudget(1000) })).toMatchObject({ status: "ok", budgetStopped: false, toolCalls: 3, text: "Fini." });
    let offered: unknown = "unset";
    state.provider = async function* (request: ChatRequest) {
      offered = request.tools?.stopAfter;
      yield* writes(["ok"])(request, new AbortController().signal);
    };
    await callModel({ ...base, tools });
    // No budget: the tools are passed on exactly as given (an ordinary chat turn is unchanged).
    expect(offered).toBeUndefined();
  });

  it("keeps the caller's own stop condition", async () => {
    ran = 0;
    state.provider = loops(5);
    const result = await callModel({ ...base, tools: { ...tools, stopAfter: (u) => u.steps >= 1 }, budget: new CreditBudget(1000) });
    expect(result).toMatchObject({ budgetStopped: false, toolCalls: 1 });
  });
});

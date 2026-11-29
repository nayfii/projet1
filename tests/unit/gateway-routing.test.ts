import { describe, expect, it } from "vitest";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import type { CatalogModel } from "@/modules/providers/catalog";
import { CircuitBreaker, healthView, isOutage, type ModelHealthView } from "@/modules/providers/health";
import { isComplex, routeRequest, routingPreference, tierOf, type RouterInput, type RoutingDecision } from "@/modules/providers/router";
import { createAiSdkProvider } from "@/modules/providers/server/ai-sdk-adapter";
import { classifyModel } from "@/modules/platform/health";
import { CreditBudget } from "@/modules/usage/budget";
import { summaryRequest, summaryWork, usableSummary, SUMMARY_MIN_GAP_MESSAGES } from "@/modules/conversations/summary";
import type { ChatEvent } from "@/modules/providers/types";

/**
 * Missions 09–10: model health (circuits and observed counts), tiered routing with escalation and a truthful
 * reason, credit budgets, the conversation summary's rules, and the cache marks reaching the provider SDK.
 */

function model(id: string, provider: CatalogModel["provider"], tier: CatalogModel["tier"], strengths: string[], extra: Partial<CatalogModel> = {}): CatalogModel {
  const rates = { fast: [100, 500], balanced: [2000, 10000], advanced: [10000, 50000] }[tier];
  return {
    id,
    provider,
    apiModelId: id,
    label: id,
    tier,
    contextWindow: 200_000,
    maxOutputTokens: 16_000,
    supportsImages: true,
    strengths,
    sortOrder: 0,
    pricing: { inputUsdPerMtok: 1, outputUsdPerMtok: 1, cachedInputUsdPerMtok: 0, inputCreditsPerMtok: rates[0], outputCreditsPerMtok: rates[1], cachedInputCreditsPerMtok: 0 },
    ...extra,
  };
}
const CATALOGUE = [
  model("gpt-6-luna", "openai", "fast", ["speed"], { sortOrder: 10 }),
  model("gpt-6.1-sol", "openai", "balanced", ["reasoning", "code"], { sortOrder: 11 }),
  model("gpt-6-astra", "openai", "advanced", ["reasoning", "code", "long_context"], { sortOrder: 12 }),
  model("claude-haiku-5-5", "anthropic", "fast", ["speed", "writing"], { sortOrder: 20 }),
  model("claude-sonnet-5-5", "anthropic", "balanced", ["writing", "code", "reasoning"], { sortOrder: 21 }),
  model("claude-opus-5-5", "anthropic", "advanced", ["reasoning", "writing", "code"], { sortOrder: 22 }),
  model("gemini-flash", "google", "balanced", ["long_context", "vision", "speed"], { sortOrder: 31, contextWindow: 1_000_000 }),
];
const input = (text: string, extra: Partial<RouterInput> = {}): RouterInput => ({ text, imageCount: 0, attachmentChars: 0, historyTokens: 0, ...extra });
const tierPicked = (d: RoutingDecision | null) => (d ? tierOf(CATALOGUE.find((m) => m.id === d.modelId)!) : null);

describe("routing tiers: light → medium → advanced, with escalation (Mission 10)", () => {
  it("a simple question goes to a light model", () => {
    const d = routeRequest(input("Quelle est la capitale du Portugal ?"), CATALOGUE);
    expect(d).toMatchObject({ task: "quick", basis: "speed", tier: "light" });
    expect(tierPicked(d)).toBe("light");
  });

  it("writing, analysis and code go to a medium model", () => {
    for (const text of ["Rédige un e-mail de relance pour le devis Dupont", "Analyse les risques de ce projet", "Corrige ce script Python"]) {
      const d = routeRequest(input(text), CATALOGUE);
      expect(d?.tier, text).toBe("medium");
      expect(tierPicked(d), text).toBe("medium");
    }
  });

  it("a complex or multi-part request goes to the most capable tier, and says why", () => {
    for (const text of [
      "Analyse étape par étape la rentabilité de nos trois offres",
      "Écris un business plan complet pour l'ouverture d'une agence à Lyon",
      "Peux-tu répondre ? Quel budget ? Quel délai ? Quels risques ?",
      "Fais ceci :\n1. un état des lieux\n2. les options\n3. les coûts\n4. une recommandation",
    ]) {
      expect(isComplex({ text }), text).toBe(true);
      const d = routeRequest(input(text), CATALOGUE);
      expect(d, text).toMatchObject({ tier: "advanced", basis: "complex" });
      expect(tierPicked(d), text).toBe("advanced");
    }
    // A long analysis keeps its former reason (quality), at the advanced tier as before.
    expect(routeRequest(input(`Analyse ce texte : ${"données ".repeat(220)}`), CATALOGUE)).toMatchObject({ tier: "advanced", basis: "quality" });
  });

  it("a simple question deep in a long conversation is read by a medium model", () => {
    const d = routeRequest(input("Et pour mardi ?", { historyTokens: 15_000 }), CATALOGUE);
    expect(d).toMatchObject({ task: "quick", tier: "medium", basis: "long_history" });
    expect(tierPicked(d)).toBe("medium");
  });

  it("a retry (Regenerate of an Auto answer, a light model that failed) goes one tier up", () => {
    const d = routeRequest(input("Quelle est la capitale du Portugal ?", { escalate: "medium" }), CATALOGUE);
    expect(d).toMatchObject({ tier: "medium", basis: "retry" });
    expect(tierPicked(d)).toBe("medium");
    // Never below what the task already needed.
    expect(routeRequest(input("Analyse étape par étape le budget", { escalate: "medium" }), CATALOGUE)).toMatchObject({ tier: "advanced", basis: "complex" });
  });

  it("the one-line reason is true of the model picked whenever the catalogue allows it", () => {
    const texts = ["Bonjour", "Rédige un post LinkedIn", "Analyse étape par étape la marge", "Quel jour sommes-nous ?", "Corrige ce code", "Résume ce document"];
    for (const text of texts) {
      for (const extra of [{}, { historyTokens: 20_000 }, { escalate: "medium" as const }, { escalate: "advanced" as const }]) {
        const d = routeRequest(input(text, extra), CATALOGUE)!;
        const picked = tierPicked(d);
        // Each tier exists in this catalogue: the tier the reason implies is the tier of the model picked.
        expect(picked, `${text} ${JSON.stringify(extra)}`).toBe(d.tier);
        if (d.basis === "speed") expect(picked).toBe("light");
        if (d.basis === "complex") expect(picked).toBe("advanced");
        if (d.basis === "retry" || d.basis === "long_history") expect(["medium", "advanced"]).toContain(picked);
      }
    }
  });

  it("stays rule-based and deterministic: the same input, the same decision", () => {
    const a = routeRequest(input("Analyse ce budget et propose un plan d'action"), CATALOGUE);
    expect(routeRequest(input("Analyse ce budget et propose un plan d'action"), CATALOGUE)).toEqual(a);
    expect(routingPreference(input("Bonjour"))).toMatchObject({ task: "quick", tier: "light" });
  });
});

describe("Auto and model health (Mission 09)", () => {
  const health = (views: Record<string, Partial<ModelHealthView>>) =>
    new Map(Object.entries(views).map(([id, v]) => [id, { down: false, outageRate: null, firstTokenMs: null, ...v } as ModelHealthView]));

  it("skips a model reported down when another can answer, and uses it when it is the only one", () => {
    const writing = input("Rédige un e-mail de relance");
    expect(routeRequest(writing, CATALOGUE)?.modelId).toBe("claude-sonnet-5-5");
    expect(routeRequest(writing, CATALOGUE, health({ "claude-sonnet-5-5": { down: true } }))?.modelId).not.toBe("claude-sonnet-5-5");
    const alone = CATALOGUE.filter((m) => m.id === "claude-sonnet-5-5");
    expect(routeRequest(writing, alone, health({ "claude-sonnet-5-5": { down: true } }))?.modelId).toBe("claude-sonnet-5-5");
  });

  it("when speed decides, the model observed to answer faster is preferred", () => {
    const quick = input("Quelle heure est-il à Lisbonne ?");
    const lights = CATALOGUE.filter((m) => m.tier === "fast");
    const slowHaiku = routeRequest(quick, lights, health({ "claude-haiku-5-5": { firstTokenMs: 2_500 }, "gpt-6-luna": { firstTokenMs: 300 } }));
    const slowLuna = routeRequest(quick, lights, health({ "claude-haiku-5-5": { firstTokenMs: 300 }, "gpt-6-luna": { firstTokenMs: 2_500 } }));
    expect(slowHaiku?.modelId).toBe("gpt-6-luna");
    expect(slowLuna?.modelId).toBe("claude-haiku-5-5");
    // Same reason either way: speed is what decided.
    expect(slowHaiku?.basis).toBe("speed");
  });

  it("a model failing often lately loses ground even when not down", () => {
    const writing = input("Rédige un e-mail de relance");
    expect(routeRequest(writing, CATALOGUE, health({ "claude-sonnet-5-5": { outageRate: 0.6 } }))?.modelId).not.toBe("claude-sonnet-5-5");
  });

  it("outages are the errors another model could avoid", () => {
    for (const code of ["unavailable", "timeout", "rate_limited", "provider_quota", "auth_failed", "model_not_found", "missing_key"]) expect(isOutage(code)).toBe(true);
    for (const code of ["content_filtered", "context_too_long", "invalid_request", "unknown", "budget_exceeded", null]) expect(isOutage(code)).toBe(false);
  });

  it("a circuit opens after three outages within two minutes, lets one trial through after a minute, closes on success", () => {
    const circuit = new CircuitBreaker({ failures: 3, windowMs: 120_000, openMs: 60_000 });
    const t0 = 1_000_000;
    circuit.record("m", false, t0);
    circuit.record("m", false, t0 + 10_000);
    expect(circuit.isOpen("m", t0 + 20_000)).toBe(false);
    circuit.record("m", false, t0 + 20_000);
    expect(circuit.isOpen("m", t0 + 30_000)).toBe(true);
    // Half-open: the first caller after the pause tries, the others still skip it.
    expect(circuit.isOpen("m", t0 + 90_000)).toBe(false);
    expect(circuit.isOpen("m", t0 + 90_001)).toBe(true);
    circuit.record("m", true, t0 + 91_000);
    expect(circuit.isOpen("m", t0 + 92_000)).toBe(false);
    // Old failures no longer count.
    circuit.record("n", false, t0);
    circuit.record("n", false, t0 + 1);
    circuit.record("n", false, t0 + 200_000);
    expect(circuit.isOpen("n", t0 + 200_001)).toBe(false);
  });

  it("the database's counts say down only after fresh outages with no success since", () => {
    const now = Date.parse("2026-11-29T12:00:00Z");
    const row = { model_id: "m", provider: "openai", requests: 10, ok: 6, outages: 4, first_token_p50_ms: 420, last_ok_at: "2026-11-29T11:50:00Z", last_outage_at: "2026-11-29T11:58:00Z" };
    expect(healthView([row], () => false, now).get("m")).toEqual({ down: true, outageRate: 0.4, firstTokenMs: 420 });
    expect(healthView([{ ...row, last_ok_at: "2026-11-29T11:59:00Z" }], () => false, now).get("m")!.down).toBe(false);
    expect(healthView([{ ...row, last_outage_at: "2026-11-29T11:40:00Z", last_ok_at: null }], () => false, now).get("m")!.down).toBe(false);
    expect(healthView([{ ...row, requests: 2, outages: 0, last_outage_at: null }], () => true, now).get("m")).toEqual({ down: true, outageRate: null, firstTokenMs: 420 });
  });

  it("our console's status per model follows the same rule", () => {
    const now = Date.parse("2026-11-29T12:00:00Z");
    const m = { model_id: "m", provider: "openai" as const, requests: 100, errors: 4, outages: 3, first_token_p50_ms: null, first_token_p95_ms: null, latency_p50_ms: null, cached_input_tokens: 0, input_tokens: 0, last_ok_at: "2026-11-29T11:00:00Z", last_outage_at: "2026-11-29T11:58:00Z" };
    expect(classifyModel(m, now)).toBe("down");
    expect(classifyModel({ ...m, last_ok_at: "2026-11-29T11:59:00Z" }, now)).toBe("operational");
    expect(classifyModel({ ...m, outages: 10, last_ok_at: "2026-11-29T11:59:00Z" }, now)).toBe("degraded");
  });
});

describe("credit budget (Mission 10)", () => {
  const pricing = { inputUsdPerMtok: 0, outputUsdPerMtok: 0, cachedInputUsdPerMtok: 0, inputCreditsPerMtok: 1000, outputCreditsPerMtok: 4000, cachedInputCreditsPerMtok: 100 };
  it("plans a call: refuses what cannot fit, caps the answer to what is left, charges what was used", () => {
    const budget = new CreditBudget(2);
    expect(budget.plan(pricing, 100, 8000)).toEqual({ ok: true, maxOutputTokens: 475, capped: true });
    expect(budget.plan(pricing, 100, 100)).toEqual({ ok: true, maxOutputTokens: 100, capped: false });
    budget.charge(0.5);
    expect(budget.left).toBe(1.5);
    // (1.5 − 300 × 0.001) / 0.004 = 300 output tokens left.
    expect(budget.plan(pricing, 300, 8000)).toEqual({ ok: true, maxOutputTokens: 300, capped: true });
    // 600 input tokens and a minimal answer (256 tokens) cost 1.624: more than is left.
    expect(budget.plan(pricing, 600, 8000)).toEqual({ ok: false, needed: 1.624, left: 1.5 });
    budget.charge(1.6);
    expect(budget.exceeded).toBe(true);
    expect(budget.left).toBe(0);
  });
  it("a model without credit prices costs nothing; a limit must be positive", () => {
    const free = { ...pricing, inputCreditsPerMtok: 0, outputCreditsPerMtok: 0 };
    expect(new CreditBudget(0.01).plan(free, 1_000_000, 8000)).toEqual({ ok: true, maxOutputTokens: 8000, capped: false });
    expect(() => new CreditBudget(0)).toThrow();
  });
});

describe("conversation summary rules (Mission 10)", () => {
  const summary = { fromSeq: 1, throughSeq: 40, messageCount: 40, content: "- Budget validé." };
  it("is used only for the same shared history, and only before the newest message", () => {
    expect(usableSummary(summary, 1, 100)).toBe(summary);
    // A group whose shared history starts later: a summary made before cannot be shown to the newcomer.
    expect(usableSummary(summary, 30, 100)).toBeNull();
    expect(usableSummary(summary, 1, 40)).toBeNull();
    expect(usableSummary({ ...summary, content: " " }, 1, 100)).toBeNull();
    expect(usableSummary(null, 1, 100)).toBeNull();
  });
  it("is refreshed when missing, or once enough messages left out are not in it yet", () => {
    expect(summaryWork(null, 1, 20)).toEqual({ fromSeq: 1, afterSeq: 0, throughSeq: 19 });
    expect(summaryWork(summary, 1, 41 + SUMMARY_MIN_GAP_MESSAGES - 1)).toBeNull();
    expect(summaryWork(summary, 1, 41 + SUMMARY_MIN_GAP_MESSAGES)).toEqual({ fromSeq: 1, afterSeq: 40, throughSeq: 40 + SUMMARY_MIN_GAP_MESSAGES });
    expect(summaryWork(summary, 1, 30)).toBeNull();
    // Made for another shared history: started again from where this one starts.
    expect(summaryWork(summary, 25, 60)).toEqual({ fromSeq: 25, afterSeq: 24, throughSeq: 59 });
  });
  it("sends the earlier summary and the messages as data", () => {
    const request = summaryRequest("- Budget validé.", [
      { author: "person", text: "Et le délai ?" },
      { author: "assistant", text: "Trois semaines." },
    ]);
    expect(request).toContain('Earlier summary:\n<data source="conversation" part="summary">\n- Budget validé.\n</data>');
    expect(request).toContain('Messages:\n<data source="conversation">\nPerson: Et le délai ?\nAssistant: Trois semaines.\n</data>');
  });
});

describe("cache marks reach the provider SDK (R7)", () => {
  const usage = { inputTokens: { total: 3000, noCache: 200, cacheRead: 2500, cacheWrite: 300 }, outputTokens: { total: 8, text: 8, reasoning: 0 } };
  const mockModel = () =>
    new MockLanguageModelV4({
      doStream: async () => ({
        stream: convertArrayToReadableStream([
          { type: "text-start", id: "t" },
          { type: "text-delta" as const, id: "t", delta: "ok" },
          { type: "text-end", id: "t" },
          { type: "finish", usage, finishReason: { unified: "stop", raw: "end_turn" } },
        ]),
      }),
    });
  const request = {
    apiModelId: "m",
    system: "SYSTEM",
    cacheSystem: true,
    maxOutputTokens: 100,
    messages: [
      { role: "user" as const, content: [{ type: "text" as const, text: "Bonjour" }] },
      { role: "assistant" as const, content: [{ type: "text" as const, text: "Bonjour !" }], cacheMark: true },
      { role: "user" as const, content: [{ type: "text" as const, text: "Et maintenant ?" }] },
    ],
  };
  const mark = { anthropic: { cacheControl: { type: "ephemeral" } } };

  it("Anthropic: a mark on the system prompt and on the history's last message; cached and written tokens reported", async () => {
    const llm = mockModel();
    const provider = createAiSdkProvider({ id: "anthropic", apiKey: () => "k", model: () => llm, cacheMark: mark });
    const events: ChatEvent[] = [];
    for await (const e of provider.stream(request, new AbortController().signal)) events.push(e);
    const prompt = llm.doStreamCalls[0].prompt;
    expect(prompt[0]).toMatchObject({ role: "system", content: "SYSTEM", providerOptions: mark });
    expect(prompt[2]).toMatchObject({ role: "assistant", providerOptions: mark });
    expect(prompt[1].providerOptions).toBeUndefined();
    expect(prompt[3].providerOptions).toBeUndefined();
    expect(events).toContainEqual({ type: "usage", usage: { inputTokens: 3000, outputTokens: 8, cachedInputTokens: 2500, cacheWriteInputTokens: 300 } });
  });

  it("OpenAI and Gemini cache by themselves: no marks are sent", async () => {
    const llm = mockModel();
    const provider = createAiSdkProvider({ id: "openai", apiKey: () => "k", model: () => llm });
    for await (const e of provider.stream(request, new AbortController().signal)) void e;
    const prompt = llm.doStreamCalls[0].prompt;
    expect(prompt.every((m) => !m.providerOptions)).toBe(true);
  });
});

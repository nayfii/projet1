import { cleanTitle, shouldRetitle, titleRequest } from "@/modules/conversations/titles";
import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import type { CatalogModel } from "@/modules/providers/catalog";
import { modelDisplay } from "@/modules/providers/catalog";
import { classifyTask, routeRequest } from "@/modules/providers/router";
import { resolveModel, resolveModelAvoiding, type CompanyModels } from "@/modules/providers/server/models";
import { normalizeProviderError } from "@/modules/providers/errors";
import { buildChatContext, contextBudget, CHAT_CONTEXT_CAP } from "@/modules/conversations/context";
import { partsOf, textForModel } from "@/modules/conversations/parts";
import { postedResult, readResult, serializeResult } from "@/modules/conversations/blocks/result";
import { artifactsIn } from "@/modules/artifacts/parse";
import { buildSystemPrompt, buildTurnContext, CLARIFICATION_RULES } from "@/modules/conversations/system-prompt";
import { splitNdjson } from "@/modules/conversations/ndjson";
import { computeCharge } from "@/modules/usage/credits";
import { evaluateQuota } from "@/modules/usage/quota";
import { contentMatchesExtension, decodeText, extractText } from "@/modules/documents/server/extract";
import { createFakeProvider } from "@/modules/providers/server/adapters/fake";
import type { ChatEvent, ChatRequest } from "@/modules/providers/types";
import { minimalPdf } from "../helpers/pdf";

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

// Mirrors the default catalogue (supabase/migrations/20261019000001_chat_usage.sql).
const CATALOGUE = [
  model("gpt-6-luna", "openai", "fast", ["speed"], { sortOrder: 10, contextWindow: 400_000 }),
  model("gpt-6.1-sol", "openai", "balanced", ["reasoning", "code"], { sortOrder: 11, contextWindow: 400_000 }),
  model("gpt-6-astra", "openai", "advanced", ["reasoning", "code", "long_context"], { sortOrder: 12, contextWindow: 400_000 }),
  model("claude-haiku-5-5", "anthropic", "fast", ["speed", "writing"], { sortOrder: 20 }),
  model("claude-sonnet-5-5", "anthropic", "balanced", ["writing", "code", "reasoning"], { sortOrder: 21 }),
  model("claude-opus-5-5", "anthropic", "advanced", ["reasoning", "writing", "code"], { sortOrder: 22 }),
  model("gemini-flash-lite", "google", "fast", ["speed", "long_context"], { sortOrder: 30, contextWindow: 1_000_000 }),
  model("gemini-flash", "google", "balanced", ["long_context", "vision", "speed"], { sortOrder: 31, contextWindow: 1_000_000 }),
  model("gemini-pro", "google", "advanced", ["reasoning", "long_context", "code"], { sortOrder: 32, contextWindow: 1_000_000 }),
];

const input = (text: string, extra: Partial<Parameters<typeof classifyTask>[0]> = {}) => ({
  text,
  imageCount: 0,
  attachmentChars: 0,
  historyTokens: 0,
  ...extra,
});

describe("Smart Router (Auto mode)", () => {
  it.each([
    ["Quelle est la capitale du Portugal ?", "quick"],
    ["What time zone is Lisbon in?", "quick"],
    ["Rédige un e-mail de relance pour le devis envoyé à Dupont la semaine dernière", "writing"],
    ["Write a short LinkedIn post announcing our new office", "writing"],
    ["Analyse les risques de ce projet et compare les deux options", "analysis"],
    ["Why did our margin drop last quarter? Give me the main hypotheses", "analysis"],
    ["Rédige un e-mail sur la marge du projet", "writing"],
    ["Écris une formule Excel =SOMME( pour totaliser la colonne B", "code"],
    ["Peux-tu corriger ce script Python qui plante ?", "code"],
  ])("classifies %j as %s", (text, task) => {
    expect(classifyTask(input(text))).toBe(task);
  });

  it("does not mistake a postcode for code", () => {
    expect(classifyTask(input("Quel est le code postal de Lyon 3e ?"))).toBe("quick");
  });

  it("treats images and long content separately", () => {
    expect(classifyTask(input("Que vois-tu ?", { imageCount: 1 }))).toBe("vision");
    expect(classifyTask(input("Résume", { attachmentChars: 200_000 }))).toBe("long_context");
  });

  it("sends writing to Claude, quick questions to a fast model, long documents to Gemini", () => {
    expect(routeRequest(input("Rédige une proposition commerciale pour un nouveau client"), CATALOGUE)).toEqual({
      modelId: "claude-sonnet-5-5",
      task: "writing",
      basis: "quality",
      tier: "medium",
    });
    expect(routeRequest(input("Combien font 12 % de 340 ?"), CATALOGUE)?.basis).toBe("speed");
    expect(CATALOGUE.find((m) => m.id === routeRequest(input("Combien font 12 % de 340 ?"), CATALOGUE)?.modelId)?.tier).toBe("fast");
    expect(routeRequest(input("Résume ce rapport", { attachmentChars: 300_000 }), CATALOGUE)?.modelId).toMatch(/^gemini/);
  });

  it("only picks among the models it is given (allowed + configured)", () => {
    const onlyOpenAI = CATALOGUE.filter((m) => m.provider === "openai");
    expect(routeRequest(input("Rédige un e-mail"), onlyOpenAI)?.modelId).toBe("gpt-6.1-sol");
    expect(routeRequest(input("Bonjour"), [])).toBeNull();
  });

  it("never picks a model whose context window is too small", () => {
    const small = [model("tiny", "openai", "balanced", ["writing"], { contextWindow: 20_000, maxOutputTokens: 4_000 })];
    expect(routeRequest(input("Résume", { attachmentChars: 200_000 }), small)).toBeNull();
  });

  it("is deterministic", () => {
    const a = routeRequest(input("Analyse ce budget et propose un plan d'action"), CATALOGUE);
    const b = routeRequest(input("Analyse ce budget et propose un plan d'action"), CATALOGUE);
    expect(a).toEqual(b);
  });
});

describe("provider policy of memories (resolveModelAvoiding, Mission 06 R1)", () => {
  const company = (allowed = CATALOGUE, extra: Partial<CompanyModels> = {}): CompanyModels => ({
    catalog: CATALOGUE,
    allowed,
    autoEnabled: true,
    defaultModelId: null,
    fallbackEnabled: false,
    health: new Map(),
    configured: new Set(["openai", "anthropic", "google"]),
    ...extra,
  });
  const ask = input("Rédige une proposition commerciale pour un nouveau client");

  it("nothing blocked: exactly the usual resolution", () => {
    for (const choice of ["auto", "claude-sonnet-5-5", "gpt-6-luna", "unknown-model"]) expect(resolveModelAvoiding(choice, company(), ask, [])).toEqual(resolveModel(choice, company(), ask));
  });

  it("keeps an explicit choice whose provider may receive the content", () => {
    expect(resolveModelAvoiding("gpt-6-luna", company(), ask, ["anthropic"])).toMatchObject({ ok: true, model: { id: "gpt-6-luna" }, routing: null });
  });

  it("replaces a blocked choice, explicit or Auto, by the best allowed model of another provider", () => {
    for (const choice of ["claude-sonnet-5-5", "auto"]) {
      const resolution = resolveModelAvoiding(choice, company(), ask, ["anthropic"]);
      expect(resolution.ok && resolution.model.provider).not.toBe("anthropic");
      expect(resolution.ok && resolution.routing).toBeTruthy();
    }
    // Only among the company's allowed and configured models.
    const allowed = CATALOGUE.filter((m) => m.provider !== "openai");
    expect(resolveModelAvoiding("claude-sonnet-5-5", company(allowed), ask, ["anthropic"])).toMatchObject({ ok: true, model: { provider: "google" } });
    expect(resolveModelAvoiding("claude-sonnet-5-5", company(CATALOGUE, { configured: new Set(["anthropic", "openai"]) }), ask, ["anthropic"])).toMatchObject({ ok: true, model: { provider: "openai" } });
  });

  it("refuses when no allowed provider may receive it", () => {
    const anthropicOnly = CATALOGUE.filter((m) => m.provider === "anthropic");
    expect(resolveModelAvoiding("claude-sonnet-5-5", company(anthropicOnly), ask, ["anthropic"])).toEqual({ ok: false, error: "provider_restricted" });
    expect(resolveModelAvoiding("auto", company(), ask, ["anthropic", "openai", "google"])).toEqual({ ok: false, error: "provider_restricted" });
  });

  it("a choice refused for another reason fails as before", () => {
    expect(resolveModelAvoiding("unknown-model", company(), ask, ["anthropic"])).toEqual({ ok: false, error: "model_not_allowed" });
    expect(resolveModelAvoiding("auto", company(CATALOGUE, { autoEnabled: false }), ask, ["anthropic"])).toEqual({ ok: false, error: "auto_disabled" });
  });
});

describe("AI Clarification and system prompt", () => {
  const base = { company: { name: "Atelier Martin" }, user: { name: "Olivier" }, locale: "fr" as const, today: "2026-10-19" };

  it("contains the ask-one-short-question rule, and when not to ask", () => {
    const prompt = buildSystemPrompt(base);
    expect(prompt).toContain(CLARIFICATION_RULES);
    expect(prompt).toMatch(/ask ONE short question/);
    expect(prompt).toMatch(/Never ask more than one question/);
    expect(prompt).toMatch(/reasonable assumption/);
  });

  it("asks the model to say it does not know rather than invent internal facts", () => {
    expect(buildSystemPrompt(base)).toMatch(/say that you don't know/);
  });

  it("answers in the user's language, with the user's locale as fallback", () => {
    expect(buildSystemPrompt(base)).toMatch(/answer in French/);
    expect(buildSystemPrompt({ ...base, locale: "en" })).toMatch(/answer in English/);
  });

  it("includes the linked client only when there is one", () => {
    expect(buildSystemPrompt(base)).not.toMatch(/client:/);
    expect(buildSystemPrompt({ ...base, client: { name: "Client A", sector: "Retail" } })).toMatch(/about the client: Client A/);
  });

  it("Who Can Help: declared expertise and the company memory entries a colleague wrote", () => {
    const prompt = buildTurnContext({
      ...base,
      colleagues: [
        { name: "Nathalie Petit", expertise: ["finance"], wrote: [] },
        { name: "Paul Bernard", expertise: [], wrote: ["Procédure de relance", "Tarifs 2026"] },
      ],
    });
    expect(prompt).toContain("- Nathalie Petit: finance");
    expect(prompt).toContain('- Paul Bernard: — (wrote in company memory: "Procédure de relance", "Tarifs 2026")');
  });
});

describe("single context builder (model-independent knowledge)", () => {
  const system = "SYSTEM";
  const history = [
    { role: "user" as const, text: "Bonjour" },
    { role: "assistant" as const, text: "Bonjour ! Comment puis-je aider ?" },
    { role: "user" as const, text: "Résume ce document", attachments: [{ filename: "notes.txt", kind: "document" as const, text: "Budget 2027 : 12 000 €" }] },
  ];

  it("gives every model exactly the same context: switching model loses nothing", async () => {
    const budget = contextBudget(CATALOGUE);
    const context = buildChatContext({ system, history, budgetTokens: budget });
    // The same platform-built request goes to whichever provider is chosen; only the wire format differs.
    const received: ChatRequest[] = [];
    for (const provider of ["openai", "anthropic", "google"] as const) {
      const request: ChatRequest = { apiModelId: provider, system: context.system, messages: context.messages, maxOutputTokens: 1000 };
      const stream = createFakeProvider(provider).stream(request, new AbortController().signal)[Symbol.asyncIterator]();
      while (!(await stream.next()).done) {
        // drain
      }
      received.push(request);
    }
    expect(received[0].system).toBe(received[1].system);
    expect(received[1].messages).toEqual(received[2].messages);
    expect(context.messages).toHaveLength(3);
    expect(context.messages[2].content[0]).toMatchObject({ type: "text" });
    expect((context.messages[2].content[0] as { text: string }).text).toContain('<data source="attachment" name="notes.txt">');
  });

  it("uses the smallest usable window of the company's models, capped for cost", () => {
    expect(contextBudget(CATALOGUE)).toBe(CHAT_CONTEXT_CAP);
    expect(contextBudget([model("a", "openai", "fast", [], { contextWindow: 32_000, maxOutputTokens: 8_000 }), ...CATALOGUE])).toBe(24_000);
  });

  it("drops the oldest messages first when the conversation is too long, and says so", () => {
    const long = Array.from({ length: 40 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", text: `message ${i} ` + "x".repeat(700) }));
    long.push({ role: "user", text: "dernière question" });
    const context = buildChatContext({ system, history: long, budgetTokens: 3_000 });
    expect(context.omittedMessages).toBeGreaterThan(0);
    expect(context.messages[0].role).toBe("user");
    // Said with the newest message (Mission 10, R7: the system prompt stays the same from one turn to the next).
    expect(context.system).toBe(system);
    const last = context.messages.at(-1)!;
    expect((last.content[0] as { text: string }).text).toMatch(/oldest message\(s\).*left out/);
    expect((last.content.at(-1) as { text: string }).text).toBe("dernière question");
    expect(context.estimatedTokens).toBeLessThanOrEqual(3_000);
  });

  it("merges consecutive turns of the same role (after a failed answer)", () => {
    const context = buildChatContext({
      system,
      history: [
        { role: "user", text: "première" },
        { role: "user", text: "deuxième" },
      ],
      budgetTokens: 10_000,
    });
    expect(context.messages).toHaveLength(1);
    expect(context.messages[0].content.map((p) => (p.type === "text" ? p.text : "")).join("")).toContain("première\n\ndeuxième");
  });

  it("shortens a huge attachment instead of failing", () => {
    const context = buildChatContext({
      system,
      history: [{ role: "user", text: "Résume", attachments: [{ filename: "big.txt", kind: "document", text: "y".repeat(200_000) }] }],
      budgetTokens: 5_000,
    });
    const text = (context.messages[0].content[0] as { text: string }).text;
    expect(text.length).toBeLessThan(20_000);
    expect(text).toContain("Only the first part of this document is included");
  });

  it("re-sends recent images as images and describes older ones in words", () => {
    const image = { data: new Uint8Array([1, 2, 3]), mediaType: "image/png" };
    const context = buildChatContext({
      system,
      history: [
        { role: "user", text: "old", attachments: [{ filename: "old.png", kind: "image", image: null }] },
        { role: "assistant", text: "ok" },
        { role: "user", text: "new", attachments: [{ filename: "new.png", kind: "image", image }] },
      ],
      budgetTokens: 20_000,
    });
    expect(context.messages[0].content.some((p) => p.type === "image")).toBe(false);
    expect((context.messages[0].content[0] as { text: string }).text).toContain("not shown again");
    expect(context.messages[2].content.some((p) => p.type === "image")).toBe(true);
  });
});

describe("message parts: what a model made survives a model switch (CHAT_PARITY 14.2, CP-02)", () => {
  const invoice = ["````artifact-document", "id: facture-test", "title: Facture Martin", "", "# Facture", "", "| Total | 1200 |", "|---|---|", "````"].join("\n");
  const chart = ["```chart", JSON.stringify({ type: "line", labels: ["Jan"], series: [{ name: "CA", values: [3] }] }), "```"].join("\n");
  const quiz = { of: "quiz", key: "quiz-onboarding", title: "Quiz — Accueil", summary: "7 / 10", details: "1. Capitale de la France : Paris (juste)\n2. Couleur : rouge (faux, réponse : bleu)" };

  it("cuts a message at its artifacts, blocks and results; the parts give the text back", () => {
    const answer = `Voici la facture.\n\n${invoice}\n\nEt le graphique :\n\n${chart}\n\n\`\`\`python\nprint(1)\n\`\`\`\n\nFin.`;
    const parts = partsOf(answer);
    expect(parts.map((p) => p.type)).toEqual(["text", "artifact", "text", "block", "text"]);
    expect(parts.map((p) => ("raw" in p ? p.raw : "")).join("")).toBe(answer);
    expect(parts[1]).toMatchObject({ type: "artifact", index: 0, artifact: { kind: "document", key: "facture-test", title: "Facture Martin" } });
    expect(parts[3]).toMatchObject({ type: "block", block: { id: "chart" } });
    // Ordinary code stays inside the text.
    expect((parts[4] as { raw: string }).raw).toContain("print(1)");
    // The artifact's index is the one its download counts (`artifactsIn`).
    expect(artifactsIn(answer).map((a) => a.key)).toEqual(["facture-test"]);
  });

  it("reads a posted result back, checked; a block still being written, or a malformed one, stays text", () => {
    const posted = postedResult("Mes réponses au quiz", quiz);
    const parts = partsOf(posted);
    expect(parts.map((p) => p.type)).toEqual(["text", "result"]);
    expect(parts[1]).toEqual({ type: "result", raw: serializeResult(quiz), result: { ...quiz, state: null } });
    expect(partsOf(posted.slice(0, -4)).map((p) => p.type)).toEqual(["text"]);
    for (const inner of ["of: Quiz\nsummary: 1", "of: quiz", "summary: 7 / 10", `of: quiz\nsummary: ${"x".repeat(301)}`, "of: quiz\nkey: Pas Un Id\nsummary: 1"]) {
      expect(readResult(inner)).toBeNull();
      expect(partsOf(`\`\`\`result\n${inner}\n\`\`\``).map((p) => p.type)).toEqual(["text"]);
    }
  });

  it("keeps a result's details inside its block, whatever they hold", () => {
    const tricky = { of: "calculator", summary: "Total : 42", details: "Étape 1\n```\nnot a fence end\n```\n````\nstill inside" };
    expect(partsOf(serializeResult(tricky))).toEqual([{ type: "result", raw: serializeResult(tricky), result: { key: null, title: "", state: null, ...tricky } }]);
    // Fields on one line: a line break cannot add a header.
    expect(readResult(serializeResult({ of: "quiz", summary: "7\nkey: forged", title: "A\nB" }).split("\n").slice(1, -1).join("\n"))).toMatchObject({ summary: "7 key: forged", title: "A B", key: null });
  });

  it("lists the message's files and web pages after its text, when given", () => {
    const parts = partsOf("Bonjour", {
      attachments: [{ id: "a1", filename: "devis.pdf", kind: "document", truncated: false }],
      webSources: [{ url: "https://example.com/a", title: "A" }],
    });
    expect(parts.map((p) => p.type)).toEqual(["text", "attachment", "web"]);
  });

  it("the next model, whichever it is, reads a result as one compact text and an artifact in full", () => {
    const history = [
      { role: "user" as const, text: "Prépare la facture" },
      { role: "assistant" as const, text: `Voici.\n\n${invoice}` },
      { role: "user" as const, text: postedResult("Mes réponses", quiz) },
      { role: "user" as const, text: "Corrige ma deuxième réponse" },
    ];
    const context = buildChatContext({ system: "SYSTEM", history, budgetTokens: 20_000 });
    const sent = context.messages.map((m) => m.content.map((p) => (p.type === "text" ? p.text : "")).join(""));
    expect(sent[1]).toContain(invoice);
    expect(sent[2]).toContain('[Result posted by the person in the workspace — quiz "Quiz — Accueil" (id quiz-onboarding): 7 / 10]');
    expect(sent[2]).toContain("Couleur : rouge (faux, réponse : bleu)");
    expect(sent[2]).not.toContain("```result");
    // A model's own turn is not rewritten, even if it wrote such a block.
    const echoed = buildChatContext({ system: "SYSTEM", history: [{ role: "user", text: "?" }, { role: "assistant", text: serializeResult(quiz) }, { role: "user", text: "ok" }], budgetTokens: 20_000 });
    expect(echoed.messages[1].content.map((p) => (p.type === "text" ? p.text : "")).join("")).toContain("```result");
    // Long details are bounded for the model (the stored message keeps them all).
    expect(textForModel(postedResult("", { ...quiz, details: "d".repeat(8_000) })).length).toBeLessThan(4_200);
    expect(textForModel("Pas de résultat ici")).toBe("Pas de résultat ici");
  });
});

describe("credits and quotas", () => {
  const pricing = CATALOGUE.find((m) => m.id === "claude-sonnet-5-5")!.pricing;

  it("computes credits from the provider's token counts and the catalogue rates", () => {
    // 1,000 input + 500 output tokens at 2,000 / 10,000 credits per million.
    expect(computeCharge(pricing, { inputTokens: 1000, outputTokens: 500, cachedInputTokens: 0 }).credits).toBe(7);
  });

  it("charges cached input at the cached rate", () => {
    const withCache = computeCharge({ ...pricing, cachedInputCreditsPerMtok: 200 }, { inputTokens: 1000, outputTokens: 0, cachedInputTokens: 800 });
    expect(withCache.credits).toBeCloseTo(0.2 * 2 + 0.8 * 0.2, 4);
  });

  it("computes an estimated cost in dollars", () => {
    expect(computeCharge({ ...pricing, inputUsdPerMtok: 2, outputUsdPerMtok: 10 }, { inputTokens: 1_000_000, outputTokens: 100_000, cachedInputTokens: 0 }).estimatedCostUsd).toBe(3);
  });

  const status = (companyUsed: number, userUsed = 0, userLimit: number | null = null) => ({
    periodStart: "2026-10-01",
    companyLimit: 1000,
    companyUsed,
    userLimit,
    userUsed,
  });

  it("warns from 80 % and stops at 100 %", () => {
    expect(evaluateQuota(status(799)).state).toBe("ok");
    expect(evaluateQuota(status(800))).toMatchObject({ state: "warning", scope: "company" });
    expect(evaluateQuota(status(1000))).toMatchObject({ state: "blocked", scope: "company" });
  });

  it("applies the personal limit when it is the tighter one", () => {
    expect(evaluateQuota(status(100, 85, 100))).toMatchObject({ state: "warning", scope: "user" });
    expect(evaluateQuota(status(100, 100, 100))).toMatchObject({ state: "blocked", scope: "user" });
    expect(evaluateQuota(status(100, 0, 0))).toMatchObject({ state: "blocked", scope: "user" });
  });

  it("blocks a company without credits (no plan)", () => {
    expect(evaluateQuota({ ...status(0), companyLimit: 0 }).state).toBe("blocked");
  });
});

describe("provider errors are explained, never leaked", () => {
  it.each([
    [{ name: "AI_LoadAPIKeyError" }, "missing_key"],
    [{ statusCode: 401 }, "auth_failed"],
    [{ statusCode: 429, responseBody: '{"error":{"type":"rate_limit_error"}}' }, "rate_limited"],
    [{ statusCode: 429, responseBody: '{"error":{"type":"insufficient_quota"}}' }, "provider_quota"],
    // Anthropic: an account without credit answers 400.
    [{ statusCode: 400, responseBody: '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}' }, "provider_quota"],
    // Google: a project without billing.
    [{ statusCode: 403, responseBody: "This API method requires billing to be enabled." }, "provider_quota"],
    [{ statusCode: 402 }, "provider_quota"],
    [{ statusCode: 403 }, "auth_failed"],
    [{ statusCode: 503 }, "unavailable"],
    [{ statusCode: 529 }, "unavailable"],
    [{ statusCode: 404 }, "model_not_found"],
    [{ statusCode: 400, responseBody: "prompt is too long: 250000 tokens > 200000 maximum" }, "context_too_long"],
    [{ statusCode: 400, responseBody: "blocked by safety settings" }, "content_filtered"],
    [{ message: "fetch failed", cause: { code: "ECONNREFUSED" } }, "unavailable"],
    [new Error("weird"), "unknown"],
  ])("maps %j to %s", (error, code) => {
    expect(normalizeProviderError(error).code).toBe(code);
  });

  it("keeps only the code and status, never the request body", () => {
    const result = normalizeProviderError({ statusCode: 500, requestBodyValues: { messages: ["secret prompt"] }, responseBody: "secret" });
    expect(JSON.stringify(result)).not.toContain("secret");
  });
});

describe("clear model labels", () => {
  it("splits brand and model name", () => {
    expect(modelDisplay("anthropic", "Claude Sonnet 5.5")).toEqual({ brand: "Claude", name: "Sonnet 5.5" });
    expect(modelDisplay("openai", "GPT-6.1 Sol")).toEqual({ brand: "ChatGPT", name: "GPT-6.1 Sol" });
    expect(modelDisplay("google", "Gemini Flash")).toEqual({ brand: "Gemini", name: "Flash" });
  });
});

describe("streaming wire format", () => {
  it("splits NDJSON chunks into complete lines", () => {
    expect(splitNdjson('{"a":1}\n{"b":2}\n{"c"')).toEqual({ lines: ['{"a":1}', '{"b":2}'], rest: '{"c"' });
    expect(splitNdjson("")).toEqual({ lines: [], rest: "" });
  });

  it("test provider answers are visibly labelled and report usage", async () => {
    const events: ChatEvent[] = [];
    for await (const e of createFakeProvider("openai").stream(
      { apiModelId: "x", system: "s", messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], maxOutputTokens: 100 },
      new AbortController().signal,
    )) {
      events.push(e);
    }
    expect(events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("")).toMatch(/^\[TEST\]/);
    expect(events.some((e) => e.type === "usage")).toBe(true);
  });
});

describe("the simulated provider's markers for the end-to-end stories (Mission 29)", () => {
  const ask = async (provider: "openai" | "anthropic" | "google", messages: ChatRequest["messages"]) => {
    const events: ChatEvent[] = [];
    for await (const e of createFakeProvider(provider).stream({ apiModelId: "x", system: "s", messages, maxOutputTokens: 4000 }, new AbortController().signal)) events.push(e);
    return { events, text: events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join("") };
  };
  const user = (text: string) => ({ role: "user" as const, content: [{ type: "text" as const, text }] });

  it("[[fail-mid]] writes the start of the answer, then fails: no usage, no end", async () => {
    const { events, text } = await ask("openai", [user("Bonjour [[fail-mid:unavailable]]")]);
    expect(text).toMatch(/^\[TEST\] Simulated answer from/);
    expect(text).not.toContain("Messages received");
    expect(events.at(-1)).toEqual({ type: "error", error: { code: "unavailable", retryable: false } });
    expect(events.some((e) => e.type === "usage" || e.type === "done")).toBe(false);
    // Aimed at one provider: the others answer in full.
    const other = await ask("google", [user("Bonjour [[fail-mid:unavailable@openai]]")]);
    expect(other.events.at(-1)).toMatchObject({ type: "done" });
    expect(other.text).toContain("Messages received");
  });

  it("[[files]] lists the files received from the whole conversation", async () => {
    const attached = '<data source="attachment" name="brief.txt">\nLe budget est de 12 000 €.\n</data>';
    const { text } = await ask("anthropic", [user(`Voici le brief\n\n${attached}`), { role: "assistant", content: [{ type: "text", text: "Lu." }] }, user("Et ensuite ? [[files]]")]);
    expect(text).toContain("- Files received: brief.txt");
    expect((await ask("anthropic", [user("Rien de joint [[files]]")])).text).toContain("- Files received: none");
    expect((await ask("anthropic", [user("Sans le marqueur")])).text).not.toContain("Files received");
  });

  it("[[proposal]] writes the proposal as a document, titled with the form's client", async () => {
    const { text } = await ask("openai", [user("Client : [CLIENT_1]\n\nBesoins du client :\nRefonte du site [[proposal]]")]);
    expect(text).toContain("````artifact-document\nid: proposition-test\ntitle: [TEST] Proposition commerciale — [CLIENT_1]");
    expect(text).toContain("Refonte du site");
    expect(text).not.toContain("Refonte du site [[proposal]]\n");
  });
});

describe("attachments are read on our server", () => {
  it("decodes UTF-8 and older Windows-1252 text files", () => {
    expect(decodeText(new TextEncoder().encode("Réunion à 10 h"))).toBe("Réunion à 10 h");
    expect(decodeText(new Uint8Array([0x52, 0xe9, 0x75, 0x6e, 0x69, 0x6f, 0x6e]))).toBe("Réunion");
  });

  it("refuses a file whose content does not match its extension", () => {
    expect(contentMatchesExtension(new TextEncoder().encode("%PDF-1.7"), "pdf")).toBe(true);
    expect(contentMatchesExtension(new TextEncoder().encode("not a pdf"), "pdf")).toBe(false);
    expect(contentMatchesExtension(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), "png")).toBe(true);
    expect(contentMatchesExtension(new Uint8Array([0, 1, 2]), "txt")).toBe(false);
  });

  it("extracts spreadsheet cells as text", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Ventes");
    sheet.addRow(["Produit", "Montant"]);
    sheet.addRow(["Conseil", 1200]);
    const buffer = new Uint8Array(await workbook.xlsx.writeBuffer());
    const { text, truncated } = await extractText(buffer, "xlsx");
    expect(truncated).toBe(false);
    expect(text).toContain("## Ventes");
    expect(text).toContain("Conseil | 1200");
  });

  it("extracts the text of a PDF", async () => {
    const pdf = minimalPdf("Bonjour Atelier Martin");
    const { text } = await extractText(pdf, "pdf");
    expect(text).toContain("Bonjour Atelier Martin");
  });

  it("cuts very long documents and says so", async () => {
    const { text, truncated } = await extractText(new TextEncoder().encode("a".repeat(50_000)), "txt");
    expect(truncated).toBe(true);
    expect(text.length).toBe(40_000);
  });
});

describe("automatic conversation titles", () => {
  it("are asked after the first answer, then every third question", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 9].map(shouldRetitle)).toEqual([true, false, true, false, false, true, false, true]);
  });

  it("send the current title and the latest questions only", () => {
    const request = titleRequest("Devis Dupont", ["a", "b", "c", "d", "e", "f", "g"]);
    expect(request).toContain("Current title: Devis Dupont");
    expect(request).not.toContain("1. a");
    expect(request).toContain("6. g");
    expect(titleRequest(null, ["Bonjour"])).toContain("Current title: (none)");
  });

  it("keep a clean title from what the model wrote", () => {
    expect(cleanTitle('Titre : "Relance du devis [CLIENT_1]".')).toBe("Relance du devis [CLIENT_1]");
    expect(cleanTitle("**Plan marketing 2027**\nAutre ligne")).toBe("Plan marketing 2027");
    expect(cleanTitle("x".repeat(200))).toHaveLength(80);
  });
});

describe("web search and files", () => {
  const prompt = (webSearch: boolean) =>
    buildSystemPrompt({ company: { name: "Atelier" }, client: null, user: { name: "Claire" }, locale: "fr", today: "2026-11-03", webSearch });

  it("tells the model it may search the web only when the company allows it, never with placeholders", () => {
    expect(prompt(true)).toContain("## Web search");
    expect(prompt(true)).toMatch(/never put them, or any guess of what they hide, in a search/);
    expect(prompt(false)).not.toContain("## Web search");
  });

  it("tells the model the workspace turns its answer into a PDF, Word or Excel file", () => {
    expect(prompt(false)).toMatch(/never say that you cannot create files/);
    expect(prompt(false)).toMatch(/`artifact-document`, `artifact-slides`, `artifact-sheet`, `artifact-code`/);
    expect(prompt(false)).toMatch(/SAME id/);
  });

  it("test mode: a search is counted and its page cited, only when web search is on", async () => {
    const run = async (webSearch: boolean) => {
      const events = [];
      for await (const e of createFakeProvider("anthropic").stream(
        { apiModelId: "test", system: "S", messages: [{ role: "user", content: [{ type: "text", text: "Les actualités du jour [[web]]" }] }], maxOutputTokens: 100, webSearch },
        new AbortController().signal,
      ))
        events.push(e);
      return events;
    };
    const on = await run(true);
    expect(on.filter((e) => e.type === "web_search")).toHaveLength(1);
    expect(on.find((e) => e.type === "web_source")).toEqual({ type: "web_source", url: "https://example.com/actualite", title: "[TEST] Une actualité" });
    expect((await run(false)).some((e) => e.type === "web_search")).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import fr from "../../messages/fr.json";
import en from "../../messages/en.json";
import type { CatalogModel } from "@/modules/providers/catalog";
import { computeCharge } from "@/modules/usage/credits";
import { capabilityDescriptor } from "@/modules/integrations/capabilities";
import { scheduleIntent } from "@/modules/workflows/schedule-intent";
import { scheduledTaskGraph, scheduleConfig, taskName } from "@/modules/workflows/chat-task";
import { COST_ASSUMPTIONS, estimateRun, type ModelPicker } from "@/modules/workflows/cost";
import { graphSchema, nextRun, postTargets, readsPrivateData, sensitivities, validateGraph, WORKFLOW_TIME_ZONE, type WfGraph } from "@/modules/workflows/graph";
import { nodeDef } from "@/modules/workflows/nodes";
import { applyOps } from "@/modules/workflows/ops";
import { previewAction } from "@/modules/workflows/approval";

/**
 * Workflows from the chat (CHAT_PARITY 17.2, 17.3) and the cost of a run (Mission 22): the rule-based detector of
 * a wish to repeat, the scheduled task's graph, the "post into a conversation" step, the estimate.
 */

const CONVERSATION = "7f1c1b8e-2a4d-4c3e-9a51-0d1e2f3a4b5c";

describe("the detector of a wish to repeat (French and English)", () => {
  it.each([
    ["Chaque lundi à 8 h, résume les nouvelles du secteur.", { frequency: "weekly", weekday: 1, time: "08:00", request: "Résume les nouvelles du secteur." }],
    ["Tous les jours à 8 h envoie-moi le point des ventes", { frequency: "daily", weekday: null, time: "08:00", request: "Envoie-moi le point des ventes" }],
    ["Envoie-moi chaque vendredi à 17 h 30 un récapitulatif", { frequency: "weekly", weekday: 5, time: "17:30", request: "Envoie-moi un récapitulatif" }],
    ["Du lundi au vendredi à 9h, liste mes priorités", { frequency: "weekdays", weekday: null, time: "09:00", request: "Liste mes priorités" }],
    ["Toutes les heures, vérifie les commandes", { frequency: "hourly", weekday: null, time: null, request: "Vérifie les commandes" }],
    ["Tous les lundis, prépare la réunion d'équipe", { frequency: "weekly", weekday: 1, time: "08:00", request: "Prépare la réunion d'équipe" }],
    ["Chaque soir, fais-moi le bilan de la journée", { frequency: "daily", weekday: null, time: "18:00", request: "Fais-moi le bilan de la journée" }],
    ["Chaque jour ouvré à midi, propose un message pour l'équipe", { frequency: "weekdays", weekday: null, time: "12:00", request: "Propose un message pour l'équipe" }],
    ["Every Friday at 5:30 pm, draft the weekly update for the team", { frequency: "weekly", weekday: 5, time: "17:30", request: "Draft the weekly update for the team" }],
    ["Each morning, give me three ideas", { frequency: "daily", weekday: null, time: "08:00", request: "Give me three ideas" }],
    ["On Mondays send the invoice at 9am", { frequency: "weekly", weekday: 1, time: "09:00", request: "Send the invoice" }],
    ["Every weekday at 12 pm, summarize the news", { frequency: "weekdays", weekday: null, time: "12:00", request: "Summarize the news" }],
    ["Every week, write a short report", { frequency: "weekly", weekday: 1, time: "08:00", request: "Write a short report" }],
  ])("%s", (text, expected) => {
    expect(scheduleIntent(text)).toEqual(expected);
  });

  it.each([
    // A date in a normal sentence, a fact about holidays, a habit described, a question about how to do it.
    "Le lundi de Pâques, le bureau est fermé. Prépare un message pour les clients.",
    "Tous les jours fériés sont chômés, rédige la note",
    "Chaque fois que je t'écris, réponds en anglais",
    "Comment envoyer un rapport chaque lundi ?",
    "How do I send a report every Friday?",
    // One Friday, not every Friday; a recurrence without any request; nothing recurring.
    "On Friday send the invoice",
    "Chaque client reçoit sa facture.",
    "Tous les jours se ressemblent.",
    "Every day counts.",
    "Résume ce document.",
    "",
  ])("not a scheduled task: %s", (text) => {
    expect(scheduleIntent(text)).toBeNull();
  });

  it("keeps accents and positions: the request is the message without its recurrence and time", () => {
    expect(scheduleIntent("Chaque mercredi à 7 h, prépare l'ordre du jour de la réunion «Atlas»")?.request).toBe("Prépare l'ordre du jour de la réunion «Atlas»");
    // A decomposed "é" (some keyboards) reads the same.
    expect(scheduleIntent("Chaque lundi, résume les ventes")).toMatchObject({ frequency: "weekly", request: "Résume les ventes" });
  });

  it("matches the chat's cheap first check (schedule-offer.tsx): the detector never finds what it would skip", async () => {
    const source = (await import("node:fs")).readFileSync("src/modules/workflows/ui/schedule-offer.tsx", "utf8");
    const pattern = /const MAY_REPEAT = (\/.*\/i);/.exec(source)![1];
    const mayRepeat = new RegExp(pattern.slice(1, -2), "i");
    for (const text of ["Chaque lundi, prépare la réunion", "Tous les jours à 8 h envoie-moi le point", "Toutes les heures, vérifie", "Every Friday, draft it", "on Mondays send it", "Daily: summarize it", "Du lundi au vendredi, liste mes priorités"]) {
      expect(scheduleIntent(text), text).not.toBeNull();
      expect(mayRepeat.test(text), text).toBe(true);
    }
  });
});

describe("the scheduled task's graph", () => {
  const schedule = { frequency: "weekly" as const, time: "08:00", weekday: 1 };
  const graph = scheduledTaskGraph({ schedule, request: "Résume les ventes", model: null, conversationId: CONVERSATION });

  it("is a valid workflow: the schedule, one AI step, the post into this conversation", () => {
    expect(graphSchema.safeParse(graph).success).toBe(true);
    expect(validateGraph(graph)).toEqual([]);
    expect(graph.nodes.map((n) => n.type)).toEqual(["trigger.schedule", "ai.generate", "action.post_conversation"]);
    expect(graph.nodes[2].config).toEqual({ conversation: CONVERSATION, content: "{{steps.n2.text}}" });
    expect(postTargets(graph)).toEqual([CONVERSATION]);
    // It reads nothing of its author's own and writes nothing outside: no warning before it is on.
    expect(readsPrivateData(graph)).toBe(false);
    expect(sensitivities(graph)).toEqual([]);
  });

  it("runs at the time it says, in the company's time zone", () => {
    expect(WORKFLOW_TIME_ZONE).toBe("Europe/Paris");
    // Monday 30 November 2026, 10:00 in Paris (past 08:00) → Monday 7 December, 08:00 in Paris (07:00 UTC).
    const next = nextRun(scheduleConfig(schedule), new Date("2026-11-30T09:00:00Z"));
    expect(next.toISOString()).toBe("2026-12-07T07:00:00.000Z");
    expect(scheduleConfig({ frequency: "hourly", time: null, weekday: null })).toEqual({ frequency: "hourly" });
    expect(scheduledTaskGraph({ schedule, request: "x".repeat(3000), model: "model-x", conversationId: CONVERSATION }).nodes[1].config).toEqual({ prompt: "x".repeat(2000), model: "model-x" });
  });

  it("is named after the request", () => {
    expect(taskName("Résume les ventes")).toBe("Résume les ventes");
    expect(taskName("Prépare chaque semaine un point très détaillé sur les ventes de tous les magasins de la région")).toMatch(/^Prépare chaque semaine .{10,}…$/);
  });
});

describe("Publier dans une conversation", () => {
  it("is Cendr's own capability: no connection, nothing sent outside, posted for real in a test", () => {
    const def = nodeDef("action.post_conversation")!;
    expect(def).toMatchObject({ category: "action", status: "available", testRuns: true, capability: "cendr.conversation_post" });
    expect(def.sensitivity).toBeUndefined();
    expect(capabilityDescriptor("cendr.conversation_post")).toMatchObject({ provider: "cendr", kind: "write", sensitivity: null, uses: ["workflow"] });
  });

  it("refuses a conversation its author cannot write in, and posting their own data where others read", () => {
    const graph = scheduledTaskGraph({ schedule: { frequency: "daily", time: "08:00", weekday: null }, request: "x", model: null, conversationId: CONVERSATION });
    expect(validateGraph(graph, () => true, () => false)).toContainEqual({ node: "n3", code: "bad_conversation", field: "conversation" });
    const withMemory = applyOps(graph, [{ op: "add_node", type: "ai.memory", after: "n1", config: { query: "ventes" } }]).graph;
    expect(readsPrivateData(withMemory)).toBe(true);
    expect(readsPrivateData({ ...graph, nodes: graph.nodes.map((n) => (n.id === "n1" ? { ...n, type: "trigger.email", config: {} } : n)) })).toBe(true);
  });

  it("an approval never shows the conversation's id, only what will be posted", () => {
    const node = { id: "p", type: "action.post_conversation", position: { x: 0, y: 0 }, config: { conversation: CONVERSATION, content: "Bonjour {{steps.g.text}}" } };
    expect(previewAction(node, { trigger: {}, steps: { g: { text: "le point" } }, vars: {} }).fields).toEqual([{ key: "content", value: "Bonjour le point" }]);
  });

  it("has its words in French and English", () => {
    for (const m of [fr, en]) {
      expect(m.workflows.node.action_post_conversation).toBeTruthy();
      expect(m.workflows.desc.action_post_conversation).toBeTruthy();
      expect(m.workflows.field.conversation).toBeTruthy();
      for (const code of ["conversation_unavailable", "shared_private", "empty_result", "hide_unavailable"]) expect(m.workflows.runError[code as keyof typeof m.workflows.runError], code).toBeTruthy();
      for (const code of ["bad_conversation", "shared_private"]) expect(m.workflows.issue[code as keyof typeof m.workflows.issue], code).toBeTruthy();
    }
  });
});

describe("the cost of a run, estimated from the catalogue's prices", () => {
  const priced = (id: string, input: number, output: number): CatalogModel => ({
    id,
    provider: "anthropic",
    apiModelId: id,
    label: id,
    tier: "balanced",
    contextWindow: 200_000,
    maxOutputTokens: 8000,
    supportsImages: false,
    strengths: [],
    sortOrder: 0,
    pricing: { inputUsdPerMtok: 3, outputUsdPerMtok: 15, cachedInputUsdPerMtok: 0.3, inputCreditsPerMtok: input, outputCreditsPerMtok: output, cachedInputCreditsPerMtok: input / 10 },
  });
  const cheap = priced("cheap", 100, 400);
  const dear = priced("dear", 1000, 5000);
  const pick: ModelPicker = (choice) => (choice === "dear" ? { model: dear, auto: false } : { model: cheap, auto: choice === null });
  const charge = (m: CatalogModel, input: number, output: number) => computeCharge(m.pricing, { inputTokens: input, outputTokens: output, cachedInputTokens: 0 }).credits;
  const tokens = (text: string) => Math.ceil(text.replace(/\{\{[^}]*\}\}/g, "").length / COST_ASSUMPTIONS.charsPerToken);

  it("prices each AI step with its model's credits, the same rule as a real run's charge", () => {
    const graph = scheduledTaskGraph({ schedule: { frequency: "daily", time: "08:00", weekday: null }, request: "Résume les ventes de la semaine", model: "dear", conversationId: CONVERSATION });
    const estimate = estimateRun(graph, pick, null);
    const input = COST_ASSUMPTIONS.systemTokens + tokens("Résume les ventes de la semaine");
    expect(estimate.credits).toBeCloseTo(charge(dear, input, COST_ASSUMPTIONS.outputTokens["ai.generate"]), 4);
    expect(estimate.max).toBeCloseTo(charge(dear, input, COST_ASSUMPTIONS.outputTokensMax), 4);
    expect(estimate.steps).toEqual([expect.objectContaining({ id: "n2", type: "ai.generate", model: "dear", times: 1 })]);
    expect(estimate).toMatchObject({ auto: false, unpriced: false, startsOthers: false, budget: null });
  });

  it("counts every value put in a text, a loop's items, a memory search's embedding; says when Auto chooses", () => {
    const graph: WfGraph = {
      nodes: [
        { id: "t", type: "trigger.manual", position: { x: 0, y: 0 }, config: {} },
        { id: "m", type: "ai.memory", position: { x: 0, y: 1 }, config: { query: "ventes" } },
        { id: "l", type: "logic.loop", position: { x: 0, y: 2 }, config: { items: "{{trigger.text}}", max: 10 } },
        { id: "s", type: "ai.summarize", position: { x: 0, y: 3 }, config: { input: "{{loop.item}}", length: "long" } },
        { id: "w", type: "action.run_workflow", position: { x: 0, y: 4 }, config: { workflow: "x" } },
      ],
      edges: [
        { id: "1", source: "t", target: "m", handle: "out" },
        { id: "2", source: "m", target: "l", handle: "out" },
        { id: "3", source: "l", target: "s", handle: "each" },
        { id: "4", source: "l", target: "w", handle: "done" },
      ],
      settings: { budget: 2 },
    };
    const search = priced("embed", 20, 0).pricing;
    const estimate = estimateRun(graph, pick, search);
    const summary = estimate.steps.find((s) => s.id === "s")!;
    expect(summary).toMatchObject({ times: COST_ASSUMPTIONS.loopItems, maxTimes: 10, model: "cheap" });
    const input = COST_ASSUMPTIONS.systemTokens + COST_ASSUMPTIONS.valueTokens;
    expect(summary.credits).toBeCloseTo(charge(cheap, input, COST_ASSUMPTIONS.summaryTokens.long) * COST_ASSUMPTIONS.loopItems, 4);
    expect(summary.max).toBeCloseTo(charge(cheap, COST_ASSUMPTIONS.systemTokens + COST_ASSUMPTIONS.valueTokensMax, COST_ASSUMPTIONS.outputTokensMax) * 10, 4);
    const memory = estimate.steps.find((s) => s.id === "m")!;
    expect(memory.credits).toBeCloseTo(computeCharge(search, { inputTokens: COST_ASSUMPTIONS.searchTokens + tokens("ventes"), outputTokens: 0, cachedInputTokens: 0 }).credits, 6);
    expect(estimate).toMatchObject({ auto: true, startsOthers: true, budget: 2 });
    expect(estimate.credits).toBeCloseTo(summary.credits + memory.credits, 4);
  });

  it("counts nothing for a step whose model cannot be known, and says so", () => {
    const graph = scheduledTaskGraph({ schedule: { frequency: "daily", time: "08:00", weekday: null }, request: "x", model: null, conversationId: CONVERSATION });
    expect(estimateRun(graph, () => null, null)).toMatchObject({ credits: 0, max: 0, unpriced: true });
    // A graph without a trigger reaches nothing: nothing to pay.
    expect(estimateRun({ nodes: graph.nodes.slice(1), edges: [] }, pick, null).credits).toBe(0);
  });

  it("has no price written in it: the same graph costs ten times more with a model ten times dearer", () => {
    const graph = scheduledTaskGraph({ schedule: { frequency: "daily", time: "08:00", weekday: null }, request: "Résume", model: null, conversationId: CONVERSATION });
    const a = estimateRun(graph, () => ({ model: cheap, auto: false }), null);
    const b = estimateRun(graph, () => ({ model: priced("ten", 1000, 4000), auto: false }), null);
    expect(b.credits).toBeCloseTo(a.credits * 10, 3);
  });
});

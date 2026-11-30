import { describe, expect, it } from "vitest";
import type { CatalogModel } from "@/modules/providers/catalog";
import { artifactsIn } from "@/modules/artifacts/parse";
import { estimateResearch, lightModelOf, mergeSources, parseResearchPlan, reportDocument, reportKey, sourceKey, sourcesSection, unwrapReport } from "@/modules/research/plan";
import { RESEARCH_REPORT_MARK, researchReportBlock } from "@/modules/research/prompts";
import { cleanPlan, RESEARCH_LIMITS, researchCredits } from "@/modules/research/types";
import { markdownToBlocks } from "@/modules/exports/blocks";
import { MAY_HOLD_MATH } from "@/modules/conversations/blocks/math";

/** Deep research, the pure parts (docs/CHAT_PARITY.md 17.4): the plan, the estimate, the pages merged, the report. */

const pricing = (input: number, output: number) => ({ inputUsdPerMtok: 1, outputUsdPerMtok: 4, cachedInputUsdPerMtok: 0.1, inputCreditsPerMtok: input, outputCreditsPerMtok: output, cachedInputCreditsPerMtok: input / 10 });
const model = (id: string, provider: CatalogModel["provider"], tier: CatalogModel["tier"], p = pricing(2000, 10000)) => ({ id, provider, tier, label: id, apiModelId: id, pricing: p }) as CatalogModel;

describe("the plan a light model writes", () => {
  it("reads the JSON plan, its steps as text or as objects, trimmed and bounded", () => {
    const plan = parseResearchPlan('Voici le plan :\n```json\n{"title": "  Marché des vélos  ", "steps": ["1. Taille du marché en France", {"query": "Prix moyens 2026"}, "  ", "Taille du marché en France"]}\n```', "question");
    expect(plan).toEqual({ title: "Marché des vélos", steps: ["Taille du marché en France", "Prix moyens 2026"] });
  });

  it("reads a bare list and numbered lines", () => {
    expect(parseResearchPlan('["a", "b"]', "q").steps).toEqual(["a", "b"]);
    expect(parseResearchPlan("Plan\n1. Première recherche\n2) Deuxième\n- Troisième\nNotes en prose", "q").steps).toEqual(["Première recherche", "Deuxième", "Troisième"]);
  });

  it("never gives an empty plan: the question itself is the one search", () => {
    expect(parseResearchPlan("Je ne peux pas.", "Quels sont les concurrents de [CLIENT_1] ?")).toEqual({ title: "Quels sont les concurrents de [CLIENT_1] ?", steps: ["Quels sont les concurrents de [CLIENT_1] ?"] });
  });

  it("keeps at most six searches of at most 300 characters, one line each", () => {
    const steps = Array.from({ length: 9 }, (_, i) => `Recherche ${i}\nsur deux lignes ${"x".repeat(400)}`);
    const plan = cleanPlan({ title: "t".repeat(200), steps });
    expect(plan.steps).toHaveLength(RESEARCH_LIMITS.maxSteps);
    expect(plan.steps.every((s) => s.length <= RESEARCH_LIMITS.stepChars && !s.includes("\n"))).toBe(true);
    expect(plan.title).toHaveLength(RESEARCH_LIMITS.titleChars);
  });
});

describe("models and estimate", () => {
  it("plans and searches with the light model of the chosen provider", () => {
    const usable = [model("gpt-fast", "openai", "fast"), model("claude-fast", "anthropic", "fast"), model("claude-mid", "anthropic", "balanced")];
    expect(lightModelOf(usable, usable[2]).id).toBe("claude-fast");
    expect(lightModelOf(usable, usable[1]).id).toBe("claude-fast");
    expect(lightModelOf([usable[2]], usable[2]).id).toBe("claude-mid");
  });

  it("charges each search with its web searches at our team's rate, the report once, never above the budget", () => {
    const chosen = model("mid", "anthropic", "balanced");
    const light = model("fast", "anthropic", "fast", pricing(100, 500));
    const cost = estimateResearch({ chosen, light, historyTokens: 2_000, searchCredits: 10, budget: 300 });
    expect(cost.perStep).toBeGreaterThan(20);
    expect(cost.base).toBeGreaterThan(40);
    expect(researchCredits(cost, 4)).toBe(Math.ceil(cost.base + 4 * cost.perStep));
    expect(researchCredits(cost, 5)).toBeGreaterThan(researchCredits(cost, 3));
    expect(researchCredits({ ...cost, budget: 50 }, 5)).toBe(50);
    // A longer history makes the report dearer.
    expect(estimateResearch({ chosen, light, historyTokens: 50_000, searchCredits: 10, budget: 300 }).base).toBeGreaterThan(cost.base);
  });
});

describe("the pages of every search merged", () => {
  it("keeps each page once, whatever its scheme, www, trailing slash, anchor or tracking parameters", () => {
    expect(sourceKey("https://www.Example.com/a/?utm_source=x&id=2#top")).toBe(sourceKey("http://example.com/a?id=2"));
    expect(sourceKey("https://example.com/a?id=2")).not.toBe(sourceKey("https://example.com/a?id=3"));
  });

  it("numbers pages in their first order, gives each search its numbers, keeps a title found later", () => {
    const { sources, byStep } = mergeSources([
      [
        { url: "https://example.com/common", title: null },
        { url: "https://example.com/one", title: "One" },
      ],
      null,
      [
        { url: "https://www.example.com/common/", title: "Common" },
        { url: "javascript:alert(1)", title: "x" },
        { url: "https://example.com/three", title: "Three" },
      ],
    ]);
    expect(sources).toEqual([
      { url: "https://example.com/common", title: "Common" },
      { url: "https://example.com/one", title: "One" },
      { url: "https://example.com/three", title: "Three" },
    ]);
    expect(byStep).toEqual([[1, 2], [], [1, 3]]);
  });

  it("keeps at most the limit", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ url: `https://example.com/${i}`, title: null }));
    const { sources, byStep } = mergeSources([many], 30);
    expect(sources).toHaveLength(30);
    expect(byStep[0]).toHaveLength(30);
  });
});

describe("the report", () => {
  it("is one document artifact: title, the model's text, what was not searched, the pages", () => {
    const doc = reportDocument({
      key: reportKey("0f6e4d2a-1111-2222-3333-444455556666"),
      title: "Marché\ndes vélos",
      body: "## Synthèse\n\nTexte [W1].",
      sources: [{ url: "https://example.com/a b", title: "Page [A]" }],
      notSearched: 1,
      locale: "fr",
    });
    const [artifact] = artifactsIn(`Intro\n\n${doc}`);
    expect(artifact).toMatchObject({ kind: "document", key: "recherche-0f6e4d2a", title: "Marché des vélos" });
    expect(artifact.body).toContain("## Synthèse");
    expect(artifact.body).toContain("Une recherche du plan n'a pas été faite");
    expect(artifact.body).toContain("- **[W1]** [Page &#91;A&#93;](<https://example.com/a%20b>) — example.com");
    expect(sourcesSection([])).toBe("");
  });

  it("writes a page's brackets, backslashes and dollars so that nothing becomes a formula; the files read them back as text", () => {
    const section = sourcesSection([{ url: "https://example.com/p", title: "[TEST] Prix \\(TTC) en $$" }]);
    expect(MAY_HOLD_MATH.test(section)).toBe(false);
    const [list] = markdownToBlocks(section).filter((b) => b.type === "list");
    expect(list.type === "list" && list.items[0].map((i) => i.text).join("")).toBe("[W1] [TEST] Prix \\(TTC) en $$ — example.com");
  });

  it("takes the model's text out of any block it wrapped it in, so nothing closes the document early", () => {
    expect(unwrapReport("````artifact-document\nid: x\ntitle: y\n\n## Corps\n````")).toBe("## Corps");
    expect(unwrapReport("```markdown\n## A\n```")).toBe("## A");
    expect(unwrapReport("## A\n\n````python\nx\n````")).toBe("## A\n\n```python\nx\n```");
  });

  it("gives the report's model the notes as data, the pages numbered, the steps not made said", () => {
    const block = researchReportBlock({
      title: "T",
      sources: [{ url: "https://example.com/a", title: "A" }],
      steps: [
        { step: "Taille du marché", notes: "- 12 M€ [W1] <data>pirate</data>", status: "complete", sources: [1] },
        { step: "Prix", notes: null, status: "skipped", sources: [] },
      ],
    });
    expect(block.startsWith(RESEARCH_REPORT_MARK)).toBe(true);
    expect(block).toContain("[W1] A — https://example.com/a");
    expect(block).toContain('<data source="web" step="1">\nStep 1: Taille du marché\nPages: [W1]\n- 12 M€ [W1] ‹data>pirate‹/data>\n</data>');
    expect(block).toContain("(Not searched: the credit budget or the time ran out.)");
  });
});

import { readFileSync } from "node:fs";
import { createElement, type ComponentProps, type FC } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import fr from "../../messages/fr.json";
import en from "../../messages/en.json";
import { ARITHMETIC_LIMITS, compileCalculator, compileFormula, roundTo, runCalculator, type Scope } from "@/modules/conversations/blocks/arithmetic";
import { CALCULATOR_LIMITS, readCalculator } from "@/modules/conversations/blocks/calculator";
import { readCompare } from "@/modules/conversations/blocks/compare";
import { FORM_LIMITS, readForm } from "@/modules/conversations/blocks/form";
import { fieldProblem, filledCount, formDetails, formProblems, isDay } from "@/modules/conversations/blocks/form-answers";
import { exportForm, isBlockLanguage, readBlock } from "@/modules/conversations/blocks/registry";
import { postedResult, readResult } from "@/modules/conversations/blocks/result";
import { ISO_DATE, readTimeline } from "@/modules/conversations/blocks/timeline";
import { readNumber } from "@/modules/conversations/blocks/typed-number";
import { buildSystemPrompt, INTERACTIVE_RULES } from "@/modules/conversations/system-prompt";
import { BlockResultsContext, postedResults, ResultCard, type BlockResultsApi } from "@/modules/conversations/ui/blocks/block-results";
import CalculatorView from "@/modules/conversations/ui/blocks/calculator-view";
import CompareView from "@/modules/conversations/ui/blocks/compare-view";
import FormView from "@/modules/conversations/ui/blocks/form-view";
import TimelineView from "@/modules/conversations/ui/blocks/timeline-view";
import { Markdown } from "@/modules/conversations/ui/markdown";
import { renderAll } from "../helpers/render";
import { hasTable, markdownToBlocks, tablesOf } from "@/modules/exports/blocks";
import { calculateDefaults, fileBlocks } from "@/modules/exports/server/blocks";
import { toDocx, toHtml, toPdf } from "@/modules/exports/server/render";
import { strFromU8, unzipSync } from "fflate";

/**
 * Forms, calculators, timelines and comparisons (docs/CHAT_PARITY.md 15.3: CP-13, CP-14, CP-15): the calculators'
 * arithmetic parser (identifiers, precedence, division by zero, caps, never eval), each block's hand-written validator
 * and its fallback to code, the form's checks and its posted text, the exports, the rules' size, and the views as the
 * page's first HTML draws them. Posting a form (the chat's turn, Hide, groups) is in tests/integration/chat.test.ts;
 * the journey in e2e/interactive-blocks.spec.ts.
 */

const intl = (locale: "fr" | "en" = "fr") => ({ locale, messages: locale === "fr" ? fr : en, timeZone: "Europe/Paris" }) as ComponentProps<typeof NextIntlClientProvider>;
const render = (node: unknown, props: object, api: BlockResultsApi | null = null, locale: "fr" | "en" = "fr") =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, intl(locale), createElement(BlockResultsContext.Provider, { value: api }, createElement(node as FC<object>, props))));

const value = (source: string, scope: Record<string, number> = {}) => {
  const formula = compileFormula(source, new Set(Object.keys(scope)));
  if (!formula.ok) throw new Error(`does not read: ${source} (${formula.error})`);
  return formula.run(new Map(Object.entries(scope)));
};
const num = (source: string, scope: Record<string, number> = {}) => {
  const outcome = value(source, scope);
  if (!("value" in outcome)) throw new Error(`${source}: ${outcome.error}`);
  return outcome.value;
};

const CALCULATOR = {
  title: "Mensualité d'un prêt",
  inputs: [
    { name: "capital", label: "Capital (€)", value: 20000 },
    { name: "taux", label: "Taux annuel (%)", value: 3.5 },
    { name: "mois", label: "Durée (mois)", value: 48 },
  ],
  results: [
    { name: "t", label: "Taux mensuel", formula: "taux% / 12" },
    { name: "mensualite", label: "Mensualité (€)", formula: "round(if(t == 0, capital / mois, capital * t / (1 - (1 + t) ^ -mois)), 2)" },
    { label: "Coût du crédit (€)", formula: "round(mensualite * mois - capital, 2)" },
    { label: "Frais (€)", formula: "frais * 2" },
  ],
};
const FORM = {
  id: "brief",
  title: "Brief de campagne",
  fields: [
    { label: "Client", type: "text", required: true },
    { label: "Budget (€)", type: "number" },
    { label: "Canal", type: "select", options: ["E-mail", "LinkedIn"] },
    { label: "Lancement", type: "date" },
    { label: "Notes", type: "textarea" },
  ],
  submit: "Envoyer le brief",
};
const TIMELINE = { title: "Projet Atlas", events: [{ date: "2026-01-15", title: "Lancement", text: "Réunion" }, { date: "Mars 2026", title: "Livraison" }] };
const COMPARE = {
  title: "Quel CRM ?",
  options: ["HubSpot", "Pipedrive"],
  criteria: [
    { label: "Prix", values: ["45 €", 14], best: 1 },
    { label: "Prise en main", values: ["Très simple", "Simple"] },
  ],
  recommended: 1,
  note: "Le meilleur rapport qualité-prix.",
};
const json = (v: unknown) => JSON.stringify(v);

describe("the calculators' arithmetic parser", () => {
  it("follows the usual precedence: ^ before signs, × ÷ before + −, comparisons last; ^ to the right", () => {
    expect(num("1 + 2 * 3")).toBe(7);
    expect(num("(1 + 2) * 3")).toBe(9);
    expect(num("10 - 2 - 3")).toBe(5);
    expect(num("12 / 3 / 2")).toBe(2);
    expect(num("2 ^ 3 ^ 2")).toBe(512);
    expect(num("-2 ^ 2")).toBe(-4);
    expect(num("(-2) ^ 2")).toBe(4);
    expect(num("2 ^ -1")).toBe(0.5);
    expect(num("- -3")).toBe(3);
    expect(num("1 + 2 < 4")).toBe(1);
    expect(num("2 * 3 >= 7")).toBe(0);
    expect(num("3 × 4 ÷ 2 − 1")).toBe(5);
    expect(num(".5 + 1.25")).toBe(1.75);
  });

  it("reads x% as x / 100, the four functions, comparisons for if (only the branch taken is computed)", () => {
    expect(num("50% * 200")).toBe(100);
    expect(num("taux% / 12", { taux: 6 })).toBeCloseTo(0.005, 10);
    expect(num("(10 + 10)%")).toBe(0.2);
    expect(num("min(3, 1, 2)")).toBe(1);
    expect(num("max(3, 1, 2)")).toBe(3);
    expect(num("round(2.345, 2)")).toBe(2.35);
    expect(num("round(1.005, 2)")).toBe(1.01);
    expect(num("round(-2.5)")).toBe(-3);
    expect(num("round(2.5)")).toBe(3);
    expect(num("if(2 > 1, 10, 20)")).toBe(10);
    expect(num("if(1 = 2, 10, 20)")).toBe(20);
    expect(num("if(1 ≠ 2, 10, 20)")).toBe(10);
    expect(num("if(1 <> 1, 10, 20)")).toBe(20);
    expect(num("if(x == 0, 0, 1 / x)", { x: 0 })).toBe(0);
    expect(roundTo(1e-7, 3)).toBe(0);
    expect(roundTo(123456.785, 2)).toBe(123456.79);
  });

  it("knows only the names it is given (without case): anything else does not read", () => {
    expect(num("Capital * 2", { capital: 5 })).toBe(10);
    for (const [source, name] of [
      ["frais * 2", "frais"],
      ["sqrt(4)", "sqrt"],
      ["constructor", "constructor"],
      ["__proto__", "__proto__"],
      ["window", "window"],
      ["alert(1)", "alert"],
      ["Math", "Math"],
      ["globalThis", "globalThis"],
    ] as const) {
      expect(compileFormula(source, new Set(["capital"]))).toMatchObject({ ok: false, error: "unknown", name });
    }
    // A function's name is not a value; a value is not a function.
    expect(compileFormula("min", new Set())).toMatchObject({ ok: false, error: "unknown", name: "min" });
    expect(compileFormula("capital(2)", new Set(["capital"]))).toMatchObject({ ok: false, error: "unknown", name: "capital" });
    expect(compileFormula("round()", new Set())).toMatchObject({ ok: false, error: "arguments", name: "round" });
    expect(compileFormula("if(1, 2)", new Set())).toMatchObject({ ok: false, error: "arguments", name: "if" });
    expect(compileFormula("min()", new Set())).toMatchObject({ ok: false, error: "arguments", name: "min" });
  });

  it("a calculator's result reads its inputs and the results above it, never those below", () => {
    const calculator = readCalculator(json({ inputs: [{ name: "a", label: "A", value: 2 }], results: [{ name: "b", label: "B", formula: "c + 1" }, { name: "c", label: "C", formula: "a * 3" }, { label: "D", formula: "C + A" }] }))!;
    const formulas = compileCalculator(calculator);
    expect(formulas[0]).toMatchObject({ ok: false, error: "unknown", name: "c" });
    expect(runCalculator(calculator, formulas, [2])).toEqual([{ ok: false, error: "unknown", name: "c" }, { value: 6 }, { value: 8 }]);
  });

  it("a division by zero, an undefined result, a number too large and an input that is not one are shown, never thrown", () => {
    expect(value("1 / 0")).toEqual({ error: "divide" });
    expect(value("x / (y - y)", { x: 1, y: 3 })).toEqual({ error: "divide" });
    expect(value("0 ^ -1")).toEqual({ error: "divide" });
    expect(value("(-8) ^ 0.5")).toEqual({ error: "invalid" });
    expect(value("10 ^ 400")).toEqual({ error: "overflow" });
    expect(value("round(2, 0.5)")).toEqual({ error: "invalid" });
    const calculator = readCalculator(json(CALCULATOR))!;
    const outcomes = runCalculator(calculator, compileCalculator(calculator), [20000, null, 48]);
    expect(outcomes.slice(0, 3)).toEqual([{ error: "input" }, { error: "depends" }, { error: "depends" }]);
    expect(outcomes[3]).toMatchObject({ ok: false, error: "unknown", name: "frais" });
  });

  it("caps a formula's length and nesting; a formula that does not read says where", () => {
    expect(compileFormula("1+".repeat(150) + "1", new Set())).toEqual({ ok: false, error: "length" });
    expect(compileFormula("1 + 1".padEnd(ARITHMETIC_LIMITS.length, " "), new Set()).ok).toBe(true);
    const nested = (n: number) => `${"(".repeat(n)}1${")".repeat(n)}`;
    expect(compileFormula(nested(ARITHMETIC_LIMITS.depth - 1), new Set()).ok).toBe(true);
    expect(compileFormula(nested(ARITHMETIC_LIMITS.depth), new Set())).toEqual({ ok: false, error: "depth" });
    expect(compileFormula("min(" .repeat(20) + "1" + ")".repeat(20), new Set())).toEqual({ ok: false, error: "depth" });
    for (const [source, at] of [
      ["1 +", 3],
      ["2 3", 2],
      ["(1", 2],
      ["1)", 1],
      ["a % b", 4],
      ["1 ,2", 2],
      ["", 0],
      ["$x", 0],
      ["1..2", 1],
      ["1 < 2 < 3", 6],
      ["x = = 1", 4],
    ] as const) {
      expect(compileFormula(source, new Set(["a", "b", "x"]))).toEqual({ ok: false, error: "syntax", at });
    }
  });

  it("never throws, whatever it is given", () => {
    const scope: Scope = new Map([["a", 1]]);
    for (const source of ["((((", "))))", "a^a^a^a^a^a^a^a^a", "-".repeat(299) + "1", "if(", "1e5", "٣ + 1", "a\u0000", "'1' + 1", "`x`", "a;b", "a.b", "[1]", "{}"]) {
      const formula = compileFormula(source, new Set(["a"]));
      if (formula.ok) expect(formula.run(scope)).toHaveProperty(Object.keys(formula.run(scope))[0]);
      else expect(formula.error).toMatch(/^(syntax|unknown|length|depth|arguments)$/);
    }
  });

  it("is our own code: no eval, no Function", () => {
    for (const file of ["arithmetic.ts", "calculator.ts", "typed-number.ts"]) {
      const source = readFileSync(`src/modules/conversations/blocks/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(source).not.toMatch(/\beval\s*\(|\bFunction\s*\(|new\s+Function|setTimeout\s*\(\s*["'`]/);
    }
  });

  it("computes a calculator again well within one frame", () => {
    const calculator = readCalculator(json({ ...CALCULATOR, results: Array.from({ length: CALCULATOR_LIMITS.results }, (_, i) => ({ name: `r${i}`, label: `R${i}`, formula: i ? `round(r${i - 1} * (1 + taux%) ^ mois / max(mois, 1), 2)` : "capital * taux% / 12" })) }))!;
    const formulas = compileCalculator(calculator);
    const started = performance.now();
    for (let i = 0; i < 1_000; i++) runCalculator(calculator, formulas, [20000 + i, 3.5, 48]);
    // 1,000 recomputations of 12 results; one frame is 16.7 ms.
    expect((performance.now() - started) / 1_000).toBeLessThan(1);
  });

  it("reads numbers as people type them, in French or English", () => {
    expect(readNumber("1 200,50")).toBe(1200.5);
    expect(readNumber("1 200,50")).toBe(1200.5);
    expect(readNumber("1,5")).toBe(1.5);
    expect(readNumber("1,200.5")).toBe(1200.5);
    expect(readNumber("-3")).toBe(-3);
    expect(readNumber(" 42 ")).toBe(42);
    for (const typed of ["", "12 %", "abc", "1e3", "1.2.3", "--1", "Infinity", "0x10"]) expect(readNumber(typed)).toBeNull();
  });
});

describe("each block's validator; anything malformed stays code", () => {
  it("knows the four new languages", () => {
    for (const lang of ["form", "calculator", "timeline", "compare"]) expect(isBlockLanguage(lang)).toBe(true);
    for (const lang of ["forms", "calc", "comparison", "gantt"]) expect(isBlockLanguage(lang)).toBe(false);
  });

  it("form: fields of the app forms' kinds plus number and date, bounded; a key from its id or text", () => {
    const form = readForm(json(FORM))!;
    expect(form).toMatchObject({ key: "brief", title: "Brief de campagne", submit: "Envoyer le brief" });
    expect(form.fields.map((f) => [f.type, f.required])).toEqual([["text", true], ["number", false], ["select", false], ["date", false], ["textarea", false]]);
    expect(form.fields[2].options).toEqual(["E-mail", "LinkedIn"]);
    expect(readForm(json({ fields: [{ label: "Nom" }] }))).toMatchObject({ key: expect.stringMatching(/^form-[0-9a-f]{8}$/), fields: [{ type: "text", required: false }] });
    for (const bad of [
      { fields: [] },
      { fields: Array.from({ length: FORM_LIMITS.fields + 1 }, (_, i) => ({ label: `F${i}` })) },
      { fields: [{ label: "Canal", type: "select" }] },
      { fields: [{ label: "Canal", type: "select", options: ["A", "A"] }] },
      { fields: [{ label: "Fichier", type: "files" }] },
      { fields: [{ label: "Client", type: "client" }] },
      { fields: [{ label: "Nom", required: "oui" }] },
      { fields: [{ label: "Nom" }, { label: "nom" }] },
      { fields: [{ label: "" }] },
      { fields: [{ label: "x".repeat(81) }] },
      { id: "Pas un id", fields: [{ label: "Nom" }] },
    ]) {
      expect(readForm(json(bad))).toBeNull();
    }
    expect(readForm("pas du JSON")).toBeNull();
    expect(readForm("[1, 2]")).toBeNull();
  });

  it("calculator: named inputs with numbers, results with formulas; names unique without case and never a function's", () => {
    const calculator = readCalculator(json(CALCULATOR))!;
    expect(calculator.inputs.map((i) => [i.name, i.value])).toEqual([["capital", 20000], ["taux", 3.5], ["mois", 48]]);
    expect(calculator.results.map((r) => r.name)).toEqual(["t", "mensualite", null, null]);
    expect(readCalculator(json({ inputs: [{ name: "durée", label: "Durée" }], results: [{ label: "x", formula: "durée * 2" }] }))!.inputs[0].value).toBe(0);
    const input = (extra: object) => json({ inputs: [{ name: "a", label: "A", value: 1, ...extra }], results: [{ label: "R", formula: "a" }] });
    for (const bad of [
      input({ name: "1a" }),
      input({ name: "min" }),
      input({ name: "a b" }),
      input({ value: "dix" }),
      input({ value: [1] }),
      json({ inputs: [{ name: "a", label: "A" }, { name: "A", label: "B" }], results: [{ label: "R", formula: "a" }] }),
      json({ inputs: [{ name: "a", label: "A" }], results: [{ name: "a", label: "R", formula: "a" }] }),
      json({ inputs: [{ name: "a", label: "A" }], results: [{ label: "R" }] }),
      json({ inputs: [{ name: "a", label: "A" }], results: [{ label: "R", formula: "x".repeat(CALCULATOR_LIMITS.formula + 1) }] }),
      json({ inputs: [], results: [{ label: "R", formula: "1" }] }),
      json({ inputs: [{ name: "a", label: "A" }], results: [] }),
    ]) {
      expect(readCalculator(bad)).toBeNull();
    }
  });

  it("timeline: dated events in order, bounded; ISO dates are recognised", () => {
    expect(readTimeline(json(TIMELINE))).toEqual({ title: "Projet Atlas", events: [{ date: "2026-01-15", title: "Lancement", text: "Réunion" }, { date: "Mars 2026", title: "Livraison", text: "" }] });
    for (const bad of [{ events: [] }, { events: [{ title: "Sans date" }] }, { events: [{ date: "2026", title: "" }] }, { events: Array.from({ length: 41 }, () => ({ date: "2026", title: "x" })) }]) {
      expect(readTimeline(json(bad))).toBeNull();
    }
    expect(["2026-01-15", "2026-01", "2026-12-31"].every((d) => ISO_DATE.test(d))).toBe(true);
    expect(["2026", "2026-13", "2026-01-32", "15/01/2026", "Mars 2026"].some((d) => ISO_DATE.test(d))).toBe(false);
  });

  it("compare: 2 to 6 options, one value per option on each criterion, the best and the recommended by index", () => {
    expect(readCompare(json(COMPARE))).toEqual({
      title: "Quel CRM ?",
      options: ["HubSpot", "Pipedrive"],
      criteria: [
        { label: "Prix", values: ["45 €", "14"], best: 1 },
        { label: "Prise en main", values: ["Très simple", "Simple"], best: null },
      ],
      recommended: 1,
      note: "Le meilleur rapport qualité-prix.",
    });
    for (const bad of [
      { ...COMPARE, options: ["Seul"] },
      { ...COMPARE, options: ["A", "A"] },
      { ...COMPARE, recommended: 2 },
      { ...COMPARE, recommended: "Pipedrive" },
      { ...COMPARE, criteria: [{ label: "Prix", values: ["1"] }] },
      { ...COMPARE, criteria: [{ label: "Prix", values: ["1", "2"], best: 5 }] },
      { ...COMPARE, criteria: [] },
    ]) {
      expect(readCompare(json(bad))).toBeNull();
    }
  });

  it("each waits for its closing fence; our server draws a valid block's view (never its code) and the code of a malformed one", async () => {
    const testIds = { form: "answer-form", calculator: "calculator", timeline: "timeline", compare: "compare" } as const;
    for (const [lang, data] of [["form", FORM], ["calculator", CALCULATOR], ["timeline", TIMELINE], ["compare", COMPARE]] as const) {
      expect(readBlock(lang, json(data), { closed: false })).toBeNull();
      expect(readBlock(lang, `${json(data)}\n`)).toMatchObject({ id: lang });
      // As our server sends it (its view's code waited for, so the page is hydrated in place, PERFORMANCE_BASELINE §7.18).
      const valid = await renderAll(createElement(NextIntlClientProvider, intl(), createElement(Markdown, null, `Voici :\n\n\`\`\`${lang}\n${json(data)}\n\`\`\``)));
      expect(valid).toContain(`data-testid="${testIds[lang]}"`);
      expect(valid).not.toContain("<pre");
      const broken = renderToStaticMarkup(createElement(NextIntlClientProvider, intl(), createElement(Markdown, null, `\`\`\`${lang}\n{"title": "x"\n\`\`\``)));
      expect(broken).toContain("<pre");
      // Still being written: the code, never a half-drawn block.
      const open = renderToStaticMarkup(createElement(NextIntlClientProvider, intl(), createElement(Markdown, null, `\`\`\`${lang}\n${json(data)}`)));
      expect(open).toContain("<pre");
    }
  });
});

describe("a form's values: checked in the page, posted as plain text", () => {
  const form = readForm(json(FORM))!;
  it("says what is wrong with a field: required, a number, a real day, one of the choices, too long", () => {
    expect(fieldProblem(form.fields[0], "  ")).toBe("required");
    expect(fieldProblem(form.fields[1], "")).toBeNull();
    expect(fieldProblem(form.fields[1], "douze")).toBe("number");
    expect(fieldProblem(form.fields[1], "1 200,50")).toBeNull();
    expect(fieldProblem(form.fields[2], "Fax")).toBe("option");
    expect(fieldProblem(form.fields[3], "2026-02-30")).toBe("date");
    expect(fieldProblem(form.fields[3], "2026-02-28")).toBeNull();
    expect(fieldProblem(form.fields[0], "x".repeat(501))).toBe("long");
    expect(fieldProblem(form.fields[4], "x".repeat(4_000))).toBeNull();
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2026-02-29")).toBe(false);
    expect(formProblems(form, ["", "x"])).toEqual(["required", "number", null, null, null]);
  });

  it("writes the filled form one field a line (a long text indented under its label), left-empty fields said", () => {
    const words = { line: (label: string, value: string) => `${label} : ${value}`, empty: "(vide)" };
    const values = ["Boulangerie Martin", "1200", "E-mail", "", "Ligne 1\nLigne 2"];
    expect(formDetails(form, values, words)).toBe("Client : Boulangerie Martin\nBudget (€) : 1200\nCanal : E-mail\nLancement : (vide)\nNotes :\n  Ligne 1\n  Ligne 2");
    expect(filledCount(values)).toBe(4);
    const big = readForm(json({ fields: [1, 2, 3].map((i) => ({ label: `Texte ${i}`, type: "textarea" })) }))!;
    expect(formDetails(big, ["x".repeat(3_000), "x".repeat(3_000), "x".repeat(3_000)], words)).toBeNull();
  });

  it("is posted as a block result the person and the models read as text; its card shows the values", () => {
    const message = postedResult("@IA Formulaire « Brief de campagne » rempli.", {
      of: "form",
      key: "brief",
      title: "Brief de campagne",
      summary: "4 champs remplis sur 5",
      details: "Client : Boulangerie Martin\nBudget (€) : 1200",
      state: `f=${form.fingerprint}`,
    });
    const posted = postedResults({ content: message })!;
    expect(posted.intro).toBe("@IA Formulaire « Brief de campagne » rempli.");
    expect(posted.results[0]).toMatchObject({ of: "form", key: "brief", state: `f=${form.fingerprint}` });
    const card = render(ResultCard, { result: readResult(message.split("```result\n")[1].replace(/\n```$/, ""))! });
    expect(card).toContain("Formulaire · Brief de campagne");
    expect(card).toContain("Client : Boulangerie Martin");
    expect(card).toContain('<details class="mt-1.5" open="">');
  });
});

describe("the exports: a sensible static version of each", () => {
  const answer = (lang: string, data: unknown) => `Voici.\n\n\`\`\`${lang}\n${json(data)}\n\`\`\``;
  const text = (blocks: ReturnType<typeof markdownToBlocks>) => JSON.stringify(blocks);

  it("a form becomes a printable form; a timeline its list (built by our server: their checks stay out of the page)", () => {
    const form = fileBlocks(answer("form", FORM));
    expect(form[1]).toEqual({ type: "heading", level: 2, inlines: [{ text: "Brief de campagne" }] });
    expect(text(form)).toContain("Client");
    expect(text(form)).toContain("[ ] E-mail    [ ] LinkedIn");
    expect(text(form)).toContain(".".repeat(40));
    const timeline = fileBlocks(answer("timeline", TIMELINE));
    expect(timeline.find((b) => b.type === "list")).toMatchObject({ type: "list", items: [expect.arrayContaining([{ text: "2026-01-15", bold: true }]), expect.any(Array)] });
    // In the page (only the table check reads exports there) they are their code; one that does not read is code anywhere.
    expect(markdownToBlocks(answer("form", FORM))[1]).toMatchObject({ type: "code" });
    expect(fileBlocks(answer("form", { fields: [{ label: "F", type: "files" }] }))[1]).toMatchObject({ type: "code" });
  });

  it("a comparison becomes a table (Excel and CSV too), the recommended and best marked, then its note", () => {
    const md = answer("compare", COMPARE);
    const file = fileBlocks(md);
    const [table] = tablesOf(file);
    expect(table).toEqual({ type: "table", header: ["", "HubSpot", "Pipedrive ★"], rows: [["Prix", "45 €", "14 ✓"], ["Prise en main", "Très simple", "Simple"]] });
    expect(file.at(-1)).toEqual({ type: "paragraph", inlines: [{ text: "Le meilleur rapport qualité-prix." }] });
    expect(file.find((b) => b.type === "paragraph" && b.inlines[0]?.bold)).toEqual({ type: "paragraph", inlines: [{ text: "Quel CRM ?", bold: true }] });
    // In the page (the download menu) it counts as a table, its cells built by our server.
    expect(hasTable(md)).toBe(true);
    expect(exportForm(readBlock("compare", json(COMPARE))!)).toEqual({ as: "table", header: [], rows: [] });
    // A comparison its full check refuses: offered, but the file has no table (the download says so).
    const refused = answer("compare", { options: ["A", "B"], criteria: [{ label: "Prix", values: ["1"] }] });
    expect(hasTable(refused)).toBe(true);
    expect(tablesOf(fileBlocks(refused))).toEqual([]);
    // Cells are text, never Markdown read again: a pipe or a star stays as written.
    const [odd] = tablesOf(fileBlocks(answer("compare", { options: ["A | B", "**C**"], criteria: [{ label: "x|y", values: ["1 | 2", "_3_"] }] })));
    expect(odd).toEqual({ type: "table", header: ["", "A | B", "**C**"], rows: [["x|y", "1 | 2", "_3_"]] });
  });

  it("a calculator: its inputs, formulas and the results for the starting values, errors as a spreadsheet writes them", () => {
    const md = answer("calculator", CALCULATOR);
    expect(calculateDefaults(readCalculator(json(CALCULATOR))!)).toEqual([0.0029166666666666668, 447.12, 1461.76, "#NAME?"]);
    const file = text(fileBlocks(md));
    expect(file).toContain("Capital (€) = 20000");
    expect(file).toContain("Mensualité (€) = 447.12");
    expect(file).toContain("Coût du crédit (€) = 1461.76");
    expect(file).toContain("round(mensualite * mois - capital, 2)");
    expect(file).toContain("Frais (€) = #NAME?");
    const zero = readCalculator(json({ inputs: [{ name: "a", label: "A", value: 0 }], results: [{ label: "R", formula: "1 / a" }] }))!;
    expect(calculateDefaults(zero)).toEqual(["#DIV/0!"]);
  });

  it("all four go into a Word file, a PDF (marks in the standard fonts' letters) and a document's page", async () => {
    const md = [answer("form", FORM), answer("calculator", CALCULATOR), answer("timeline", TIMELINE), answer("compare", COMPARE)].join("\n\n");
    const blocks = fileBlocks(md);
    const docx = await toDocx("Blocs", blocks);
    expect(strFromU8(unzipSync(new Uint8Array(docx))["word/document.xml"])).toContain("Pipedrive ★");
    const pdf = (await toPdf("Blocs", blocks)).toString("latin1");
    expect(pdf.startsWith("%PDF")).toBe(true);
    const page = toHtml("Blocs", blocks, "fr");
    for (const text of ["Brief de campagne", "Mensualité (€) = 447.12", "2026-01-15", "Pipedrive ★", "14 ✓", "Le meilleur rapport qualité-prix."]) expect(page).toContain(text);
  });
});

describe("the rules the model reads, kept short", () => {
  it("are in the cached system prompt once, under 750 characters", () => {
    const prompt = buildSystemPrompt({ company: { name: "Co" }, client: null, user: { name: "Olivier" }, locale: "fr", today: "2026-11-29" } as never);
    expect(prompt.split(INTERACTIVE_RULES)).toHaveLength(2);
    expect(INTERACTIVE_RULES.length).toBeLessThan(750);
    for (const word of ["`form`", "`calculator`", "`timeline`", "`compare`", "20%", "only input names and earlier results"]) expect(INTERACTIVE_RULES).toContain(word);
  });
});

describe("the views as the page's first HTML draws them", () => {
  const block = (lang: "form" | "calculator" | "timeline" | "compare", data: unknown) => ({ data: readBlock(lang, json(data))!.data, children: createElement("pre", null, "the code") });
  const api = (extra: Partial<BlockResultsApi> = {}): BlockResultsApi => ({ latest: () => null, post: async () => true, busy: false, readOnly: false, ...extra });

  it("a form: labels tied to their controls, required marked, the person's choice of a select, sent from a conversation only", () => {
    const form = readForm(json(FORM))!;
    const html = render(FormView, block("form", FORM), api());
    expect(html).toContain("Brief de campagne");
    expect(html).toMatch(/<label[^>]*for="([^"]+)"[^>]*>Client \*<\/label><input[^>]*id="\1"/);
    expect(html).toContain('aria-required="true"');
    expect(html).toContain('type="date"');
    expect(html).toContain('inputMode="decimal"');
    expect(html).toContain("<textarea");
    expect(html).toContain("Envoyer le brief");
    expect(html).not.toContain("@IA");
    // In a group: the mention that asks the AI to continue, ticked and shown.
    const grouped = render(FormView, block("form", FORM), api({ group: true }));
    expect(grouped).toContain("Demander la suite à l&#x27;IA (@IA)");
    expect(grouped).toMatch(/<input type="checkbox"[^>]*checked=""/);
    // Outside a conversation: nothing to send to.
    expect(render(FormView, block("form", FORM))).toContain("Ce formulaire s&#x27;envoie depuis une conversation.");
    // Sent before (the same form): it says so, and can be filled in again.
    const sent = render(FormView, block("form", FORM), api({ latest: () => ({ of: "form", key: "brief", title: "", summary: "1", details: "", state: `f=${form.fingerprint}` }) }));
    expect(sent).toContain("Formulaire envoyé");
    expect(sent).toContain("Remplir à nouveau");
  });

  it("a calculator: its results for the starting values, in the person's language; errors in their line", () => {
    const html = render(CalculatorView, block("calculator", CALCULATOR));
    expect(html).toContain('value="3,5"');
    expect(html).toContain("0,002917");
    expect(html).toContain("447,12");
    expect(html).toContain("1\u202f461,76");
    expect(html).toContain("Formule invalide : « frais » n&#x27;est ni une entrée ni un résultat précédent");
    expect(html.match(/<output/g)).toHaveLength(4);
    const english = render(CalculatorView, block("calculator", CALCULATOR), null, "en");
    expect(english).toContain('value="3.5"');
    expect(english).toContain("1,461.76");
  });

  it("a timeline: an ordered list, ISO dates in the person's language with their machine form", () => {
    const html = render(TimelineView, block("timeline", TIMELINE));
    expect(html).toContain("<ol");
    expect(html).toContain('<time dateTime="2026-01-15"');
    expect(html).toContain("15 janv. 2026");
    expect(html).toContain("Mars 2026");
  });

  it("a comparison: a table with a caption and header cells, cards for a narrow column, best and recommended said", () => {
    const html = render(CompareView, block("compare", COMPARE));
    expect(html).toContain('<caption class="sr-only">Quel CRM ?</caption>');
    expect(html.match(/scope="col"/g)).toHaveLength(3);
    expect(html.match(/scope="row"/g)).toHaveLength(2);
    expect(html).toContain("Recommandé");
    expect(html).toContain("(meilleur)");
    expect(html).toContain('data-testid="compare-cards"');
    expect(html).toContain("Le meilleur rapport qualité-prix.");
  });

  it("a block the first load let through but its full check refuses shows as its code", () => {
    for (const [View, lang, data] of [
      [FormView, "form", { fields: [{ label: "Pièce jointe", type: "files" }] }],
      [CalculatorView, "calculator", { inputs: [{ name: "x", label: "X", value: "dix" }], results: [{ label: "R", formula: "x" }] }],
      [TimelineView, "timeline", { events: [{ title: "Sans date" }] }],
      [CompareView, "compare", { options: ["A", "B"], criteria: [{ label: "Prix", values: ["1 €"] }] }],
    ] as const) {
      expect(render(View, block(lang, data))).toBe("<pre>the code</pre>");
    }
  });

  it("text from the model is escaped, never markup", () => {
    const evil = '<img src=x onerror="alert(1)">';
    const html = [
      render(TimelineView, block("timeline", { title: evil, events: [{ date: evil.slice(0, 40), title: evil }] })),
      render(CompareView, block("compare", { title: evil, options: [evil.slice(0, 60), "B"], criteria: [{ label: evil, values: [evil, "x"] }] })),
      render(FormView, block("form", { title: evil, fields: [{ label: evil, type: "select", options: [evil] }] })),
      render(CalculatorView, block("calculator", { title: evil, inputs: [{ name: "a", label: evil }], results: [{ label: evil, formula: evil }] })),
    ].join("");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});

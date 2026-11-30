import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import ReactMarkdown from "react-markdown";
import { describe, expect, it } from "vitest";
import fr from "../../messages/fr.json";
import { fenceClosed } from "@/modules/conversations/blocks/fences";
import { DIAGRAM_LIMIT, readDiagram } from "@/modules/conversations/blocks/diagram";
import { FORMULA_LIMIT, MAY_HOLD_MATH, mathAsCode, mathSpans, normaliseMath, readFormula } from "@/modules/conversations/blocks/math";
import { exportForm, readBlock } from "@/modules/conversations/blocks/registry";
import { buildSystemPrompt, DIAGRAM_RULES } from "@/modules/conversations/system-prompt";
import { highlightCode } from "@/modules/conversations/ui/blocks/highlight";
import FormulaView, { formulaHtml, mathSupport } from "@/modules/conversations/ui/blocks/math-view";
import { Markdown } from "@/modules/conversations/ui/markdown";
import { renderAll } from "../helpers/render";
import { TooltipProvider } from "@/components/ui/tooltip";
import { markdownToBlocks } from "@/modules/exports/blocks";

/**
 * Diagrams, formulas and code highlighting (docs/CHAT_PARITY.md 15.1: CP-09, CP-07, CP-06). The validators and the
 * formula reader are pure; the renderers are checked here where they run without a browser (KaTeX, highlight.js);
 * Mermaid needs a browser and is covered by `e2e/answer-blocks.spec.ts`.
 */

const intl = { locale: "fr", messages: fr, timeZone: "Europe/Paris" } as ComponentProps<typeof NextIntlClientProvider>;
const html = (markdown: string) => renderToStaticMarkup(createElement(NextIntlClientProvider, intl, createElement(Markdown, {} as ComponentProps<typeof Markdown>, markdown)));

describe("diagrams: the ```mermaid validator", () => {
  it("knows each diagram by its first word, with its title when it gives one", () => {
    expect(readDiagram("flowchart LR\n  accTitle: Commandes\n  A --> B")).toEqual({ text: "flowchart LR\n  accTitle: Commandes\n  A --> B", kind: "flowchart", title: "Commandes" });
    expect(readDiagram("graph TD\nA-->B")?.kind).toBe("flowchart");
    expect(readDiagram("sequenceDiagram\n  A->>B: Bonjour")?.kind).toBe("sequence");
    expect(readDiagram("mindmap\n  root((Idées))")?.kind).toBe("mindmap");
    expect(readDiagram("gantt\n  title Planning\n  dateFormat YYYY-MM-DD")).toMatchObject({ kind: "gantt", title: "Planning" });
    expect(readDiagram("%% un commentaire\ntimeline\n  title Histoire")).toMatchObject({ kind: "timeline", title: "Histoire" });
  });

  it("removes what could change how Mermaid runs: directives and a front matter's settings (its title is kept)", () => {
    const directive = readDiagram('%%{init: {"securityLevel": "loose", "theme": "dark"}}%%\nflowchart TD\n  A --> B');
    expect(directive?.text).toBe("flowchart TD\n  A --> B");
    const front = readDiagram("---\ntitle: Ventes\nconfig:\n  securityLevel: loose\n  themeCSS: 'body { background: url(https://outside.example/x) }'\n---\nflowchart TD\n  A --> B");
    expect(front).toEqual({ text: "flowchart TD\n  A --> B", kind: "flowchart", title: "Ventes" });
    expect(readDiagram("flowchart TD\n  A --> B %%{init: {}}%%")?.text).not.toContain("init");
  });

  it("refuses an empty, unknown or oversized diagram: it stays code", () => {
    for (const text of ["", "   ", "%% seulement un commentaire", "bonjour\nA --> B", "<script>alert(1)</script>", `flowchart TD\n${"A-->B\n".repeat(DIAGRAM_LIMIT / 6)}`]) expect(readDiagram(text)).toBeNull();
    expect(readBlock("mermaid", "pas un diagramme")).toBeNull();
  });

  it("waits for its closing fence, exports as its source, and shows a placeholder (not the code) while it is drawn", async () => {
    expect(readBlock("mermaid", "flowchart TD\nA-->B", { closed: false })).toBeNull();
    const block = readBlock("mermaid", "flowchart TD\nA-->B\n", { closed: true })!;
    expect(exportForm(block)).toEqual({ as: "code", text: "flowchart TD\nA-->B" });
    // As our server sends it: the diagram's view (its code waited for), holding the drawing's place.
    const out = await renderAll(
      createElement(
        NextIntlClientProvider,
        { locale: "fr", messages: fr, timeZone: "Europe/Paris" } as ComponentProps<typeof NextIntlClientProvider>,
        createElement(TooltipProvider, null, createElement(Markdown, null, "```mermaid\nflowchart TD\n  A[Début] --> B[Fin]\n```")),
      ),
    );
    expect(out).toContain('role="status"');
    expect(out).toContain("motion-shimmer");
    expect(out).not.toContain("<pre");
    // Refused by the validator: code, plain.
    expect(html("```mermaid\nbonjour\n```")).toContain("<pre");
  });
});

describe("formulas: $$…$$, \\(…\\) and \\[…\\], never a single $", () => {
  it("finds formulas outside code only, and leaves amounts in dollars alone", () => {
    const text = [
      "Le prix passe de 15 $ à 20 $ et la marge est \\(m = \\frac{p-c}{p}\\).",
      "",
      "$$",
      "E = mc^2",
      "$$",
      "",
      "`$$pas une formule$$` et `\\(non plus\\)`",
      "",
      "```js",
      "const s = '$$code$$';",
      "```",
      "",
      "\\[ \\sum_i x_i \\]",
    ].join("\n");
    expect(mathSpans(text).map((s) => [s.tex, s.display])).toEqual([
      ["m = \\frac{p-c}{p}", false],
      ["E = mc^2", true],
      ["\\sum_i x_i", true],
    ]);
    expect(MAY_HOLD_MATH.test("Le prix est de 15 $.")).toBe(false);
    expect(mathSpans("Entre 10 $ et 20 $, ou 5$ à 6$.")).toEqual([]);
    // Not a formula across a blank line (two separate paragraphs).
    expect(mathSpans("$$ début\n\nfin $$")).toEqual([]);
  });

  it("gives remark-math one form: $$ inside a sentence, a $$ block on its own lines (kept inside its list item)", () => {
    expect(normaliseMath("Soit \\(x^2\\) et \\[y\\] ici.")).toBe("Soit $$x^2$$ et $$y$$ ici.");
    expect(normaliseMath("Voici :\n\\[ a + b \\]\nFin")).toBe("Voici :\n\n$$\na + b\n$$\n\nFin");
    expect(normaliseMath("- point\n  $$x = 1$$\n- suite")).toBe("- point\n\n  $$\n  x = 1\n  $$\n\n- suite");
    expect(normaliseMath("Rien ici : 15 $.")).toBe("Rien ici : 15 $.");
  });

  it("a display formula is closed like a fence; a formula's block is bounded", () => {
    const text = "$$\nx\n$$";
    expect(fenceClosed(text, 0, text.length)).toBe(true);
    expect(fenceClosed("$$\nx", 0, 4)).toBe(false);
    expect(readFormula("  x^2 ")).toEqual({ tex: "x^2" });
    expect(readFormula("")).toBeNull();
    expect(readFormula("x".repeat(FORMULA_LIMIT + 1))).toBeNull();
    expect(exportForm(readBlock("math", "x^2")!)).toEqual({ as: "code", text: "x^2" });
  });

  it("KaTeX draws them with MathML for screen readers and the LaTeX kept as the source; links and HTML commands are refused", () => {
    const inline = formulaHtml("a_1 + b_1", false);
    expect(inline).toContain("<math");
    expect(inline).toContain('<annotation encoding="application/x-tex">a_1 + b_1</annotation>');
    expect(inline).toContain('aria-hidden="true"');
    for (const tex of ["\\href{https://outside.example}{x}", "\\url{https://outside.example}", "\\htmlClass{x}{y}", "\\htmlStyle{color:red}{y}", "\\includegraphics{https://outside.example/a.png}"]) {
      const out = formulaHtml(tex, true);
      expect(out).not.toContain("href=");
      expect(out).not.toContain("<img");
      expect(out).not.toContain('class="x"');
    }
    // A formula KaTeX cannot read shows its source (no exception, nothing else on the page breaks).
    expect(formulaHtml("\\frac{", false)).toContain("\\frac{");
    expect(renderToStaticMarkup(FormulaView({ data: { tex: "x^2" }, children: null }))).toContain('class="katex-display"');
  });

  it("the maths reader draws inline formulas and leaves other code as it was", () => {
    const out = renderToStaticMarkup(
      createElement(ReactMarkdown, { remarkPlugins: [mathSupport.remarkPlugin], components: mathSupport.components }, mathSupport.normalise("Soit \\(x^2\\), `code` et 15 $.")),
    );
    expect(out).toContain('class="formula"');
    expect(out).toContain("<code>code</code>");
    expect(out).toContain("15 $");
  });

  it("the exports keep each formula as its LaTeX, in code", () => {
    expect(mathAsCode("Soit \\(a_1 + b_1\\) ici.")).toBe("Soit `a_1 + b_1` ici.");
    const blocks = markdownToBlocks("La marge \\(m = \\frac{p-c}{p}\\) :\n\n$$\nE = mc_2\n$$\n\nFin, 15 $.");
    expect(blocks).toEqual([
      { type: "paragraph", inlines: [{ text: "La marge " }, { text: "m = \\frac{p-c}{p}", code: true }, { text: " :" }] },
      { type: "code", text: "E = mc_2" },
      { type: "paragraph", inlines: [{ text: "Fin, 15 $." }] },
    ]);
  });
});

describe("code highlighting", () => {
  it("highlights a known language, escapes the code, and leaves an unknown one plain", () => {
    const out = highlightCode("ts", "const a: number = 1; // <b>x</b>")!;
    expect(out).toContain('<span class="hljs-keyword">const</span>');
    expect(out).toContain("&lt;b&gt;");
    expect(out).not.toContain("<b>");
    expect(highlightCode("python", "print('a')")).toContain("hljs-string");
    expect(highlightCode("klingon", "qapla'")).toBeNull();
    expect(highlightCode("js", "x".repeat(20_001))).toBeNull();
  });

  it("the page's first HTML shows the code plain (highlighting comes after, in idle time)", () => {
    const out = html("```ts\nconst a = 1;\n```");
    expect(out).toContain("<pre");
    expect(out).toContain("const a = 1;");
    expect(out).not.toContain("hljs-keyword");
  });
});

describe("the rules every model reads", () => {
  it("one short section, in the cached system prompt", () => {
    const prompt = buildSystemPrompt({ company: { name: "Atelier" }, user: { name: "Olivier" }, locale: "fr", today: "2026-11-29" });
    expect(prompt).toContain(DIAGRAM_RULES);
    expect(DIAGRAM_RULES.length).toBeLessThan(700);
    expect(DIAGRAM_RULES).toContain("`mermaid`");
    expect(DIAGRAM_RULES).toContain("never single `$`");
  });
});

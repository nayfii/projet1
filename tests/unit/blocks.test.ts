import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import fr from "../../messages/fr.json";
import { fenceClosed, fencesIn } from "@/modules/conversations/blocks/fences";
import { exportForm, isBlockLanguage, readBlock } from "@/modules/conversations/blocks/registry";
import { Markdown } from "@/modules/conversations/ui/markdown";
import { markdownToBlocks } from "@/modules/exports/blocks";

/**
 * The answer blocks' registry (docs/CHAT_PARITY.md 14.1, CP-01): one table read by the chat's Markdown, the
 * exports and the message parts. These tests pin what each block did before the registry (no behaviour change):
 * an unknown language stays code, a block drawn from its whole text waits for its closing fence, each
 * validator accepts its block and refuses anything else, and the exports take the same decisions.
 */

const CHART = JSON.stringify({ type: "bar", title: "Ventes", labels: ["T1", "T2"], series: [{ name: "CA", values: [10, 12] }] });
const fence = (lang: string, body: string, ticks = "```") => `${ticks}${lang}\n${body}\n${ticks}`;

/** The chat's Markdown, rendered on the server with the French messages (what the page's first HTML holds). */
const intl = { locale: "fr", messages: fr, timeZone: "Europe/Paris" } as ComponentProps<typeof NextIntlClientProvider>;
const html = (markdown: string) => renderToStaticMarkup(createElement(NextIntlClientProvider, intl, createElement(Markdown, {} as ComponentProps<typeof Markdown>, markdown)));

/** Every fenced block of a text, with whether the parser found its closing fence. */
function fences(markdown: string) {
  const tree = unified().use(remarkParse).parse(markdown) as { children: { type: string; lang?: string; position: { start: { offset: number }; end: { offset: number } } }[] };
  return tree.children.filter((n) => n.type === "code").map((n) => ({ lang: n.lang, closed: fenceClosed(markdown, n.position.start.offset, n.position.end.offset) }));
}

describe("answer blocks: one registry", () => {
  it("knows the languages drawn today, and only those", () => {
    for (const lang of ["chart", "hyperframes", "editplan", "artifact-document", "artifact-sheet", "artifact-slides", "artifact-code", "artifact-html", "copy-email", "copy-message", "copy-linkedin", "copy-prompt", "copy-text", "result", "mermaid", "math"]) {
      expect(isBlockLanguage(lang)).toBe(true);
    }
    for (const lang of ["", "js", "python", "html", "charts", "mermaid-js", "artifact-pdf", "copy-sms", "artifact-", null, undefined]) expect(isBlockLanguage(lang)).toBe(false);
    expect(readBlock("python", "print(1)")).toBeNull();
    expect(readBlock(null, CHART)).toBeNull();
  });

  it("chart: a valid spec is drawn, anything else stays code", () => {
    expect(readBlock("chart", `${CHART}\n`)).toMatchObject({ id: "chart", data: { type: "bar", labels: ["T1", "T2"] } });
    expect(readBlock("chart", '{"type":"pie","labels":["a"],"series":[{"name":"x","values":[1]}]}')).toBeNull();
    expect(readBlock("chart", '{"type":"bar","labels":["a","b"],"series":[{"name":"x","values":[1]}]}')).toBeNull();
    expect(readBlock("chart", CHART.slice(0, 30))).toBeNull();
  });

  it("artifacts, ready-to-send cards and compositions: read as written", () => {
    expect(readBlock("artifact-sheet", "id: budget\ntitle: Budget\n\n| A |\n|---|\n| 1 |\n", { info: 'title="x"' })).toEqual({
      id: "artifact",
      lang: "artifact-sheet",
      data: { kind: "sheet", raw: "id: budget\ntitle: Budget\n\n| A |\n|---|\n| 1 |", info: 'title="x"' },
    });
    expect(readBlock("copy-email", "Objet : Lancement\n\nBonjour,\n")).toEqual({ id: "copy", lang: "copy-email", data: { kind: "email", text: "Objet : Lancement\n\nBonjour," } });
    expect(readBlock("hyperframes", "<html></html>")).toMatchObject({ id: "hyperframes", data: { text: "<html></html>" } });
  });

  it("edit plan: a JSON object goes to its view (checked there with zod), anything else stays code", () => {
    expect(readBlock("editplan", '{"segments":[]}')).toMatchObject({ id: "editplan", data: { text: '{"segments":[]}' } });
    for (const text of ["", "[1]", "null", '{"segments":', "plan: 1"]) expect(readBlock("editplan", text)).toBeNull();
  });

  it("a block drawn from its whole text waits for its closing fence; a card that follows the text does not", () => {
    expect(readBlock("chart", CHART, { closed: false })).toBeNull();
    expect(readBlock("editplan", '{"segments":[]}', { closed: false })).toBeNull();
    expect(readBlock("artifact-document", "# Draft", { closed: false })?.id).toBe("artifact");
    expect(readBlock("copy-text", "Bonjour", { closed: false })?.id).toBe("copy");
    expect(readBlock("hyperframes", "<html>", { closed: false })?.id).toBe("hyperframes");
    // Unknown (no positions): drawn, as before the registry.
    expect(readBlock("chart", CHART)?.id).toBe("chart");
  });

  it("tells a closed fence from one still being written, from the parser's positions", () => {
    expect(fences(`Intro\n\n${fence("chart", CHART)}\n\nSuite`)).toEqual([{ lang: "chart", closed: true }]);
    expect(fences(`Intro\n\n\`\`\`chart\n${CHART}`)).toEqual([{ lang: "chart", closed: false }]);
    expect(fences("```chart\n")).toEqual([{ lang: "chart", closed: false }]);
    // Four backticks: an inner fence of three is content, not the end.
    expect(fences("````artifact-code\nid: x\n\n```py\nprint(1)\n```")).toEqual([{ lang: "artifact-code", closed: false }]);
    expect(fences("````artifact-code\nid: x\n\n```py\nprint(1)\n```\n````")).toEqual([{ lang: "artifact-code", closed: true }]);
    expect(fences("~~~chart\n{}\n~~~")).toEqual([{ lang: "chart", closed: true }]);
    expect(fences("> ```chart\n> {}\n> ```")).toEqual([]); // inside a quote: not a top-level fence here
    const quoted = "> ```chart\n> {}\n> ```";
    expect(fenceClosed(quoted, 2, quoted.length)).toBe(true);
    expect(fenceClosed(quoted, 2, quoted.length - 4)).toBe(false);
  });

  it("gives each block its export form", () => {
    expect(exportForm(readBlock("chart", CHART)!)).toEqual({ as: "table", title: "Ventes", header: ["", "CA"], rows: [["T1", "10"], ["T2", "12"]] });
    expect(exportForm(readBlock("artifact-document", "id: x\ntitle: Note\n\nCorps")!)).toEqual({ as: "markdown", title: "Note", body: "Corps" });
    expect(exportForm(readBlock("artifact-code", "id: x\nlang: py\n\nprint(1)")!)).toEqual({ as: "code", text: "print(1)" });
    expect(exportForm(readBlock("copy-email", "Objet : A")!)).toEqual({ as: "code", text: "Objet : A" });
    expect(exportForm(readBlock("editplan", "{}")!)).toEqual({ as: "code", text: "{}" });
  });
});

describe("one scanner for the fences of a message (artifacts and message parts, 14.2)", () => {
  it("finds each block with its language, info, inside and place; the inside of a block is never another block", () => {
    const text = `Intro\n${fence("chart", CHART)}\n\n\`\`\`\`markdown\n${fence("chart", "{}")}\n\`\`\`\`\nFin`;
    const found = fencesIn(text);
    expect(found.map((f) => [f.lang, f.closed])).toEqual([
      ["chart", true],
      ["markdown", true],
    ]);
    expect(text.slice(found[0].start, found[0].end)).toBe(fence("chart", CHART));
    expect(found[0].inner).toBe(CHART);
    expect(fencesIn("````artifact-document title=\"Plan\"\nx\n````")[0]).toMatchObject({ lang: "artifact-document", info: ' title="Plan"', inner: "x" });
  });

  it("stops at a block still being written: the rest of the text is inside it", () => {
    expect(fencesIn("a\n```chart\n{\n").map((f) => [f.lang, f.closed, f.inner])).toEqual([["chart", false, "{"]]);
    // "```chart" does not close a block: only a bare fence does, so the chart is part of the code.
    expect(fencesIn("```py\nprint(1)\n```chart\n{}\n```").map((f) => [f.lang, f.inner])).toEqual([["py", "print(1)\n```chart\n{}"]]);
    // Inline code is not a block (a backtick fence's info string holds no backtick).
    expect(fencesIn("```a``` b")).toEqual([]);
  });
});

describe("the exports read the same registry", () => {
  it("a chart becomes its table; a card, a composition, a plan and unknown code stay code", () => {
    const blocks = markdownToBlocks([fence("chart", CHART), fence("copy-email", "Objet : A"), fence("hyperframes", "<html></html>"), fence("python", "print(1)")].join("\n\n"));
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "table", "code", "code", "code"]);
    expect(blocks[1]).toEqual({ type: "table", header: ["", "CA"], rows: [["T1", "10"], ["T2", "12"]] });
  });

  it("an unclosed chart (an answer stopped while writing it) stays code", () => {
    expect(markdownToBlocks(`Voici\n\n\`\`\`chart\n${CHART}`).map((b) => b.type)).toEqual(["paragraph", "code"]);
  });
});

describe("the chat's Markdown draws each registered block, and code for the rest", () => {
  it("a chart, with its accessible name", () => {
    expect(html(fence("chart", CHART))).toContain('role="img" aria-label="Graphique : Ventes.');
  });

  it("an unknown language, an invalid chart and an unclosed chart stay a code block", () => {
    for (const markdown of [fence("python", "print(1)"), fence("chart", '{"type":"pie"}'), `\`\`\`chart\n${CHART}`]) {
      const out = html(markdown);
      expect(out).toContain("<pre");
      expect(out).not.toContain('role="img"');
    }
  });

  it("raw HTML in an answer is never rendered", () => {
    const out = html('Bonjour <img src="https://outside.example/x.png" onerror="alert(1)"> <script>alert(1)</script>');
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<script");
  });

  it("a ready-to-send card, an artifact card (folded outside a conversation), a folded composition", () => {
    expect(html(fence("copy-email", "Objet : Lancement\n\nBonjour,"))).toContain('data-testid="copy-block"');
    const artifact = html(fence("artifact-document", "id: facture\ntitle: Facture Martin\n\n# Facture", "````"));
    expect(artifact).toContain("Facture Martin");
    expect(artifact).toContain("<details");
    expect(html(fence("hyperframes", "<html></html>"))).toMatch(/<details[^>]*>.*<summary/);
  });

  it("an edit plan shows its code until its view is loaded", () => {
    const out = html(fence("editplan", '{"title":"Montage","segments":[]}'));
    expect(out).toContain("<pre");
    expect(out).toContain("Montage");
  });
});

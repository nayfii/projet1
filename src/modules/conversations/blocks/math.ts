import { fencesIn } from "./fences";

/**
 * Formulas in answers (docs/CHAT_PARITY.md CP-07, step 15.1), written in LaTeX between `$$…$$`, `\(…\)` or `\[…\]`,
 * drawn by KaTeX in the page, loaded on demand (`ui/blocks/math-view.tsx`). A single `$` is never maths: "15 $" and
 * "entre 10 $ et 20 $" stay text. Nothing inside code (a fenced block, an inline code span) is ever read as maths.
 *
 * Pure and light: the chat's first load only tests `MAY_HOLD_MATH`; the rest runs once the maths renderer is loaded,
 * and in the exports (where a formula becomes its LaTeX, as code).
 */

/** A quick look before anything else: most answers hold no formula. */
export const MAY_HOLD_MATH = /\$\$|\\\(|\\\[/;

/** The longest formula drawn (KaTeX runs on the main thread); a longer one stays code. */
export const FORMULA_LIMIT = 4_000;

/** A display formula's text, checked (```math blocks and `$$` on their own lines). */
export function readFormula(inner: string): { tex: string } | null {
  const tex = inner.trim();
  return tex && tex.length <= FORMULA_LIMIT ? { tex } : null;
}

export type MathSpan = {
  start: number;
  end: number;
  tex: string;
  /** Alone on its line(s): drawn on its own (otherwise inside the sentence). */
  display: boolean;
  /** What precedes it on its first line (indentation inside a list), kept when it is written again. */
  indent: string;
};

const NOT_A_BLANK_LINE = String.raw`(?:(?!\n[ \t]*\n)[\s\S])`;
const SPANS = new RegExp(String.raw`\$\$(${NOT_A_BLANK_LINE}+?)\$\$|\\\[(${NOT_A_BLANK_LINE}+?)\\\]|\\\(([^\n]+?)\\\)`, "g");
const INLINE_CODE = new RegExp(String.raw`(\`+)(?!\`)${NOT_A_BLANK_LINE}*?[^\`]\1(?!\`)`, "g");

/** The formulas of a Markdown text, outside code, in order. */
export function mathSpans(markdown: string): MathSpan[] {
  if (!MAY_HOLD_MATH.test(markdown)) return [];
  // Code is blanked out (same length, same line breaks) so positions stay those of the text.
  const blank = (text: string) => text.replace(/[^\n]/g, " ");
  let masked = markdown;
  for (const fence of fencesIn(markdown)) masked = masked.slice(0, fence.start) + blank(masked.slice(fence.start, fence.end)) + masked.slice(fence.end);
  masked = masked.replace(INLINE_CODE, blank);
  const spans: MathSpan[] = [];
  for (const m of masked.matchAll(SPANS)) {
    const start = m.index;
    const end = start + m[0].length;
    const original = markdown.slice(start, end);
    // Each delimiter is two characters: `$$`, `\[` / `\]`, `\(` / `\)`.
    const tex = original.slice(2, -2).trim();
    if (!tex) continue;
    const lineStart = markdown.lastIndexOf("\n", start - 1) + 1;
    const lineEnd = markdown.indexOf("\n", end);
    const before = markdown.slice(lineStart, start);
    const after = markdown.slice(end, lineEnd < 0 ? markdown.length : lineEnd);
    const alone = !before.trim() && !after.trim();
    // `\(…\)` stays inside its sentence; `$$…$$` and `\[…\]` are drawn on their own when nothing else is on their line.
    spans.push({ start, end, tex, display: m[3] === undefined && alone, indent: alone ? before : "" });
  }
  return spans;
}

function rewrite(markdown: string, write: (span: MathSpan) => string): string {
  const spans = mathSpans(markdown);
  if (!spans.length) return markdown;
  let out = "";
  let at = 0;
  for (const span of spans) {
    out += markdown.slice(at, span.display ? span.start - span.indent.length : span.start) + write(span);
    at = span.end;
  }
  return out + markdown.slice(at);
}

const indented = (indent: string, lines: string[]) => lines.map((line) => `${indent}${line}`).join("\n");

/**
 * The text as the maths renderer (remark-math, `singleDollarTextMath: false`) reads it: every formula between `$$`,
 * a display formula as a `$$` block on its own lines (`\[…\]` and a `$$…$$` line alone become one).
 */
export function normaliseMath(markdown: string): string {
  // A display formula gets blank lines around it: it ends the paragraph it was written in.
  return rewrite(markdown, (span) => (span.display ? `\n${indented(span.indent, ["$$", ...span.tex.split("\n"), "$$"])}\n` : `$$${span.tex.replace(/\s*\n\s*/g, " ")}$$`));
}

/** For the exports (Word, PDF): each formula as its LaTeX, in code — inline code in a sentence, a ```math block alone. */
export function mathAsCode(markdown: string): string {
  return rewrite(markdown, (span) => {
    if (span.display) {
      const fence = "`".repeat(Math.max(3, ...[...span.tex.matchAll(/`+/g)].map((m) => m[0].length + 1)));
      return `\n${indented(span.indent, [`${fence}math`, ...span.tex.split("\n"), fence])}\n`;
    }
    const tex = span.tex.replace(/\s*\n\s*/g, " ");
    const ticks = "`".repeat(Math.max(1, ...[...tex.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    const pad = tex.startsWith("`") || tex.endsWith("`") ? " " : "";
    return `${ticks}${pad}${tex}${pad}${ticks}`;
  });
}

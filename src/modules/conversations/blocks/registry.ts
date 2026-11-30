import { ARTIFACT_KINDS, readArtifact, type ArtifactKind } from "@/modules/artifacts/parse";
import { parseChartSpec, type ChartSpec } from "../chart-spec";
import { readDiagram, type Diagram } from "./diagram";
import { readFormula } from "./math";
import { flashcardsAsMarkdown, quizAsMarkdown, readFlashcards, readQuiz, type Flashcards, type Quiz } from "./study";
import { jsonBlock, type JsonBlock } from "./json";
import { readResult, resultForModel, RESULT_LANGUAGE, type BlockResult } from "./result";
import { PASSAGE_LANGUAGE, passageOfSelection, SELECTION_LANGUAGE } from "@/modules/artifacts/edit";

/**
 * Answer blocks (docs/CHAT_PARITY.md CP-01): the fenced blocks of a message that Cendr reads as something other
 * than code — a chart, an artifact card, a ready-to-send card, a Motion Design composition, a Video Editor plan,
 * a diagram and a display formula (15.1), a quiz and flashcards (15.2), a form, a calculator, a timeline and a
 * comparison (15.3), and a block's result posted by a person (`result.ts`, 14.2). ONE registry, read by the chat's Markdown
 * (`ui/blocks/answer-block.tsx`), the exports (`exports/blocks.ts`) and the message parts (`conversations/parts.ts`).
 * A new kind of block is one entry here (its fence languages, its validator, its export form) and one view in
 * `ui/blocks/answer-block.tsx`.
 *
 * Pure: no React, no zod. It runs in the chat's first load for every answer and on our server. Each entry's
 * reader is the block's validator, hand-written with bounds (like `chart-spec.ts`); when it says no, the block
 * stays shown as code. A heavy check (zod, a parser) belongs to the entry's view, loaded on demand: a form, a
 * calculator, a timeline and a comparison (15.3) are only seen to be JSON with their lists here (`jsonBlock`); their
 * full check (`form.ts`, `calculator.ts`, `timeline.ts`, `compare.ts`) runs in their view, which shows the code when
 * it says no, and in the exports our server builds (`ExportOptions.full`).
 */

export const COPY_KINDS = ["email", "message", "linkedin", "prompt", "text"] as const;
export type CopyKind = (typeof COPY_KINDS)[number];

/** What each kind of block holds once read. */
export type BlockData = {
  chart: ChartSpec;
  /** The block's inside (header lines and content) and its info string after the language (`title="…"`). */
  artifact: { kind: ArtifactKind; raw: string; info: string };
  copy: { kind: CopyKind; text: string };
  hyperframes: { text: string };
  /** A JSON object; the full plan is checked by its view (zod, loaded on demand). */
  editplan: { text: string };
  /** A Mermaid diagram (15.1): its text without configuration, its kind and title; Mermaid's own parse runs in the view. */
  mermaid: Diagram;
  /** A display formula (15.1): ```math, and `$$` blocks once the maths renderer reads the answer. */
  math: { tex: string };
  /** A quiz / QCM (15.2): questions, choices, the right ones; answered in the page, its result posted by the person. */
  quiz: Quiz;
  /** Flashcards (15.2): front and back; "known / to review" posted as a result. */
  flashcards: Flashcards;
  /** A form (15.3, `form.ts`): fields the person fills in; the filled form is posted as their message, and the AI continues. */
  form: JsonBlock;
  /** A calculator (15.3, `calculator.ts`): named inputs and formulas, computed in the page by our own parser (`arithmetic.ts`). */
  calculator: JsonBlock;
  /** A timeline (15.3, `timeline.ts`): dated events in order. */
  timeline: JsonBlock;
  /** A comparison (15.3, `compare.ts`): options on criteria, the best value and the recommended option marked. */
  compare: JsonBlock;
  /** What a person did with an interactive block (a quiz's score…), posted as their message. */
  result: BlockResult;
  /** A passage a person selected in an artifact to change (16.2), in their message (`artifacts/edit.ts`). */
  selection: { passage: string };
  /** The new passage a model wrote for that selection, put back into its artifact by our server (16.2). */
  passage: { text: string };
};
export type BlockId = keyof BlockData;
export type AnswerBlock = { [K in BlockId]: { id: K; lang: string; data: BlockData[K] } }[BlockId];

/** The blocks checked in full in their view and in our server's exports (15.3). */
export type FullyCheckedLater = "form" | "calculator" | "timeline" | "compare";

/**
 * What our server adds to the exports (`exports/server/blocks.ts`, 15.3): the export form of the blocks checked in
 * full later (a printable form, a calculator with its results, a timeline's list, a comparison's table; null when
 * the block does not read). In the page, where only the exports' table check runs (the download menu), their checks
 * stay out of the first load: they are code, and a comparison counts as a table (its cells come from our server; if
 * it does not read there, the download says there is no table).
 */
export type ExportOptions = { full?: { [K in FullyCheckedLater]?: (text: string) => ExportForm | null } };

/** How a block goes into the Word, PDF, Excel and CSV exports (`exports/blocks.ts`). */
export type ExportForm =
  | { as: "code"; text: string }
  /** A table (in Excel and CSV too), under its title, then its note (15.3). */
  | { as: "table"; title?: string; header: string[]; rows: string[][]; note?: string }
  /** Markdown read again by the exports, under `title` when it does not start with a heading. */
  | { as: "markdown"; title: string; body: string };

type Entry<K extends BlockId> = {
  /** The fence languages it takes, exactly (```chart, ````artifact-sheet…). */
  languages: readonly string[];
  /** The validator: the block's data, or null (the block stays code). `text` is the inside without its last newline. */
  read: (text: string, lang: string, info: string) => BlockData[K] | null;
  /**
   * While the block is still being written (its closing fence not there yet): "draw" shows it already (a card that
   * follows the text), "code" keeps the code until the block is closed — the rule for anything parsed or drawn
   * from its whole text.
   */
  whileWriting: "draw" | "code";
  /** Its form in the exports. */
  exported: (data: BlockData[K], options: ExportOptions) => ExportForm;
};

const asCode = ({ text }: { text: string }): ExportForm => ({ as: "code", text });
/** A block checked in full later: our server's export form, or what stands for it in the page. */
const fullOr =
  (id: FullyCheckedLater, inPage: (data: JsonBlock) => ExportForm = asCode) =>
  (data: JsonBlock, options: ExportOptions): ExportForm =>
    options.full ? (options.full[id]?.(data.text) ?? asCode(data)) : inPage(data);

const ENTRIES: { [K in BlockId]: Entry<K> } = {
  chart: {
    languages: ["chart"],
    read: (text) => parseChartSpec(text),
    whileWriting: "code",
    // A chart becomes the table of its data.
    exported: (spec) => ({
      as: "table",
      ...(spec.title ? { title: spec.title } : {}),
      header: ["", ...spec.series.map((s) => s.name)],
      rows: spec.labels.map((label, i) => [label, ...spec.series.map((s) => String(s.values[i]))]),
    }),
  },
  artifact: {
    languages: ARTIFACT_KINDS.map((kind) => `artifact-${kind}`),
    read: (text, lang, info) => ({ kind: lang.slice("artifact-".length) as ArtifactKind, raw: text, info }),
    // The card says "being written" until the block is finished (`artifacts/ui/artifact-card.tsx`).
    whileWriting: "draw",
    // Its content, as the artifact's own export reads it; code and an HTML page as their source.
    exported: ({ kind, raw, info }) => {
      const artifact = readArtifact(kind, raw, info);
      return kind === "code" || kind === "html" ? { as: "code", text: artifact.body } : { as: "markdown", title: artifact.title, body: artifact.body };
    },
  },
  copy: {
    languages: COPY_KINDS.map((kind) => `copy-${kind}`),
    read: (text, lang) => ({ kind: lang.slice("copy-".length) as CopyKind, text }),
    // The card follows the text until the person edits it.
    whileWriting: "draw",
    exported: asCode,
  },
  hyperframes: {
    languages: ["hyperframes"],
    read: (text) => ({ text }),
    // Folded under the answer from its first line: the preview is the render panel's (`render/ui/render-panel.tsx`).
    whileWriting: "draw",
    exported: asCode,
  },
  editplan: {
    languages: ["editplan"],
    read: (text) => (isJsonObject(text) ? { text } : null),
    whileWriting: "code",
    exported: asCode,
  },
  mermaid: {
    languages: ["mermaid"],
    read: (text) => readDiagram(text),
    // Drawn from its whole text, once the answer is written (heavy: in idle time, `ui/blocks/diagram-view.tsx`).
    whileWriting: "code",
    // A diagram exports as its source (Word and PDF draw no diagram).
    exported: (diagram) => ({ as: "code", text: diagram.text }),
  },
  math: {
    languages: ["math"],
    read: (text) => readFormula(text),
    whileWriting: "code",
    // A formula exports as its LaTeX.
    exported: ({ tex }) => ({ as: "code", text: tex }),
  },
  quiz: {
    languages: ["quiz"],
    read: (text) => readQuiz(text),
    whileWriting: "code",
    // In a document: the questions and choices, the right ones marked.
    exported: (quiz) => ({ as: "markdown", title: quiz.title || "Quiz", body: quizAsMarkdown(quiz) }),
  },
  flashcards: {
    languages: ["flashcards"],
    read: (text) => readFlashcards(text),
    whileWriting: "code",
    exported: (cards) => ({ as: "markdown", title: cards.title || "Flashcards", body: flashcardsAsMarkdown(cards) }),
  },
  // A printable form; a calculator's inputs and results (computed); a timeline's list — built by our server.
  form: { languages: ["form"], read: (text) => jsonBlock(text, ["fields"]), whileWriting: "code", exported: fullOr("form") },
  calculator: { languages: ["calculator"], read: (text) => jsonBlock(text, ["inputs", "results"]), whileWriting: "code", exported: fullOr("calculator") },
  timeline: { languages: ["timeline"], read: (text) => jsonBlock(text, ["events"]), whileWriting: "code", exported: fullOr("timeline") },
  // A comparison's table, its note after it (in Excel and CSV too).
  compare: {
    languages: ["compare"],
    read: (text) => jsonBlock(text, ["options", "criteria"]),
    whileWriting: "code",
    exported: fullOr("compare", () => ({ as: "table", header: [], rows: [] })),
  },
  result: {
    languages: [RESULT_LANGUAGE],
    read: (text) => readResult(text),
    whileWriting: "code",
    // Not expected in an answer (a person posts it); exported as what a model reads of it.
    exported: (result) => ({ as: "code", text: resultForModel(result) }),
  },
  selection: {
    languages: [SELECTION_LANGUAGE],
    // Lenient: the passage is what follows the header lines (Hide may have masked those in what a model reads).
    read: (text) => ({ passage: passageOfSelection(text) }),
    whileWriting: "code",
    exported: ({ passage }) => ({ as: "code", text: passage }),
  },
  passage: {
    languages: [PASSAGE_LANGUAGE],
    read: (text) => ({ text }),
    // A card that follows the text; once the answer is finished our server writes the artifact in full instead.
    whileWriting: "draw",
    exported: ({ text }) => ({ as: "code", text }),
  },
};

const BY_LANGUAGE = new Map<string, BlockId>(
  (Object.keys(ENTRIES) as BlockId[]).flatMap((id) => ENTRIES[id].languages.map((lang) => [lang, id] as const)),
);

/** Whether this fence language is a registered block (anything else is code). */
export const isBlockLanguage = (lang: string | null | undefined): boolean => Boolean(lang && BY_LANGUAGE.has(lang));

/**
 * The block a fence holds, or null: an unknown language, a block its validator refuses, or one still being
 * written whose entry waits for its end (`closed: false`). `text` is the fence's inside; one final newline is
 * ignored (the Markdown renderer adds it, the parser of the exports does not).
 */
export function readBlock(lang: string | null | undefined, text: string, options: { closed?: boolean; info?: string } = {}): AnswerBlock | null {
  const id = lang ? BY_LANGUAGE.get(lang) : undefined;
  if (!id) return null;
  const entry = ENTRIES[id] as Entry<BlockId>;
  if (options.closed === false && entry.whileWriting === "code") return null;
  const data = entry.read(text.replace(/\n$/, ""), lang!, options.info ?? "");
  return data === null ? null : ({ id, lang: lang!, data } as AnswerBlock);
}

/** A block's form in the exports. */
export function exportForm(block: AnswerBlock, options: ExportOptions = {}): ExportForm {
  return (ENTRIES[block.id] as Entry<BlockId>).exported(block.data as never, options);
}

/** Languages whose block exports as a table (a quick look for "is there a table to export?"). */
export const TABLE_LANGUAGES = ["chart", "compare"] as const;

function isJsonObject(text: string): boolean {
  if (!/^\s*\{/.test(text)) return false;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

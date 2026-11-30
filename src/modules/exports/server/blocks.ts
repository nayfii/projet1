import "server-only";
import { compileCalculator, runCalculator, type EvalError, type FormulaError } from "@/modules/conversations/blocks/arithmetic";
import { calculatorAsMarkdown, readCalculator, type Calculator } from "@/modules/conversations/blocks/calculator";
import { compareTable, readCompare } from "@/modules/conversations/blocks/compare";
import { formAsMarkdown, readForm } from "@/modules/conversations/blocks/form";
import type { ExportOptions } from "@/modules/conversations/blocks/registry";
import { readTimeline, timelineAsMarkdown } from "@/modules/conversations/blocks/timeline";
import { markdownToBlocks, type Block } from "../blocks";

/**
 * The blocks of a file built on our server (Word, PDF, Excel, CSV, PowerPoint, a document's page): those of
 * `markdownToBlocks`, with the blocks of answers whose full check stays out of the page's first load (CHAT_PARITY
 * 15.3): a form as a printable form, a timeline as its list, a comparison as its table and note, a calculator as its
 * inputs and its results for their starting values — computed by the calculators' own parser, an error written as a
 * spreadsheet writes it.
 */

const SPREADSHEET_ERROR: Record<EvalError | FormulaError["error"], string> = {
  divide: "#DIV/0!",
  invalid: "#NUM!",
  overflow: "#NUM!",
  input: "#VALUE!",
  depends: "#REF!",
  unknown: "#NAME?",
  arguments: "#N/A",
  syntax: "#ERROR!",
  length: "#ERROR!",
  depth: "#ERROR!",
};

/** A calculator's results for the values its inputs start with. */
export function calculateDefaults(calculator: Calculator): (number | string)[] {
  return runCalculator(
    calculator,
    compileCalculator(calculator),
    calculator.inputs.map((input) => input.value),
  ).map((outcome) => ("value" in outcome ? outcome.value : SPREADSHEET_ERROR[outcome.error]));
}

const FULL: ExportOptions = {
  full: {
    form: (text) => {
      const form = readForm(text);
      return form && { as: "markdown", title: form.title, body: formAsMarkdown(form) };
    },
    calculator: (text) => {
      const calculator = readCalculator(text);
      return calculator && { as: "markdown", title: calculator.title, body: calculatorAsMarkdown(calculator, calculateDefaults(calculator)) };
    },
    timeline: (text) => {
      const timeline = readTimeline(text);
      return timeline && { as: "markdown", title: timeline.title, body: timelineAsMarkdown(timeline) };
    },
    compare: (text) => {
      const comparison = readCompare(text);
      return comparison && { as: "table", title: comparison.title, ...compareTable(comparison), note: comparison.note };
    },
  },
};

export function fileBlocks(markdown: string): Block[] {
  return markdownToBlocks(markdown, FULL);
}

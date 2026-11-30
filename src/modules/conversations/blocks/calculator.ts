import { fingerprint, isObject, list, parseJsonBlock, text } from "./json";

/**
 * Calculators in answers (docs/CHAT_PARITY.md CP-14, step 15.3): a ```calculator block holding JSON — named numeric
 * inputs and results computed from them —, checked here by hand with bounds (pure and light: the chat's first load
 * reads every answer's blocks).
 *
 *     ```calculator
 *     {"title": "Mensualité d'un prêt", "inputs": [
 *       {"name": "capital", "label": "Capital (€)", "value": 20000},
 *       {"name": "taux", "label": "Taux annuel (%)", "value": 3.5},
 *       {"name": "mois", "label": "Durée (mois)", "value": 48}
 *     ], "results": [
 *       {"name": "t", "label": "Taux mensuel", "formula": "taux% / 12"},
 *       {"name": "mensualite", "label": "Mensualité (€)", "formula": "round(capital * t / (1 - (1 + t) ^ -mois), 2)"}
 *     ]}
 *     ```
 *
 * The formulas are read by our own small arithmetic parser (`arithmetic.ts`, never `eval`), in the page once the
 * block's view is loaded and on our server for the exports: a formula that does not read, or names anything but the
 * inputs and the results before it, shows its error in its own line. Names are compared without case.
 */

export const CALCULATOR_LIMITS = { inputs: 12, results: 12, title: 120, label: 80, formula: 300 } as const;
/** A name: a letter or "_" first, then letters, digits or "_", 32 characters at most. */
export const CALCULATOR_NAME = /^[\p{L}_][\p{L}\p{N}_]{0,31}$/u;
/** The parser's functions: no input or result may take their names. */
export const CALCULATOR_FUNCTIONS = ["min", "max", "round", "if"] as const;

export type CalculatorInput = { name: string; label: string; value: number };
export type CalculatorResult = { name: string | null; label: string; formula: string };
export type Calculator = { title: string; inputs: CalculatorInput[]; results: CalculatorResult[]; fingerprint: string };

/** A ```calculator block's inside, checked (null: it stays code). */
export function readCalculator(inner: string): Calculator | null {
  const value = parseJsonBlock(inner);
  const inputs = value && list(value.inputs, CALCULATOR_LIMITS.inputs);
  const results = value && list(value.results, CALCULATOR_LIMITS.results);
  const title = value && text(value.title, CALCULATOR_LIMITS.title, false);
  if (!inputs || !results || title == null) return null;
  const names = new Set<string>(CALCULATOR_FUNCTIONS);
  // A name, once: a new one (null when it is not one or is taken); results may go without.
  const named = (item: Record<string, unknown>, optional: boolean): string | null | false => {
    if (optional && item.name == null) return null;
    if (typeof item.name !== "string" || !CALCULATOR_NAME.test(item.name) || names.has(item.name.toLowerCase())) return false;
    names.add(item.name.toLowerCase());
    return item.name;
  };
  const calculator: Calculator = { title, inputs: [], results: [], fingerprint: fingerprint(inner.trim()) };
  for (const item of inputs) {
    const name = isObject(item) && named(item, false);
    const label = name && text(item.label, CALCULATOR_LIMITS.label);
    const start = name ? (item.value ?? 0) : null;
    if (!name || !label || typeof start !== "number" || !Number.isFinite(start)) return null;
    calculator.inputs.push({ name, label, value: start });
  }
  for (const item of results) {
    if (!isObject(item)) return null;
    const name = named(item, true);
    const label = name !== false && text(item.label, CALCULATOR_LIMITS.label);
    const formula = label && text(item.formula, CALCULATOR_LIMITS.formula);
    if (name === false || !label || !formula) return null;
    calculator.results.push({ name, label, formula });
  }
  return calculator;
}

/**
 * A calculator in the Word and PDF exports: its inputs with their values, then each result with its formula and,
 * when our server computed them (`exports/server/blocks.ts`), what it came to for those inputs (a number, or an
 * error written as a spreadsheet would: #DIV/0!…).
 */
export function calculatorAsMarkdown(calculator: Calculator, outcomes?: readonly (number | string)[]): string {
  const number = (n: number) => String(Math.round(n * 1e6) / 1e6);
  return [
    ...calculator.inputs.map((i) => `- ${i.label} = ${number(i.value)}`),
    ...calculator.results.map((r, i) => {
      const outcome = outcomes?.[i];
      return `- **${r.label}${outcome === undefined ? "" : ` = ${typeof outcome === "number" ? number(outcome) : outcome}`}** — \`${r.formula.replace(/`/g, "")}\``;
    }),
  ].join("\n");
}

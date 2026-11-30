/**
 * Numbers as people type them in a block of an answer (a calculator's inputs, a form's number fields: step 15.3),
 * in French or English writing. Pure and tiny: shared by those views without the calculator's parser.
 */

/** A number as people type it: "1 200,50", "1,5", "1,200.5", "-3" ("12 %" is not one): null when it is not a number. */
export function readNumber(typed: string): number | null {
  const compact = typed.replace(/[\s']/g, "");
  const decimal = /^[-+]?\d*,\d+$/.test(compact) ? compact.replace(",", ".") : compact.replace(/,(?=\d{3}(?:\D|$))/g, "");
  if (!/^[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(decimal)) return null;
  const value = Number(decimal);
  return Number.isFinite(value) ? value : null;
}

import { isObject, list, parseJsonBlock, text } from "./json";

/**
 * Comparisons in answers (docs/CHAT_PARITY.md CP-15, step 15.3): a ```compare block holding JSON — options compared
 * on criteria, the best value of a criterion and the recommended option optionally marked —, checked here by hand
 * with bounds (pure and light: the chat's first load reads every answer's blocks).
 *
 *     ```compare
 *     {"title": "Quel CRM ?", "options": ["HubSpot", "Pipedrive", "Zoho"], "criteria": [
 *       {"label": "Prix par mois", "values": ["45 €", "14 €", "20 €"], "best": 1},
 *       {"label": "Prise en main", "values": ["Très simple", "Simple", "Moyenne"], "best": 0}
 *     ], "recommended": 1, "note": "Le meilleur rapport qualité-prix pour 8 personnes."}
 *     ```
 *
 * Drawn as a table, as cards on a narrow column; exported as a table (Word, PDF, Excel, CSV).
 */

export const COMPARE_LIMITS = { options: 6, criteria: 20, title: 120, option: 60, label: 80, value: 160, note: 300 } as const;

export type Criterion = { label: string; values: string[]; best: number | null };
export type Comparison = { title: string; options: string[]; criteria: Criterion[]; recommended: number | null; note: string };

/** A ```compare block's inside, checked (null: it stays code). */
export function readCompare(inner: string): Comparison | null {
  const value = parseJsonBlock(inner);
  if (!value) return null;
  const { options: most, criteria: rows, title: titleMax, option, label: labelMax, value: valueMax, note: noteMax } = COMPARE_LIMITS;
  const options = list(value.options, most, 2)?.map((o) => text(o, option));
  const title = text(value.title, titleMax, false);
  const note = text(value.note, noteMax, false);
  const items = list(value.criteria, rows);
  if (!options || !items || title === null || note === null || options.includes(null) || new Set(options).size < options.length) return null;
  // An option's place, or null when not given; -1 when it is not one.
  const at = (n: unknown) => (n == null ? null : Number.isInteger(n) && (n as number) >= 0 && (n as number) < options.length ? (n as number) : -1);
  const criteria = items.map((entry) => {
    const item = isObject(entry) ? entry : {};
    const label = text(item.label, labelMax);
    const values = label && Array.isArray(item.values) && item.values.length === options.length ? item.values.map((v: unknown) => text(typeof v === "number" ? String(v) : v, valueMax, false)) : [null];
    const best = label ? at(item.best) : -1;
    return values.includes(null) || best === -1 ? null : { label: label as string, values: values as string[], best };
  });
  const recommended = at(value.recommended);
  return recommended === -1 || criteria.includes(null) ? null : { title, options: options as string[], criteria: criteria as Criterion[], recommended, note };
}

/** A comparison in the exports: its table (★ the recommended option, ✓ the best value of a criterion). */
export const compareTable = ({ options, criteria, recommended }: Comparison) => ({
  header: ["", ...options.map((o, i) => (i === recommended ? `${o} ★` : o))],
  rows: criteria.map((c) => [c.label, ...c.values.map((v, i) => (i === c.best ? `${v} ✓` : v))]),
});

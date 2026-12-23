/**
 * How two pieces of memory are compared (deterministic, no model): shared by the learning's write rules
 * (`learning.ts`), the maintenance's duplicate and contradiction flags (`maintenance-rules.ts`) and the
 * rerank (`rerank.ts`), so the same two facts are judged the same way everywhere.
 */

export type ComparableAttributes = { amount?: number; date?: string; due?: string; person?: string; role?: string; done?: boolean };

/** Lowercase, accents removed. */
export const fold = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Every number in the text, written without spaces or separators ("15 000 €" → "15000"). */
export function numbersIn(text: string): string[] {
  return [...fold(text).matchAll(/\d[\d\s.,  ]*\d|\d/g)].map((m) => m[0].replace(/[\s.,  ]/g, "")).filter((n) => n.length > 0);
}

const SCALE: Record<string, number> = { k: 1e3, mille: 1e3, thousand: 1e3, m: 1e6, million: 1e6, millions: 1e6, milliard: 1e9, milliards: 1e9, billion: 1e9 };

/**
 * The numbers a text states, as values: "48 000,00 €", "48.000" and "48 k€" are all 48000; a date gives its parts
 * (12/03/2027 → 12, 3, 2027). Unlike `numbersIn`, 2 and 52 000 have nothing in common.
 */
export function valuesIn(text: string): Set<number> {
  const out = new Set<number>();
  const plain = fold(text).replace(/(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})(?!\d)/g, (_, a: string, b: string, c: string) => (out.add(Number(a)), out.add(Number(b)), out.add(Number(c)), " "));
  for (const m of plain.matchAll(/(\d[\d\s.,]*\d|\d)(?:\s?(k(?![a-z])|m(?=\s?(?:€|eur|\$))|(?:mille|thousand|millions?|milliards?|billion)(?![a-z])))?/g)) {
    const digits = m[1].replace(/\s/g, "").replace(/[.,](?=\d{3}(?:\D|$))/g, "").replace(",", ".");
    const value = Number(digits);
    if (!Number.isFinite(value)) for (const part of m[1].split(/[^\d]+/)) out.add(Number(part));
    else out.add(Math.round(value * (m[2] ? SCALE[m[2]] : 1) * 100) / 100);
  }
  return out;
}

const MONTHS = ["janvier|january", "fevrier|february", "mars|march(?=\\s+\\d)|(?<=\\d\\s)march", "avril|april", "mai|may(?=\\s+\\d)|(?<=\\d\\s)may", "juin|june", "juillet|july", "aout|august", "septembre|september", "octobre|october", "novembre|november", "decembre|december"].map((m) => new RegExp(`\\b(?:${m})\\b`));
const DAYS = ["lundis?|mondays?", "mardis?|tuesdays?", "mercredis?|wednesdays?", "jeudis?|thursdays?", "vendredis?|fridays?", "samedis?|saturdays?", "dimanches?|sundays?"].map((d) => new RegExp(`\\b(?:${d})\\b`));

/** What a text states exactly, to compare: its figures, its months as their number ("12 mars" → 12, 3), its days of the week. */
export function statedIn(text: string): Set<string> {
  const plain = fold(text);
  return new Set([
    ...[...valuesIn(text)].map(String),
    ...MONTHS.flatMap((m, i) => (m.test(plain) ? [String(i + 1)] : [])),
    ...DAYS.flatMap((d, i) => (d.test(plain) ? [`day${i + 1}`] : [])),
  ]);
}

/** Words of three letters or more, numbers left out (they are compared on their own). */
export const wordsOf = (s: string) => new Set(fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !/^\d+$/.test(w)));

/** Share of words in common, over the longer of the two (0 to 1). */
export function wordSimilarity(a: string, b: string): number {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (x.size === 0 || y.size === 0) return 0;
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  return common / Math.max(x.size, y.size);
}

/** "N'oublie pas que…" asks to remember; "52 000 et pas 48 000" corrects: neither turns the sentence around. */
const NOT_A_NEGATION = /\bn['’]oubli\w* (?:pas|jamais)\b|\bne (?:pas|jamais) oublier\b|\b(?:do not|don['’]?t|never) forget\b|(?:,|\bet|\band|\bmais|\bbut)\s*(?:non|pas|not)\b[^.;,!?]*/g;
const NEGATION = /\b(?:ne|pas|jamais|aucune?|non|sans|ni|rien|not|no|never|none|without|cannot|neither|nor)\b|\bn['’]|n['’]t\b/;

/** Whether the text says no ("ne veut plus", "sans", "never"): the same words with and without it are opposites. */
export const negated = (text: string) => NEGATION.test(fold(text).replace(NOT_A_NEGATION, " "));

/** One says the contrary of the other: never a repeat, whatever the words in common. */
export const opposite = (a: string, b: string) => negated(a) !== negated(b);

const EMPTY_WORDS = new Set(
  "les des une aux dans pour avec sur sous par plus moins que qui quoi dont est sont sera etait ete ont avoir etre fait faire cette ces cet son ses leur leurs nos notre nous vous votre vos ils elles elle lui client clients entreprise societe tres bien aussi mais the and for with has have are was were will this that their our your you they its from not but client's company very also".split(" "),
);

/** The words that carry the meaning: three letters or more in any alphabet, little words and figures left out. */
export const meaningfulWords = (s: string) => [...new Set(fold(s).split(/[^\p{L}\p{N}]+/u))].filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !EMPTY_WORDS.has(w));

export const sameNumbers = (a: string, b: string) => numbersIn(a).sort().join("|") === numbersIn(b).sort().join("|");

const VALUE_KEYS = ["amount", "date", "due", "person"] as const;
/** Values that settle what a fact says. A person alone does not: "Nathalie est directrice" and "Nathalie est partie". */
const SETTLING_KEYS = ["amount", "date", "due"] as const;

/** Both carry a value (amount, date, person) and the values differ: a change, not a repeat. */
export function valuesDiffer(a: ComparableAttributes, b: ComparableAttributes): boolean {
  return VALUE_KEYS.some((k) => a[k] !== undefined && b[k] !== undefined && String(a[k]).toLowerCase() !== String(b[k]).toLowerCase());
}

/** Every value either carries is the same in the other, and one of them settles what is said (an amount or a date). */
export function sameValues(a: ComparableAttributes, b: ComparableAttributes): boolean {
  const keys = VALUE_KEYS.filter((k) => a[k] !== undefined || b[k] !== undefined);
  return SETTLING_KEYS.some((k) => a[k] !== undefined) && keys.every((k) => String(a[k] ?? "").toLowerCase() === String(b[k] ?? "").toLowerCase());
}

/**
 * The family of a subject key: its type and first word ("decision:hosting_provider" → "decision:hosting",
 * "budget_annuel" → "budget"). Two keys of one family name the same kind of subject.
 */
export function keyFamily(key: string): string {
  const [type, rest] = key.includes(":") ? [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)] : ["", key];
  const first = rest.split("_").find((w) => w.length > 0) ?? rest;
  return type ? `${type}:${first}` : first;
}

import { fold, numbersIn, opposite, sameNumbers, sameValues, valuesDiffer, wordSimilarity, type ComparableAttributes } from "./compare";

/**
 * Our maintenance compares each changed entry with its closest current neighbours in the same memory
 * (SQL `memory_flag_candidates`) and decides, with the learning's own comparisons (`compare.ts`), whether
 * the pair is a duplicate, a contradiction, or simply two related entries. A flagged pair goes to a person
 * who may write the memory (keep one, or keep both), except two entries that say exactly the same thing: those
 * Conscience puts together itself (`identical`, founder's request of 2026-12-23: it looks after the memory and
 * asks only what deserves a decision). Nothing is lost: the other one stays as history.
 */

export type PairEntry = { id: string; kind: string; key: string | null; title: string; content: string; attributes: ComparableAttributes };

export type PairVerdict = { kind: "duplicate"; reason: "same_content" } | { kind: "contradiction"; reason: "same_subject" | "similar_values" } | null;

/** Close enough in words to be about the same thing. */
const SAME_TOPIC_WORDS = 0.6;
/** Without numbers or values to compare, only a near-identical text is called a duplicate. */
const SAME_TEXT_WORDS = 0.85;
/** Close enough in meaning (embeddings) to count as the same text, when the numbers agree. */
const SAME_MEANING = 0.95;

const attributesOf = (e: PairEntry): ComparableAttributes => {
  const a = e.attributes ?? {};
  return {
    ...(typeof a.amount === "number" ? { amount: a.amount } : {}),
    ...(typeof a.date === "string" ? { date: a.date } : {}),
    ...(typeof a.due === "string" ? { due: a.due } : {}),
    ...(typeof a.person === "string" ? { person: a.person } : {}),
  };
};

/**
 * `similarity`: how close the two are by meaning (cosine of their vectors) or, when either has no vector,
 * by trigrams (0 to 1), as measured by the database.
 */
export function classifyPair(a: PairEntry, b: PairEntry, similarity: number): PairVerdict {
  const textA = `${a.title} ${a.content}`;
  const textB = `${b.title} ${b.content}`;
  const words = wordSimilarity(textA, textB);
  const [va, vb] = [attributesOf(a), attributesOf(b)];
  const hasValues = numbersIn(a.content).length > 0 || numbersIn(b.content).length > 0 || Object.keys(va).length > 0 || Object.keys(vb).length > 0;
  // The same words, one of them saying no: they contradict each other, however close.
  if (opposite(a.content, b.content) && a.kind === b.kind && (words >= SAME_TEXT_WORDS || (a.key !== null && a.key === b.key))) {
    return { kind: "contradiction", reason: a.key !== null && a.key === b.key ? "same_subject" : "similar_values" };
  }
  const agree = sameValues(va, vb) || (!valuesDiffer(va, vb) && sameNumbers(a.content, b.content));

  // One subject, two current values: a contradiction unless they say the same thing.
  if (a.key && a.key === b.key) {
    const same = agree && (hasValues ? words >= SAME_TOPIC_WORDS || similarity >= SAME_MEANING : words >= SAME_TEXT_WORDS);
    return same ? { kind: "duplicate", reason: "same_content" } : { kind: "contradiction", reason: "same_subject" };
  }
  if (!hasValues) return words >= SAME_TEXT_WORDS ? { kind: "duplicate", reason: "same_content" } : null;
  if (agree && (words >= SAME_TOPIC_WORDS || similarity >= SAME_MEANING)) return { kind: "duplicate", reason: "same_content" };
  // Close entries of one kind whose values differ ("budget 48 000 €" and "budget 52 000 €").
  const bothValued = (numbersIn(a.content).length > 0 && numbersIn(b.content).length > 0) || valuesDiffer(va, vb);
  if (a.kind === b.kind && a.kind !== "contact" && bothValued && !agree && words >= SAME_TOPIC_WORDS) {
    return { kind: "contradiction", reason: "similar_values" };
  }
  return null;
}

/** The text without its case, accents, punctuation and spacing. */
const plain = (s: string) => fold(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * Two entries that say exactly the same thing, word for word (case, accents, punctuation aside), title included, of one
 * kind, one subject and with the same values: putting them together loses nothing, so nobody has to be asked. One word
 * apart is not identical, nor is one address filed as "livraison" and as "facturation".
 */
export function identical(a: PairEntry, b: PairEntry): boolean {
  const text = plain(a.content);
  if (!text || text !== plain(b.content) || plain(a.title) !== plain(b.title) || a.kind !== b.kind) return false;
  if (a.key && b.key && a.key !== b.key) return false;
  return !valuesDiffer(attributesOf(a), attributesOf(b)) && Boolean(a.attributes?.done) === Boolean(b.attributes?.done);
}

/** A pair in the order the database stores it (entry_a < entry_b). */
export function orderedPair(x: string, y: string): [string, string] {
  return x < y ? [x, y] : [y, x];
}

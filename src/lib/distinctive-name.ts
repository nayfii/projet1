/** Lowercase, accents removed. */
const fold = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** First words that name a kind of company, a title or an article, not one company. */
const GENERIC = new Set(
  "sarl sasu eurl selarl scop scea gmbh cabinet maison atelier ateliers studio groupe group garage boulangerie restaurant societe agence agency company hotel ecole club association pharmacie client clients projet project equipe team entreprise etablissements transports transport services service conseil consulting solutions digital france paris europe international nouvelle nouveau grand grande petit petite saint sainte monsieur madame docteur les des the test demo".split(" "),
);

/**
 * The word people say for a name: "Atlas" for "Atlas Conseil", "Lefèvre" for "Cabinet Lefèvre". The first word of four
 * letters or more that is not a generic one, as written; null when the name is that word alone, or has none.
 */
export function distinctiveWord(name: string): string | null {
  const words = name.trim().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length < 2) return null;
  return words.find((w) => w.length >= 4 && !/^\d+$/.test(w) && !GENERIC.has(fold(w))) ?? null;
}

/** The distinctive word of each name, only when no other name of the list has the same (else nobody knows who is meant). */
export function distinctiveWords(names: readonly string[]): (string | null)[] {
  const count = new Map<string, number>();
  const words = names.map(distinctiveWord);
  for (const name of names) for (const w of new Set(fold(name).split(/[^\p{L}\p{N}]+/u))) count.set(w, (count.get(w) ?? 0) + 1);
  return words.map((w) => (w !== null && count.get(fold(w)) === 1 ? w : null));
}

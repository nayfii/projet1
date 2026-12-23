import { parseModelJson } from "./json";
import { fold, keyFamily, meaningfulWords, numbersIn, opposite, sameNumbers, sameValues, valuesDiffer, valuesIn, wordSimilarity } from "./compare";

/**
 * Learning (Cendr Consciousness): what an exchange teaches about a client, decided in two steps.
 * 1. A model reads the exchange and proposes candidate facts (LEARN_FACTS_SYSTEM).
 * 2. Deterministic rules decide what happens to each one (this file): learned, sent to the person for
 *    confirmation, kept private, or dropped. A model never decides alone that its own claim is a fact.
 */

/** Tasks and deadlines added in Consciousness 2.0 (Mission 12): something to do, and what must happen by when. */
export const FACT_KINDS = ["fact", "decision", "commitment", "preference", "contact", "procedure", "task", "deadline"] as const;
export type FactKind = (typeof FACT_KINDS)[number];
/** Kinds stored on memory entries ("note" = written by a person, no structure). */
export type EntryKind = FactKind | "note";

export type FactAttributes = {
  amount?: number;
  currency?: string;
  date?: string;
  person?: string;
  role?: string;
  owner?: string;
  due?: string;
  /** A task: done (true) or still to do (false). */
  done?: boolean;
};

export type CandidateFact = {
  kind: FactKind;
  key: string;
  title: string;
  content: string;
  /** Who said it in the exchange: the person, or the assistant (its own claim). */
  statedBy: "user" | "assistant";
  /** What it is about: the client, the person themself (private), or something else. */
  about: "client" | "person" | "other";
  confidence: number;
  attributes: FactAttributes;
  /** When it became or becomes true (YYYY-MM-DD), when the exchange says so. */
  effectiveDate: string | null;
};

export const LEARN_FACTS_SYSTEM = [
  "Task: learn client facts.",
  "You read one exchange from a company's AI workspace, in a conversation about the client {CLIENT}. Extract the lasting facts about this client that colleagues will need later, whichever AI model they use next.",
  "Keep: decisions (with who decided and when if said), tasks (something someone must do, with owner and due date, and whether it is done), deadlines (what must happen by when), commitments (what was promised to the client), budgets and amounts, key dates (launch, renewal, delivery), contacts and their roles, preferences and constraints, project context.",
  "Leave out: the question itself, greetings, drafts, generic advice, brainstorming, opinions, anything hypothetical or uncertain, anything about the person writing (their own life, mood, private matters), and anything not about this client.",
  'For each fact, say who stated it: "user" when the person wrote it in their message, "assistant" when only the assistant\'s answer says it (its own suggestion, estimate or claim).',
  'For each fact, say what it is about: "client" for anything about the client, its people and contacts included (a contact person at the client is "client"); "writer" only for the person writing themself (their own life, health, preferences or contact details); "other" for anything else.',
  'Give each fact a short stable key in English snake_case naming what it is about, so a later change replaces it: "budget", "launch_date", "contract_end", "decision:hosting_provider", "contact:jean_dupont", "task:send_proposal", "deadline:tender". Reuse the key of a known fact when the exchange changes or confirms it (a task now done keeps its key, with "done": true).',
  "Write each fact as it stands now, with its current value only: never the earlier value it replaces (Cendr keeps the history). A fact under a known key replaces the known one: repeat what still holds of it (a contact's role or number when only one of them changes).",
  "Known facts about this client (key — fact):",
  "{KNOWN}",
  'Return ONLY JSON: an array of at most 6 objects {"kind": "fact|decision|commitment|preference|contact|procedure|task|deadline", "key": "…", "title": "short title, max 80 characters", "content": "the fact in 1 or 2 self-contained sentences, with its date when known", "stated_by": "user|assistant", "about": "client|writer|other", "confidence": 0 to 1, "attributes": {"amount": number, "currency": "EUR", "date": "YYYY-MM-DD", "person": "…", "role": "…", "owner": "…", "due": "YYYY-MM-DD", "done": true or false} (only the ones that apply), "effective_date": "YYYY-MM-DD or null"}, written in the language of the exchange. Return [] when there is nothing worth keeping, which is often the case.',
].join("\n");

/** Fills the client name and the facts already known (so the model reuses their keys). */
export function learnFactsSystem(client: string, known: { key: string; content: string }[]): string {
  const list = known.length ? known.map((k) => `- ${k.key} — ${k.content.replace(/\s+/g, " ").slice(0, 240)}`).join("\n") : "(none yet)";
  return LEARN_FACTS_SYSTEM.replace("{CLIENT}", client).replace("{KNOWN}", list);
}

/** A stable subject key: lowercase ASCII, words joined by "_", an optional "type:" prefix. */
export function normalizeSubjectKey(raw: string): string | null {
  const folded = raw
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
  const parts = folded.split(":").slice(0, 2).map((p) =>
    p
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 80),
  );
  const key = parts.filter(Boolean).join(":");
  return key.length > 0 ? key.slice(0, 120) : null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function cleanAttributes(raw: unknown, restore: (s: string) => string): FactAttributes {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const out: FactAttributes = {};
  if (typeof r.amount === "number" && Number.isFinite(r.amount)) out.amount = r.amount;
  else if (typeof r.amount === "string" && /^-?[\d\s.,]+$/.test(r.amount)) {
    const n = Number(r.amount.replace(/\s/g, "").replace(/,(\d{1,2})$/, ".$1").replace(/,/g, ""));
    if (Number.isFinite(n)) out.amount = n;
  }
  for (const k of ["currency", "person", "role", "owner"] as const) {
    if (typeof r[k] === "string" && r[k].trim()) out[k] = restore(r[k]).trim().slice(0, 120);
  }
  for (const k of ["date", "due"] as const) {
    if (typeof r[k] === "string" && ISO_DATE.test(r[k])) out[k] = r[k];
  }
  if (typeof r.done === "boolean") out.done = r.done;
  else if (r.done === "true" || r.done === "false") out.done = r.done === "true";
  return out;
}

/**
 * Reads the model's answer; anything malformed is dropped, never repaired into a fact. `restore`
 * puts Hide's real values back in each text field (and in the key, before it is normalised).
 */
/**
 * A key the model built from a Hide placeholder ("contact:person_1" for "[PERSON_1]"): the number
 * belongs to one conversation only, so the real value takes its place (else another conversation's
 * PERSON_1 would replace this contact).
 */
const PLACEHOLDER_IN_KEY = /(?<![a-z0-9])(iban|card|email|phone|amount|person|client|project|file|term)_(\d+)(?![0-9])/gi;

function restoreKey(key: string, restore: (s: string) => string): string {
  return restore(key).replace(PLACEHOLDER_IN_KEY, (found, category: string, n: string) => {
    const real = restore(`[${category.toUpperCase()}_${n}]`);
    return real.startsWith("[") ? found : real;
  });
}

export function parseCandidateFacts(text: string, restore: (s: string) => string = (s) => s): CandidateFact[] {
  const items = parseModelJson(text);
  if (!Array.isArray(items)) return [];
  const out: CandidateFact[] = [];
  for (const item of items.slice(0, 8)) {
    if (!item || typeof item !== "object") continue;
    const i = item as Record<string, unknown>;
    const kind = FACT_KINDS.includes(i.kind as FactKind) ? (i.kind as FactKind) : "fact";
    const title = typeof i.title === "string" ? restore(i.title).trim().slice(0, 200) : "";
    const content = typeof i.content === "string" ? restore(i.content).trim().slice(0, 2000) : "";
    const key = normalizeSubjectKey(typeof i.key === "string" ? restoreKey(i.key, restore) : title);
    if (!title || !content || !key) continue;
    const confidence = typeof i.confidence === "number" && Number.isFinite(i.confidence) ? Math.min(Math.max(i.confidence, 0), 1) : 0.5;
    out.push({
      kind,
      key,
      title,
      content,
      statedBy: i.stated_by === "user" ? "user" : "assistant",
      // "writer" (asked) or "person" (older wording): the person writing themself, kept private.
      about: i.about === "client" ? "client" : i.about === "writer" || i.about === "person" ? "person" : "other",
      confidence,
      attributes: cleanAttributes(i.attributes, restore),
      effectiveDate: typeof i.effective_date === "string" && ISO_DATE.test(i.effective_date) ? i.effective_date : null,
    });
  }
  // One fact per key: the last one wins (the model restating itself).
  const byKey = new Map<string, CandidateFact>();
  for (const f of out) byKey.set(f.key, f);
  return [...byKey.values()];
}

/** A phone or account number may be written with another prefix ("06 11…" and "+33 6 11…"): its digits are enough. */
const LONG_NUMBER = 8;

/**
 * A fact the model says the person stated must actually be grounded in the person's message: every
 * number it contains, and the person it names, appear there, as values ("2 projets" does not hold 52 000).
 * Otherwise it is treated as the assistant's claim (and goes to confirmation, never straight into memory).
 */
export function groundedInUserText(fact: Pick<CandidateFact, "content" | "title" | "attributes">, userText: string, replacing = ""): boolean {
  const user = fold(userText);
  // The value being replaced may be named too ("passe à 18 000 € au lieu de 15 000 €"): it is already known.
  const said = new Set([...valuesIn(userText), ...valuesIn(replacing)]);
  const long = [...numbersIn(userText), ...numbersIn(replacing)].filter((n) => n.length >= LONG_NUMBER).map((n) => n.replace(/^0+/, ""));
  const amount = fact.attributes.amount;
  for (const n of [...valuesIn(`${fact.title} ${fact.content}`), ...(amount !== undefined ? [amount] : [])]) {
    if (said.has(n) || [...said].some((u) => Math.abs(u - n) < 1 && n >= 1000)) continue;
    if (String(n).length >= LONG_NUMBER && long.some((u) => u.includes(String(n)) || String(n).includes(u))) continue;
    return false;
  }
  const person = fact.attributes.person;
  if (person) {
    const words = fold(person).split(/\s+/).filter((w) => w.length >= 3);
    if (words.length > 0 && !words.some((w) => user.includes(w))) return false;
  }
  return true;
}

const STEM = 5;

/**
 * Something of the fact, beyond the client's name, comes from the person's message: a figure, or a word that carries
 * meaning (matched by its start: "livrons", "livraison"). The model may reword what was said; a fact with nothing of
 * it — "le client est mécontent" after a simple question — is its own claim, whatever it says about who stated it.
 */
export function hasSubstance(fact: Pick<CandidateFact, "title" | "content">, userText: string, client = ""): boolean {
  const figures = numbersIn(userText);
  if (numbersIn(fact.content).some((n) => figures.includes(n))) return true;
  const name = new Set(meaningfulWords(client));
  const said = meaningfulWords(userText).filter((w) => !name.has(w)).map((w) => w.slice(0, STEM));
  return meaningfulWords(`${fact.title} ${fact.content}`).some((w) => !name.has(w) && said.includes(w.slice(0, STEM)));
}

/**
 * The fact says the contrary of the sentence it comes from ("veut des rapports" when they wrote "ne veut plus de
 * rapports"): the model turned it around, whatever it says about who stated it.
 */
export function turnedAround(content: string, userText: string): boolean {
  const words = meaningfulWords(content).map((w) => w.slice(0, STEM));
  const share = (text: string) => {
    const said = new Set(meaningfulWords(text).map((w) => w.slice(0, STEM)));
    return words.length ? words.filter((w) => said.has(w)).length / words.length : 0;
  };
  const from = userText
    .split(/[.!?;\n]+(?:\s|$)/)
    .filter((s) => s.trim())
    .map((s) => ({ s, share: share(s) }))
    .sort((x, y) => y.share - x.share)[0];
  return Boolean(from && from.share > 0 && opposite(from.s, content));
}

export type FactDecision = "learn" | "confirm" | "private" | "drop";

/**
 * What happens to a candidate: deterministic, explainable rules. `known` are the client's current
 * facts: the value a fact replaces may appear in it without counting as made up. `client`: its name, which
 * alone proves nothing.
 */
export function decideFact(fact: CandidateFact, userText: string, known: KnownFact[] = [], client = ""): FactDecision {
  if (fact.about === "person") return "private";
  if (fact.about !== "client") return "drop";
  const replacing = known.filter((k) => k.key === fact.key).map((k) => `${k.title} ${k.content}`).join(" ");
  if (fact.statedBy !== "user" || fact.confidence < 0.6 || !groundedInUserText(fact, userText, replacing) || !hasSubstance(fact, userText, client) || turnedAround(fact.content, userText)) return "confirm";
  return "learn";
}

/**
 * A current fact of the memory. `kind` and `effectiveAt` (when the fact became true) let the rules tell
 * an update from a contradiction; older callers may leave them out.
 */
export type KnownFact = { id: string; key: string | null; title: string; content: string; attributes: FactAttributes; kind?: string; effectiveAt?: string | null };

const similarity = wordSimilarity;

/** The same fact said again: same values, or the same words and the same numbers. */
function sameFact(fact: CandidateFact, k: KnownFact): boolean {
  // A task's state is part of its value: "done" again is not the same as "to do".
  if (fact.kind === "task" && (fact.attributes.done ?? false) !== (k.attributes.done ?? false)) return false;
  // "ne veut plus de rapports" is not "veut des rapports" said again, nor "48 000 €, pas validé" the budget approved.
  if (opposite(fact.content, k.content)) return false;
  if (valuesDiffer(fact.attributes, k.attributes)) return false;
  if (fact.attributes.role && k.attributes.role && fold(fact.attributes.role) !== fold(k.attributes.role)) return false;
  if (sameValues(fact.attributes, k.attributes)) return true;
  const a = `${fact.title} ${fact.content}`;
  const b = `${k.title} ${k.content}`;
  // Without figures, one changed word in a short sentence is a change ("chez Scaleway" → "chez OVH"): the
  // bar is higher, so a change is never taken for a repeat (and lost).
  const valued = numbersIn(fact.content).length > 0 || numbersIn(k.content).length > 0;
  return sameNumbers(fact.content, k.content) && similarity(a, b) >= (valued ? 0.75 : 0.85);
}

/**
 * The new fact disagrees with a current one about the same kind of subject under another key (the model
 * named it differently, e.g. without the known facts when Hide is on): the same kind, a key of the same
 * family ("budget" and "budget_annuel"), and values that differ. Without values to compare nothing is
 * called a contradiction (two different texts may say the same thing) — except decisions: one subject
 * has one decision at a time, so another decision of the same family that is not the same one is.
 */
function contradicts(fact: CandidateFact, k: KnownFact): boolean {
  // Two contacts are two people, whatever their keys look like.
  if (fact.kind === "contact") return false;
  if (!k.key || keyFamily(k.key) !== keyFamily(fact.key) || (k.kind ?? fact.kind) !== fact.kind) return false;
  if (fact.kind === "decision") return !sameFact(fact, k);
  const valuesInBoth = numbersIn(fact.content).length > 0 && numbersIn(k.content).length > 0;
  return valuesDiffer(fact.attributes, k.attributes) || (valuesInBoth && !sameNumbers(fact.content, k.content));
}

export type WritePlan =
  | { action: "insert" }
  | { action: "confirm"; existingId: string }
  | { action: "supersede"; existingId: string }
  /** Disagrees with a current fact without being a plain update: a person decides, nothing is overwritten. */
  | { action: "conflict"; existingId: string; reason: "older_value" | "similar_values" };

/**
 * Against what the memory already holds: the same fact again only confirms it (no copy); a new value
 * for the same subject replaces the older one, which stays as history — unless it is dated before the
 * value it would replace (an older value, not an update). A fact that contradicts another subject's value
 * of the same family is a contradiction too. A contradiction goes to a person (never overwritten).
 */
export function planWrite(fact: CandidateFact, known: KnownFact[]): WritePlan {
  const sameKey = known.filter((k) => k.key === fact.key);
  for (const k of sameKey) {
    if (sameFact(fact, k)) return { action: "confirm", existingId: k.id };
  }
  if (sameKey.length > 0) {
    const current = sameKey[0];
    // Tasks, deadlines and commitments move in both directions (a deadline brought forward is an update):
    // only the date a fact became true tells an older value apart.
    const dated = !(["task", "deadline", "commitment"] as string[]).includes(fact.kind);
    if (dated && fact.effectiveDate && current.effectiveAt && fact.effectiveDate < current.effectiveAt.slice(0, 10)) {
      return { action: "conflict", existingId: current.id, reason: "older_value" };
    }
    return { action: "supersede", existingId: current.id };
  }
  const close = known.find((k) => sameNumbers(fact.content, k.content) && similarity(fact.content, k.content) >= 0.85);
  if (close) return opposite(fact.content, close.content) ? { action: "conflict", existingId: close.id, reason: "similar_values" } : { action: "confirm", existingId: close.id };
  const contradicted = known.find((k) => contradicts(fact, k));
  return contradicted ? { action: "conflict", existingId: contradicted.id, reason: "similar_values" } : { action: "insert" };
}

/**
 * The hidden values of an entry edited by hand (amount, dates, person): kept only when the new text still says them.
 * Left as they were, "48 000 €" edited to "52 000 €" would keep 48 000 behind it, and a later "back to 48 000 €" would
 * be taken for something already known. A task keeps its state.
 */
export function attributesAfterEdit(attributes: FactAttributes, before: string, after: string): FactAttributes {
  const { amount, currency, date, due, person, role, owner, done } = attributes;
  const values = valuesIn(after);
  const sameFigures = sameNumbers(before, after);
  const says = (name: string | undefined) => name !== undefined && fold(name).split(/\s+/).filter((w) => w.length >= 3).some((w) => fold(after).includes(w));
  return {
    ...(amount !== undefined && values.has(Math.round(amount * 100) / 100) ? { amount, ...(currency ? { currency } : {}) } : {}),
    // A date may be written in many ways: it stays as long as no figure of the text moved.
    ...(date && sameFigures ? { date } : {}),
    ...(due && sameFigures ? { due } : {}),
    ...(says(person) ? { person } : {}),
    ...(says(role) ? { role } : {}),
    ...(says(owner) ? { owner } : {}),
    ...(done !== undefined ? { done } : {}),
  };
}

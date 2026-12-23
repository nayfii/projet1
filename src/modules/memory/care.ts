import { fold, keyFamily, meaningfulWords, negated, opposite, statedIn, valuesDiffer, valuesIn } from "./compare";
import { parseModelJson } from "./json";
import type { FactAttributes } from "./learning";

/**
 * Conscience looks after a memory by itself (docs/CONSCIOUSNESS.md §12, founder's request of 2026-12-23: "une IA dans
 * le fond"). In two steps, like the learning:
 * 1. a model reads the current facts of ONE memory and says what it understands: which ones say the same thing, which
 *    one a later one replaces, which stopped being true, what is still missing (`careSystem`);
 * 2. the rules below decide what it may do alone. What loses nothing and can be undone is done; what might lose
 *    something becomes a question for a person; the rest is dropped. The model never writes a value nobody gave.
 */

export type CareEntry = {
  id: string;
  kind: string;
  key: string | null;
  title: string;
  content: string;
  attributes: FactAttributes;
  /** Last change or confirmation (ISO). */
  at: string;
  effectiveAt: string | null;
  /** Written, corrected or confirmed by a person: never rewritten by the model. */
  byPerson: boolean;
  /** Learned from what a person said, or written by one (false: an import, a workflow): only the same takes its place. */
  said: boolean;
};

export type CareStep =
  | { action: "merged" | "replaced"; old: string; by: string; why: string }
  | { action: "expired"; old: string; why: string }
  | { action: "combined"; from: string[]; title: string; content: string; kind: string; key: string | null; attributes: FactAttributes; why: string }
  | { action: "ask"; a: string; b: string; about: "contradiction" | "duplicate" };

/** Something useful nobody told it yet: a question, and the beginning of the sentence that answers it. */
export type CareGap = { question: string; start: string };

/** An entry longer than this is a text, not a fact: the model would judge it on a part of it, so it is left alone. */
export const CARE_MAX_CHARS = 900;
export const CARE_MAX_ENTRIES = 120;
/** At most this many changes in one reading: a memory is never turned upside down at once. */
export const CARE_MAX_STEPS = 12;
/** One entry never takes the place of more than this in one reading: "this replaces everything" is not a fact. */
const MAX_BY_ONE = 3;
const MAX_GAPS = 2;

export const CARE_SYSTEM = [
  "Task: tidy a memory.",
  "You look after the memory a company keeps about {OWNER}. You read its current entries, each with its reference [E1], its kind, its date and who it comes from, and you say what must be tidied so that the memory stays short, true and up to date.",
  "Say only what you are certain of. An empty answer is the usual one: a memory in order needs nothing.",
  '"same": two entries that say the same thing in different words. Keep the more complete one. Not when they are about two people, two places, two products, two dates or two projects.',
  '"replaced": an entry that is no longer true because a LATER entry changed it (a person who left, a price that changed, a decision reversed). Only when nothing in the older entry still holds. "sure": false when both could be true.',
  '"over": an entry that says itself until when it holds, and that date has passed. Not an event of the past, which stays true, and not a task.',
  '"combine": two to four entries that each hold a part of one subject (a contact\'s role in one, their number in the other). Write one entry with everything they say, using their own words and figures only.',
  '"conflict": two entries that cannot both be true, when nothing says which one is right.',
  '"missing": at most two questions, only when something important for working with {OWNER} is absent from these entries (who decides, the budget, a deadline). "start" is the beginning of the sentence that would answer it, left for the person to finish ("Le contact principal chez Atlas est "). Never ask again what is under "Already asked".',
  '"why" is one short sentence for the person who reads the memory, in the language of the entries.',
  'Return ONLY JSON: {"same": [{"keep": "E1", "drop": "E2", "why": "…"}], "replaced": [{"old": "E3", "by": "E7", "sure": true, "why": "…"}], "over": [{"entry": "E4", "until": "YYYY-MM-DD", "why": "…"}], "combine": [{"entries": ["E5", "E6"], "title": "…", "content": "…", "why": "…"}], "conflict": [{"a": "E1", "b": "E8"}], "missing": [{"question": "…", "start": "…"}]}, every list empty when there is nothing.',
].join("\n");

export const careSystem = (owner: string) => CARE_SYSTEM.replaceAll("{OWNER}", () => owner);

const REF = /^E(\d{1,3})$/;

export type CareDraft = {
  same: { keep: number; drop: number; why: string }[];
  replaced: { old: number; by: number; sure: boolean; why: string }[];
  over: { entry: number; until: string; why: string }[];
  combine: { entries: number[]; title: string; content: string; why: string }[];
  conflict: { a: number; b: number }[];
  missing: CareGap[];
};

/** Reads the model's answer: references to entries it was given only; anything malformed is dropped. */
export function parseCare(text: string, count: number, restore: (s: string) => string = (s) => s): CareDraft {
  const raw = parseModelJson(text);
  const o = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const list = (k: string) => (Array.isArray(o[k]) ? (o[k] as unknown[]) : []).slice(0, 20).flatMap((x) => (x && typeof x === "object" ? [x as Record<string, unknown>] : []));
  const ref = (v: unknown) => {
    const n = Number(REF.exec(String(v ?? "").replace(/[[\]\s]/g, ""))?.[1] ?? NaN);
    return n >= 1 && n <= count ? n : null;
  };
  const words = (v: unknown, max: number) => (typeof v === "string" ? restore(v).replace(/\s+/g, " ").trim().slice(0, max) : "");
  return {
    same: list("same").flatMap((x) => {
      const [keep, drop] = [ref(x.keep), ref(x.drop)];
      return keep && drop && keep !== drop ? [{ keep, drop, why: words(x.why, 200) }] : [];
    }),
    replaced: list("replaced").flatMap((x) => {
      const [old, by] = [ref(x.old), ref(x.by)];
      return old && by && old !== by ? [{ old, by, sure: x.sure === true, why: words(x.why, 200) }] : [];
    }),
    over: list("over").flatMap((x) => {
      const entry = ref(x.entry);
      return entry && typeof x.until === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.until) ? [{ entry, until: x.until, why: words(x.why, 200) }] : [];
    }),
    combine: list("combine").flatMap((x) => {
      const entries = [...new Set((Array.isArray(x.entries) ? x.entries : []).map(ref))].filter((n): n is number => n !== null);
      const [title, content] = [words(x.title, 200), words(x.content, CARE_MAX_CHARS)];
      return entries.length >= 2 && entries.length <= 4 && title && content ? [{ entries, title, content, why: words(x.why, 200) }] : [];
    }),
    conflict: list("conflict").flatMap((x) => {
      const [a, b] = [ref(x.a), ref(x.b)];
      return a && b && a !== b ? [{ a, b }] : [];
    }),
    missing: list("missing").flatMap((x) => {
      const [question, start] = [words(x.question, 160), words(x.start, 120)];
      return question.length > 5 && start.length > 3 ? [{ question, start }] : [];
    }),
  };
}

const STEM = 5;
const stems = (s: string) => new Set(meaningfulWords(s).map((w) => w.slice(0, STEM)));
const whole = (e: { title: string; content: string }) => `${e.title}. ${e.content}`;
const isSubset = <T,>(a: Set<T>, b: Set<T>) => [...a].every((x) => b.has(x));

/** The names a text holds: words with a capital, in any alphabet that has them, little words ("Pour", "Les") aside. */
const namesIn = (s: string) => new Set([...s.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}'’-]{2,}/gu)].map((m) => fold(m[0])).filter((w) => meaningfulWords(w).length > 0));

/** Every name of `a` is in `b`, or is an ordinary word at the start of a sentence that `b` says too (by its root). */
function sameNames(a: CareEntry, b: CareEntry): boolean {
  const there = fold(whole(b)).split(/[^\p{L}\p{N}]+/u);
  return [...namesIn(a.content)].every((n) => there.some((w) => w.length >= 3 && (w === n || w.slice(0, 4) === n.slice(0, 4))));
}

/** They are about one subject: the same family of keys, or `words` that carry meaning in common, the owner's name aside. */
function sameSubject(a: CareEntry, b: CareEntry, owner: ReadonlySet<string>, words = 1): boolean {
  if (a.key && b.key && keyFamily(a.key) === keyFamily(b.key)) return true;
  const other = stems(whole(b));
  return [...stems(whole(a))].filter((w) => !owner.has(w) && other.has(w)).length >= words;
}

/** The later one is really about the older one: two words in common, and the person it was about is named in it. */
function takesPlaceOf(by: CareEntry, old: CareEntry, owner: ReadonlySet<string>): boolean {
  const person = old.attributes.person ?? (old.kind === "contact" ? [...namesIn(old.content)].filter((n) => ![...owner].some((w) => n.startsWith(w))).join(" ") : "");
  const said = fold(whole(by));
  return sameSubject(old, by, owner, 2) && (!person || person.split(/\s+/).some((w) => w.length >= 3 && said.includes(fold(w))));
}

const done = (e: CareEntry) => Boolean(e.attributes.done);

/** Keeping `keep` loses nothing of `drop`: its figures, dates, names and state are there, and neither says the contrary. */
function losesNothing(drop: CareEntry, keep: CareEntry, owner: ReadonlySet<string>): boolean {
  return (
    (drop.kind === keep.kind || drop.kind === "note" || drop.kind === "fact") &&
    !opposite(drop.content, keep.content) &&
    !valuesDiffer(drop.attributes, keep.attributes) &&
    done(drop) === done(keep) &&
    isSubset(statedIn(whole(drop)), statedIn(whole(keep))) &&
    sameNames(drop, keep) &&
    sameSubject(drop, keep, owner)
  );
}

/** The date is written in the entry (its day, or the attribute it was filed with): the model did not make it up. */
function saysDate(e: CareEntry, iso: string): boolean {
  if (e.attributes.due === iso || e.attributes.date === iso) return true;
  const [year, month, day] = iso.split("-").map(Number);
  const said = statedIn(whole(e));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate() === day;
  return said.has(String(year)) && said.has(String(month)) && (said.has(String(day)) || lastDay);
}

/**
 * What Conscience does with what the model understood. `settled`: pairs a person already decided on ("a|b", ids in
 * order), never touched again. `today`: YYYY-MM-DD. `owner`: whose memory it is, whose name alone proves nothing.
 */
export function planCare(draft: CareDraft, entries: readonly CareEntry[], options: { today: string; owner: string; settled: ReadonlySet<string> }): CareStep[] {
  const { today, settled } = options;
  const owner = stems(options.owner);
  const at = (n: number) => entries[n - 1];
  const steps: CareStep[] = [];
  // One change per entry and per reading: what became history cannot be kept, what was kept is judged again next time.
  const gone = new Set<string>();
  const kept = new Set<string>();
  const free = (...list: CareEntry[]) => list.every((e) => e && !gone.has(e.id));
  const decided = (a: CareEntry, b: CareEntry) => settled.has([a.id, b.id].sort().join("|"));
  const short = (...list: CareEntry[]) => list.every((e) => e.content.length <= CARE_MAX_CHARS);
  const ask = (a: CareEntry, b: CareEntry, about: "contradiction" | "duplicate") => {
    if (!steps.some((s) => s.action === "ask" && [s.a, s.b].sort().join() === [a.id, b.id].sort().join())) steps.push({ action: "ask", a: a.id, b: b.id, about });
  };
  const taken = new Map<string, number>();
  const retire = (step: CareStep, old: CareEntry, by: CareEntry) => {
    const n = taken.get(by.id) ?? 0;
    if (n >= MAX_BY_ONE) return;
    taken.set(by.id, n + 1);
    steps.push(step);
    gone.add(old.id);
    kept.add(by.id);
  };

  for (const { old: o, by: b, sure, why } of draft.replaced) {
    const [old, by] = [at(o), at(b)];
    if (!free(old, by) || kept.has(old.id) || decided(old, by) || !short(old, by) || !sameSubject(old, by, owner)) continue;
    const later = by.at > old.at && !(by.effectiveAt && old.effectiveAt && by.effectiveAt < old.effectiveAt);
    // A document or an import never takes the place of what a person said.
    if (sure && later && (by.said || !old.said) && takesPlaceOf(by, old, owner)) retire({ action: "replaced", old: old.id, by: by.id, why }, old, by);
    else ask(old, by, "contradiction");
  }
  for (const { keep: k, drop: d, why } of draft.same) {
    let [keep, drop] = [at(k), at(d)];
    if (!free(keep, drop) || decided(keep, drop) || !short(keep, drop)) continue;
    // Said twice as fully: what a person wrote is what stays.
    if (drop.byPerson && !keep.byPerson && losesNothing(keep, drop, owner)) [keep, drop] = [drop, keep];
    if (!kept.has(drop.id) && losesNothing(drop, keep, owner)) retire({ action: "merged", old: drop.id, by: keep.id, why }, drop, keep);
    else if (sameSubject(keep, drop, owner)) ask(keep, drop, opposite(keep.content, drop.content) ? "contradiction" : "duplicate");
  }
  for (const c of draft.combine) {
    const from = c.entries.map(at);
    if (!free(...from) || from.some((e) => kept.has(e.id) || e.byPerson || done(e)) || !short(...from)) continue;
    if (from.some((a, i) => from.slice(i + 1).some((b) => decided(a, b) || valuesDiffer(a.attributes, b.attributes) || a.kind !== b.kind || !sameSubject(a, b, owner)))) continue;
    const said = from.map(whole).join(". ");
    const [before, after] = [stems(said), stems(`${c.title}. ${c.content}`)];
    const [values, now] = [statedIn(said), statedIn(`${c.title}. ${c.content}`)];
    // Its words and figures are theirs, all their figures and dates are in it, and nearly all their words.
    if (!isSubset(after, before) || !isSubset(now, values) || !isSubset(values, now)) continue;
    if ([...before].filter((w) => after.has(w)).length < before.size * 0.8 || from.some((e) => negated(e.content) !== negated(c.content))) continue;
    const latest = [...from].sort((x, y) => y.at.localeCompare(x.at))[0];
    steps.push({
      action: "combined",
      from: from.map((e) => e.id),
      title: c.title,
      content: c.content,
      kind: latest.kind,
      key: latest.key ?? from.find((e) => e.key)?.key ?? null,
      attributes: Object.assign({}, ...from.map((e) => e.attributes)) as FactAttributes,
      why: c.why,
    });
    for (const e of from) gone.add(e.id);
  }
  for (const { entry: n, until, why } of draft.over) {
    const e = at(n);
    if (!free(e) || kept.has(e.id) || ["task", "decision", "contact"].includes(e.kind) || !short(e)) continue;
    // Said again after that date: whoever said it knows better.
    if (until >= today || e.at.slice(0, 10) > until || !saysDate(e, until)) continue;
    steps.push({ action: "expired", old: e.id, why });
    gone.add(e.id);
  }
  for (const { a: x, b: y } of draft.conflict) {
    const [a, b] = [at(x), at(y)];
    if (free(a, b) && !decided(a, b) && sameSubject(a, b, owner)) ask(a, b, "contradiction");
  }
  return steps.filter((s) => s.action !== "ask" || (!gone.has(s.a) && !gone.has(s.b))).slice(0, CARE_MAX_STEPS);
}

/** Questions worth asking: not one already asked, no figure or name made up in the beginning it offers. */
export function planGaps(missing: readonly CareGap[], asked: readonly string[], known: string): CareGap[] {
  const out: CareGap[] = [];
  const before = asked.map(stems);
  const words = fold(known);
  for (const gap of missing) {
    const mine = stems(gap.question);
    const again = [...before, ...out.map((g) => stems(g.question))].some((q) => [...mine].filter((w) => q.has(w)).length >= Math.max(1, Math.min(mine.size, q.size) * 0.7));
    const invented = valuesIn(gap.start).size > 0 || [...namesIn(gap.start.slice(1))].some((n) => !words.includes(n));
    if (!again && !invented) out.push({ question: gap.question, start: `${gap.start.replace(/[\s.…]+$/, "")} ` });
    if (out.length === MAX_GAPS) break;
  }
  return out;
}

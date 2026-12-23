import { distinctiveWords } from "@/lib/distinctive-name";
import { fold, meaningfulWords, opposite } from "./compare";
import { parseModelJson } from "./json";
import { groundedInUserText, parseCandidateFacts, type CandidateFact } from "./learning";
import type { MemoryKind, SourceProof } from "./types";

/**
 * Conscience, the memory you talk to (docs/CONSCIOUSNESS.md §11): one message to find, add, correct or
 * forget something. The model reads the message and the passages this person may read, and proposes; the
 * rules in this file and the database decide:
 *
 * - it can only name memories and passages it was given (`M1`, `S1`…): anything else is ignored;
 * - a fact is filed at once only when the person's own words carry it (`saidByPerson`); otherwise it
 *   waits for a yes;
 * - a contradiction waits for a person; a correction keeps the earlier value as history;
 * - forgetting is never done by the model: it points at entries, the person confirms.
 */

export const MAX_MESSAGE_CHARS = 4_000;
export const MAX_HISTORY_TURNS = 4;
export const MAX_FACTS = 5;
/** The person's own notes ("What the AI knows about me"): not one of the company's memories. */
export const PERSONAL_REF = "ME";

/** A memory the model may file into, by its reference in the prompt. */
export type FilingTarget = { ref: string; label: string };

export const CONSCIENCE_SYSTEM = [
  "Task: look after the company's memory.",
  "You are Conscience, the part of Cendr that looks after what a company knows. A person writes to you to find something, to have you remember something, to correct it or to forget it. Speak as \"je\" in French or \"I\" in English, address the person formally, in the language of their message. Be brief, warm and precise.",
  "",
  "What you know is only in the passages numbered [S1], [S2]… Answer from them alone and put the reference right after what it supports, before the full stop: \"… [S1].\" If the passages do not hold the answer, say that you do not know it, never guess, and suggest what the person could tell you. If two passages disagree, say so and give both. A passage dated long ago may be out of date: say its date.",
  "",
  "Remembering: only when the person states something lasting or asks you to keep it. A question teaches you nothing. Write each fact alone, self-contained, in the person's own words and figures, with its current value only. Never add anything they did not say. Choose the memory it belongs to among those listed; when none clearly fits, or two could, use null and the person will choose. What only concerns the person writing (their role, their habits, how they like answers) goes to \"ME\". When it changes something you know, give the passage it replaces.",
  "Forgetting: list the passages that hold what must be forgotten, and only those. You never erase anything yourself: the person confirms.",
  "",
  "Memories you may file into (reference: name):",
  "{MEMORIES}",
  "",
  "Return ONLY JSON:",
  '{"reply": "your answer to a question in plain text (no Markdown; a list as short lines starting with \\"– \\"), or null when there was no question", "facts": [{"memory": "M1" or "ME" or null, "replaces": "S1" or null, "kind": "fact|decision|commitment|preference|contact|procedure|task|deadline", "key": "short stable key in English snake_case naming the subject, such as budget, launch_date, contact:jean_dupont, task:send_proposal", "title": "short title, max 80 characters", "content": "the fact in 1 or 2 sentences", "confidence": 0 to 1, "attributes": {"amount": number, "currency": "EUR", "date": "YYYY-MM-DD", "person": "…", "role": "…", "owner": "…", "due": "YYYY-MM-DD", "done": true or false} (only the ones that apply), "effective_date": "YYYY-MM-DD or null"}], "forget": ["S1"]}',
  'Use [] for "facts" and "forget" when there are none, which is the case for a plain question. Do not say in "reply" that something is saved or erased: Cendr shows it once it is done.',
].join("\n");

export function conscienceSystem(targets: readonly FilingTarget[]): string {
  const list = targets.length ? targets.map((t) => `- ${t.ref}: ${t.label.replace(/\s+/g, " ").slice(0, 120)}`).join("\n") : "(none: this person may not add to any memory)";
  return CONSCIENCE_SYSTEM.replace("{MEMORIES}", () => list);
}

/** A fact as the model proposes it: where it would go and what it would replace, by reference. */
export type FactDraft = { fact: CandidateFact; memory: string | null; replaces: number | null };
export type ConscienceDraft = { reply: string | null; facts: FactDraft[]; forget: number[] };

const passageRef = (value: unknown, available: number): number | null => {
  const n = typeof value === "string" ? Number(/^\[?S(\d{1,2})\]?$/i.exec(value.trim())?.[1] ?? NaN) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= available ? n : null;
};

/**
 * Reads the model's answer. Malformed parts are dropped, never repaired; a reference that was not given is
 * ignored. When it answered in prose instead of JSON, the prose is the reply and nothing is filed.
 */
export function parseConscience(text: string, options: { passages: number; targets: readonly string[]; restore?: (s: string) => string }): ConscienceDraft {
  const restore = options.restore ?? ((s: string) => s);
  const json = parseModelJson(text);
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    const prose = text.trim();
    return { reply: prose && !/^[[{]/.test(prose) ? restore(prose).slice(0, 4000) : null, facts: [], forget: [] };
  }
  const raw = json as { reply?: unknown; facts?: unknown; forget?: unknown };
  const reply = typeof raw.reply === "string" && raw.reply.trim() ? restore(raw.reply).trim().slice(0, 4000) : null;
  const allowed = new Set(options.targets);
  const facts: FactDraft[] = [];
  for (const item of Array.isArray(raw.facts) ? raw.facts.slice(0, MAX_FACTS) : []) {
    if (!item || typeof item !== "object") continue;
    const i = item as Record<string, unknown>;
    // The learning's own reader (kinds, keys, attributes, lengths): one rule for what a fact is.
    const [fact] = parseCandidateFacts(JSON.stringify([{ ...i, stated_by: "user", about: "client" }]), restore);
    if (!fact) continue;
    const memory = typeof i.memory === "string" && allowed.has(i.memory.trim().toUpperCase()) ? i.memory.trim().toUpperCase() : null;
    facts.push({ fact, memory, replaces: passageRef(i.replaces, options.passages) });
  }
  const forget = [...new Set((Array.isArray(raw.forget) ? raw.forget : []).map((f) => passageRef(f, options.passages)).filter((n): n is number => n !== null))].slice(0, 6);
  return { reply, facts, forget };
}

/** Half of what the fact says, in words, must be the person's (matched by their start: "livrons", "livraison"). */
const MIN_SAID = 0.5;
const STEM = 5;

/**
 * Whether the person really said this: every figure and every named person comes from their message
 * (`groundedInUserText`), at least half of its meaningful words do, and it does not say the contrary of the
 * sentence it comes from. A fact the model embroidered or turned around waits for a yes.
 */
export function saidByPerson(fact: Pick<CandidateFact, "title" | "content" | "attributes">, message: string, context = ""): boolean {
  if (!groundedInUserText(fact, message, context)) return false;
  const words = meaningfulWords(fact.content).map((w) => w.slice(0, STEM));
  const share = (text: string) => {
    const said = new Set(meaningfulWords(text).map((w) => w.slice(0, STEM)));
    return words.length ? words.filter((w) => said.has(w)).length / words.length : 1;
  };
  if (share(`${message} ${context}`) < MIN_SAID) return false;
  const sentences = message.split(/[.!?;\n]+(?:\s|$)/).filter((s) => s.trim());
  const from = sentences.map((s) => ({ s, share: share(s) })).sort((x, y) => y.share - x.share)[0];
  return !from || from.share === 0 || !opposite(from.s, fact.content);
}

/** What a message is about beyond its words: how the passages are gathered (no model involved). */
export function hintsOf(message: string): { recent: boolean; todo: boolean } {
  const m = fold(message);
  return {
    recent: /\b(recemment|dernierement|nouveau|nouvelles?|appris|cette semaine|aujourd'?hui|hier|ce mois|recent|recently|lately|learned|this week|today|yesterday|new)\b/.test(m),
    todo: /\b(taches?|echeances?|a faire|deadlines?|delais?|engagements?|relances?|en retard|tasks?|to do|todo|due|overdue|commitments?)\b/.test(m),
  };
}

/**
 * The memories a message names ("Que sait-on d'Atlas ?"): by the whole name, or by the word people say for it when only
 * one memory has it (`distinctiveWords`). Whole words, accents and case aside.
 */
export function namedMemories<T extends { name: string | null }>(message: string, memories: readonly T[]): T[] {
  const plain = (s: string) => fold(s).replace(/[^a-z0-9]+/g, " ").trim();
  const said = ` ${plain(message)} `;
  const short = distinctiveWords(memories.map((m) => m.name ?? ""));
  return memories.filter((m, i) => {
    const full = plain(m.name ?? "");
    return (full.length >= 2 && said.includes(` ${full} `)) || (short[i] !== null && said.includes(` ${plain(short[i])} `));
  });
}

// ─── What the page receives ─────────────────────────────────────────────────────────────────────

export type Where = { spaceId: string; kind: MemoryKind; name: string | null };

/** Figures given without a source: said as such (nothing in memory backs them). */
export const unsourced = (turn: Pick<ConscienceTurn, "reply" | "sources">) => turn.reply !== null && turn.sources.length === 0 && /\d/.test(turn.reply);

/** One thing Conscience did or asks, in the order the person said it. Nothing here is a claim of the model. */
export type ConscienceOutcome =
  /** Written in this memory (and what it replaced, kept as history). */
  | { type: "filed"; entryId: string; content: string; where: Where; replaced: string | null }
  /** Kept in the person's own notes. */
  | { type: "personal"; noteId: string; content: string }
  /** Already known: confirmed again, nothing added. */
  | { type: "known"; entryId: string; content: string; where: Where }
  /** Contradicts a current fact: both shown, the person decides. */
  | { type: "conflict"; suggestionId: string; content: string; where: Where; conflict: { title: string; content: string; sameSubject: boolean } }
  /** Not clearly the person's words: waits for a yes. */
  | { type: "confirm"; suggestionId: string; content: string; where: Where }
  /** No clear destination: the person chooses. */
  | { type: "where"; draft: { title: string; content: string; kind: string; key: string }; choices: Where[] }
  /** The person may read this memory but not add to it. */
  | { type: "readonly"; content: string; where: Where }
  /** Found what to forget: the person confirms. */
  | { type: "forget"; entries: { id: string; content: string; where: Where }[] }
  /** Also written where it cannot be forgotten from here: in a document, or in a memory this person may not change. */
  | { type: "elsewhere"; places: { id: string; title: string; where: Where; documentId: string | null }[] };

export type ConscienceTurn = {
  reply: string | null;
  sources: SourceProof[];
  outcomes: ConscienceOutcome[];
  /** Memories left out because the company keeps them away from the AI models available. */
  withheld: Where[];
};

export type ConscienceError = "forbidden" | "validation" | "rate_limited" | "quota_exceeded" | "no_model_available" | "provider_error" | "provider_restricted";

/** One earlier exchange, sent back by the page (nothing of this discussion is stored). */
export type ConscienceExchange = { message: string; reply: string | null };

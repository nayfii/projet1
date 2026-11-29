import { RESULT_KEY } from "./result";

/**
 * Quizzes and flashcards in answers (docs/CHAT_PARITY.md CP-11, CP-12, step 15.2): a ```quiz or ```flashcards block
 * holding JSON, checked here by hand with bounds (pure and light: the chat's first load reads every answer's blocks).
 *
 *     ```quiz
 *     {"id": "quiz-facture", "title": "La facture", "questions": [
 *       {"question": "…", "choices": ["…", "…", "…"], "answer": 1, "explanation": "…"}
 *     ]}
 *     ```
 *     ```flashcards
 *     {"title": "Vocabulaire", "cards": [{"front": "…", "back": "…"}]}
 *     ```
 *
 * `answer` is the index of the right choice, or a list of indexes when several are right. What a person answers is
 * posted to the conversation as a block result (`result.ts`, 14.2): its summary (the score) and details reach the next
 * model, whichever it is; its `state` lets the block show the same answers again after a reload. The correct answers
 * are in the page: this is self-study, not an exam.
 */

export const STUDY_LIMITS = {
  text: 30_000,
  title: 120,
  questions: 20,
  choices: 6,
  question: 400,
  choice: 200,
  explanation: 600,
  cards: 40,
  front: 300,
  back: 600,
} as const;

export type QuizQuestion = { question: string; choices: string[]; answers: number[]; explanation: string | null };
export type Quiz = { key: string; title: string; questions: QuizQuestion[]; fingerprint: string };
export type Flashcard = { front: string; back: string };
export type Flashcards = { key: string; title: string; cards: Flashcard[]; fingerprint: string };

/** A short, stable fingerprint of a block's text (FNV-1a, 32 bits): a result is shown again only on the block it answers. */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number, required = true): string | null => {
  if (value === undefined || value === null) return required ? null : "";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if ((required && !trimmed) || trimmed.length > max) return null;
  return trimmed;
};

function parse(inner: string): Record<string, unknown> | null {
  if (!inner.trim() || inner.length > STUDY_LIMITS.text || !/^\s*\{/.test(inner)) return null;
  try {
    const value: unknown = JSON.parse(inner);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

/** The block's key in the conversation: its own `id`, or one made from its text. */
function keyOf(value: unknown, of: "quiz" | "flashcards", print: string): string | null {
  if (value === undefined || value === null || value === "") return `${of}-${print}`;
  return typeof value === "string" && RESULT_KEY.test(value) ? value : null;
}

/** A ```quiz block's inside, checked (null: it stays code). */
export function readQuiz(inner: string): Quiz | null {
  const value = parse(inner);
  if (!value || !Array.isArray(value.questions) || !value.questions.length || value.questions.length > STUDY_LIMITS.questions) return null;
  const title = text(value.title, STUDY_LIMITS.title, false);
  const print = fingerprint(inner.trim());
  const key = keyOf(value.id, "quiz", print);
  if (title === null || key === null) return null;
  const questions: QuizQuestion[] = [];
  for (const item of value.questions) {
    if (!isObject(item)) return null;
    const question = text(item.question, STUDY_LIMITS.question);
    if (question === null || !Array.isArray(item.choices) || item.choices.length < 2 || item.choices.length > STUDY_LIMITS.choices) return null;
    const choices = item.choices.map((c) => text(c, STUDY_LIMITS.choice));
    if (choices.some((c) => c === null) || new Set(choices).size !== choices.length) return null;
    const raw = Array.isArray(item.answer) ? item.answer : [item.answer];
    const answers = [...new Set(raw)].sort((a, b) => Number(a) - Number(b));
    if (!answers.length || answers.length >= choices.length || answers.some((a) => !Number.isInteger(a) || (a as number) < 0 || (a as number) >= choices.length)) return null;
    const explanation = text(item.explanation, STUDY_LIMITS.explanation, false);
    if (explanation === null) return null;
    questions.push({ question, choices: choices as string[], answers: answers as number[], explanation: explanation || null });
  }
  return { key, title, questions, fingerprint: print };
}

/** A ```flashcards block's inside, checked (null: it stays code). */
export function readFlashcards(inner: string): Flashcards | null {
  const value = parse(inner);
  if (!value || !Array.isArray(value.cards) || !value.cards.length || value.cards.length > STUDY_LIMITS.cards) return null;
  const title = text(value.title, STUDY_LIMITS.title, false);
  const print = fingerprint(inner.trim());
  const key = keyOf(value.id, "flashcards", print);
  if (title === null || key === null) return null;
  const cards: Flashcard[] = [];
  for (const item of value.cards) {
    if (!isObject(item)) return null;
    const front = text(item.front, STUDY_LIMITS.front);
    const back = text(item.back, STUDY_LIMITS.back);
    if (front === null || back === null) return null;
    cards.push({ front, back });
  }
  return { key, title, cards, fingerprint: print };
}

/** One question answered right: exactly its right choices. */
export const isRight = (question: QuizQuestion, chosen: readonly number[]) =>
  chosen.length === question.answers.length && question.answers.every((a) => chosen.includes(a));

export const scoreQuiz = (quiz: Quiz, answers: readonly (readonly number[])[]) => quiz.questions.filter((q, i) => isRight(q, answers[i] ?? [])).length;

/**
 * The state kept with a posted result, to show the same answers again: `f=<fingerprint>;a=1,0+2,-` (the choices of each
 * question, "-" for none) for a quiz, `f=<fingerprint>;k=1,0,1` (known or to review) for flashcards.
 */
export const quizState = (quiz: Quiz, answers: readonly (readonly number[])[]) =>
  `f=${quiz.fingerprint};a=${quiz.questions.map((_, i) => (answers[i]?.length ? [...answers[i]].sort((a, b) => a - b).join("+") : "-")).join(",")}`;

export const flashcardsState = (cards: Flashcards, known: readonly boolean[]) => `f=${cards.fingerprint};k=${cards.cards.map((_, i) => (known[i] ? "1" : "0")).join(",")}`;

function fields(state: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (state ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) out[part.slice(0, at)] = part.slice(at + 1);
  }
  return out;
}

/** The answers a state holds for this quiz (null: another quiz, or not a quiz's state). */
export function quizAnswers(quiz: Quiz, state: string | null | undefined): number[][] | null {
  const { f, a } = fields(state);
  if (f !== quiz.fingerprint || a === undefined) return null;
  const items = a.split(",");
  if (items.length !== quiz.questions.length) return null;
  const answers = items.map((item) => (item === "-" ? [] : item.split("+").map(Number)));
  const valid = answers.every((chosen, i) => chosen.every((c) => Number.isInteger(c) && c >= 0 && c < quiz.questions[i].choices.length));
  return valid ? answers : null;
}

/** The cards known (true) or to review (false) a state holds for these flashcards (null: other cards). */
export function flashcardsKnown(cards: Flashcards, state: string | null | undefined): boolean[] | null {
  const { f, k } = fields(state);
  if (f !== cards.fingerprint || k === undefined) return null;
  const items = k.split(",");
  if (items.length !== cards.cards.length || items.some((x) => x !== "0" && x !== "1")) return null;
  return items.map((x) => x === "1");
}

/** A text cut to `max` characters for a result's details (one line). */
export const clip = (value: string, max: number) => {
  const line = value.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** The letters naming a quiz's choices (A, B, C…), as people say them. */
export const choiceLetter = (index: number) => String.fromCharCode(65 + index);

/** A quiz in the Word and PDF exports: its questions and choices, the right ones marked, then the explanations. */
export function quizAsMarkdown(quiz: Quiz): string {
  return quiz.questions
    .map((q, i) =>
      [
        `**${i + 1}. ${q.question}**`,
        "",
        ...q.choices.map((c, j) => `- ${choiceLetter(j)}. ${c}${q.answers.includes(j) ? " ✓" : ""}`),
        ...(q.explanation ? ["", `*${q.explanation}*`] : []),
      ].join("\n"),
    )
    .join("\n\n");
}

/** Flashcards in the exports: each card's front, then its back. */
export const flashcardsAsMarkdown = (cards: Flashcards) => cards.cards.map((c, i) => `**${i + 1}. ${c.front}**\n\n${c.back}`).join("\n\n");

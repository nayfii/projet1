import { createElement, type ComponentProps, type FC } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import fr from "../../messages/fr.json";
import { exportForm, readBlock } from "@/modules/conversations/blocks/registry";
import { postedResult, readResult, resultForModel, serializeResult, type BlockResult } from "@/modules/conversations/blocks/result";
import {
  fingerprint,
  flashcardsKnown,
  flashcardsState,
  isRight,
  quizAnswers,
  quizState,
  readFlashcards,
  readQuiz,
  scoreQuiz,
  STUDY_LIMITS,
} from "@/modules/conversations/blocks/study";
import { buildSystemPrompt, STUDY_RULES } from "@/modules/conversations/system-prompt";
import { BlockResultsContext, latestResults, postedResults, type BlockResultsApi } from "@/modules/conversations/ui/blocks/block-results";
import FlashcardsView from "@/modules/conversations/ui/blocks/flashcards-view";
import QuizView from "@/modules/conversations/ui/blocks/quiz-view";
import { Markdown } from "@/modules/conversations/ui/markdown";
import { renderAll } from "../helpers/render";
import { markdownToBlocks } from "@/modules/exports/blocks";

/**
 * Quizzes and flashcards (docs/CHAT_PARITY.md 15.2: CP-11, CP-12): hand-written validators with bounds, scoring, the
 * state kept with a posted result (shown again after a reload), the result's form, the exports, and the views as the
 * page's first HTML draws them. The posting itself (the chat's post turn, Hide, rights) is in
 * tests/integration/chat.test.ts; the journey in e2e/study-blocks.spec.ts.
 */

const QUIZ = {
  id: "quiz-facture",
  title: "La facture",
  questions: [
    { question: "Quel est le total ?", choices: ["1 200 €", "2 400 €", "600 €"], answer: 0, explanation: "Deux ateliers à 600 €." },
    { question: "Quels postes ?", choices: ["Atelier", "Déplacement", "Licence"], answer: [0, 2] },
  ],
};
const quizText = JSON.stringify(QUIZ);
const CARDS = JSON.stringify({ title: "Vocabulaire", cards: [{ front: "Devis", back: "Proposition de prix" }, { front: "Acompte", back: "Paiement partiel d'avance" }] });

const intl = { locale: "fr", messages: fr, timeZone: "Europe/Paris" } as ComponentProps<typeof NextIntlClientProvider>;
const render = (node: unknown, props: object, api: BlockResultsApi | null = null) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, intl, createElement(BlockResultsContext.Provider, { value: api }, createElement(node as FC<object>, props))));

describe("quiz: the ```quiz validator", () => {
  it("reads a quiz: its key, title, questions, right answers (one or several), explanations", () => {
    const quiz = readQuiz(quizText)!;
    expect(quiz.key).toBe("quiz-facture");
    expect(quiz.title).toBe("La facture");
    expect(quiz.questions.map((q) => q.answers)).toEqual([[0], [0, 2]]);
    expect(quiz.questions[1].explanation).toBeNull();
    expect(quiz.fingerprint).toBe(fingerprint(quizText));
    // Without an id: a key made from its text, the same after a reload.
    const anonymous = { ...QUIZ, id: undefined };
    expect(readQuiz(JSON.stringify(anonymous))!.key).toMatch(/^quiz-[0-9a-f]{8}$/);
    expect(readQuiz(JSON.stringify(anonymous))!.key).toBe(readQuiz(JSON.stringify(anonymous))!.key);
  });

  it("refuses anything out of bounds or ambiguous: it stays code", () => {
    const q = QUIZ.questions[0];
    const bad = [
      "",
      "[1]",
      "{",
      JSON.stringify({ ...QUIZ, questions: [] }),
      JSON.stringify({ ...QUIZ, questions: Array.from({ length: STUDY_LIMITS.questions + 1 }, () => q) }),
      JSON.stringify({ ...QUIZ, questions: [{ ...q, choices: ["Seul"] }] }),
      JSON.stringify({ ...QUIZ, questions: [{ ...q, choices: ["a", "b", "c", "d", "e", "f", "g"] }] }),
      JSON.stringify({ ...QUIZ, questions: [{ ...q, choices: ["a", "a"], answer: 0 }] }),
      JSON.stringify({ ...QUIZ, questions: [{ ...q, answer: 3 }] }),
      JSON.stringify({ ...QUIZ, questions: [{ ...q, answer: -1 }] }),
      JSON.stringify({ ...QUIZ, questions: [{ ...q, answer: "0" }] }),
      JSON.stringify({ ...QUIZ, questions: [{ ...q, answer: [0, 1, 2] }] }),
      JSON.stringify({ ...QUIZ, questions: [{ ...q, question: "" }] }),
      JSON.stringify({ ...QUIZ, questions: [{ ...q, question: "x".repeat(STUDY_LIMITS.question + 1) }] }),
      JSON.stringify({ ...QUIZ, questions: [{ ...q, choices: [1, 2] }] }),
      JSON.stringify({ ...QUIZ, questions: [{ ...q, explanation: 3 }] }),
      JSON.stringify({ ...QUIZ, id: "Pas Un Id" }),
      JSON.stringify({ ...QUIZ, title: "t".repeat(STUDY_LIMITS.title + 1) }),
    ];
    for (const text of bad) expect(readQuiz(text), text.slice(0, 80)).toBeNull();
    expect(readBlock("quiz", quizText, { closed: false })).toBeNull();
    expect(readBlock("quiz", quizText)?.id).toBe("quiz");
  });

  it("scores exactly the right choices, and keeps the answers in a state that only this quiz reads back", () => {
    const quiz = readQuiz(quizText)!;
    expect(isRight(quiz.questions[1], [2, 0])).toBe(true);
    expect(isRight(quiz.questions[1], [0])).toBe(false);
    expect(scoreQuiz(quiz, [[0], [0, 2]])).toBe(2);
    expect(scoreQuiz(quiz, [[1], [0]])).toBe(0);
    const state = quizState(quiz, [[1], [2, 0]]);
    expect(state).toBe(`f=${quiz.fingerprint};a=1,0+2`);
    expect(quizAnswers(quiz, state)).toEqual([[1], [0, 2]]);
    expect(quizAnswers(quiz, quizState(quiz, [[], [1]]))).toEqual([[], [1]]);
    // Another quiz (same id, other text), another length, a choice out of range, no state: nothing restored.
    const other = readQuiz(JSON.stringify({ ...QUIZ, title: "Autre" }))!;
    expect(other.key).toBe(quiz.key);
    expect(quizAnswers(other, state)).toBeNull();
    expect(quizAnswers(quiz, `f=${quiz.fingerprint};a=1`)).toBeNull();
    expect(quizAnswers(quiz, `f=${quiz.fingerprint};a=7,0`)).toBeNull();
    expect(quizAnswers(quiz, null)).toBeNull();
  });
});

describe("flashcards: the ```flashcards validator", () => {
  it("reads cards, refuses what is out of bounds, keeps known / to review in a state", () => {
    const cards = readFlashcards(CARDS)!;
    expect(cards.cards).toHaveLength(2);
    expect(cards.key).toMatch(/^flashcards-[0-9a-f]{8}$/);
    for (const text of ["{}", JSON.stringify({ cards: [] }), JSON.stringify({ cards: [{ front: "a" }] }), JSON.stringify({ cards: Array.from({ length: STUDY_LIMITS.cards + 1 }, () => ({ front: "a", back: "b" })) })]) {
      expect(readFlashcards(text)).toBeNull();
    }
    const state = flashcardsState(cards, [true, false]);
    expect(state).toBe(`f=${cards.fingerprint};k=1,0`);
    expect(flashcardsKnown(cards, state)).toEqual([true, false]);
    expect(flashcardsKnown(cards, `f=${cards.fingerprint};k=1`)).toBeNull();
    expect(flashcardsKnown(cards, "f=00000000;k=1,0")).toBeNull();
  });
});

describe("a posted result carries its state; the next model never reads it", () => {
  it("writes and reads the state; a state that is not one is left out, the result stays", () => {
    const result = { of: "quiz", key: "quiz-facture", title: "La facture", summary: "1 / 2", details: "1. … (juste)", state: "f=1a2b3c4d;a=0,0+2" };
    const block = serializeResult(result);
    expect(block).toContain("\nstate: f=1a2b3c4d;a=0,0+2\n");
    const inner = block.split("\n").slice(1, -1).join("\n");
    expect(readResult(inner)).toEqual(result);
    expect(readResult(inner.replace("state: f=1a2b3c4d;a=0,0+2", "state: [PHONE_1] <b>"))).toMatchObject({ summary: "1 / 2", state: null });
    expect(resultForModel(readResult(inner)!)).not.toContain("state");
    expect(resultForModel(readResult(inner)!)).not.toContain("1a2b3c4d");
  });

  it("finds the viewer's latest result per block, and the same map while nothing changes", () => {
    const mine = (content: string) => ({ role: "user", content, author: { id: "me" } });
    const first = mine(postedResult("Mes réponses", { of: "quiz", key: "quiz-a", summary: "1 / 2", state: "f=00000001;a=0,1" }));
    const second = mine(postedResult("Encore", { of: "quiz", key: "quiz-a", summary: "2 / 2", state: "f=00000001;a=0,0" }));
    const colleague = { role: "user", content: postedResult("Les miennes", { of: "quiz", key: "quiz-a", summary: "0 / 2" }), author: { id: "colleague" } };
    const answer = { role: "assistant", content: "```quiz\n{}\n```", author: null };
    const one = latestResults([first, answer, second, colleague], "me");
    expect(one.get("quiz:quiz-a")?.summary).toBe("2 / 2");
    expect(latestResults([first, answer, second, colleague, mine("Bonjour")], "me")).toBe(one);
    expect(postedResults(first)).toMatchObject({ intro: "Mes réponses", results: [{ summary: "1 / 2" }] });
    expect(postedResults(mine("Rien ici"))).toBeNull();
  });
});

describe("in the page and in the exports", () => {
  it("the page's first HTML holds the quiz itself, drawn by our server (its code waited for: hydrated in place), never its JSON", async () => {
    const html = await renderAll(createElement(NextIntlClientProvider, intl, createElement(Markdown, {} as ComponentProps<typeof Markdown>, `\`\`\`quiz\n${quizText}\n\`\`\``)));
    expect(html).toContain('data-testid="quiz"');
    expect(html).toContain("Quel est le total");
    expect(html).not.toContain("&quot;question&quot;");
    expect(html).not.toContain("<pre");
  });

  it("a quiz answered earlier shows the same answers again, checked, with its score announced", () => {
    const quiz = readQuiz(quizText)!;
    const posted: BlockResult = { of: "quiz", key: quiz.key, title: "La facture", summary: "1 / 2", details: "", state: quizState(quiz, [[0], [0]]) };
    const api: BlockResultsApi = { latest: (of, key) => (of === "quiz" && key === quiz.key ? posted : null), post: async () => true, busy: false, readOnly: false };
    const html = render(QuizView, { data: quiz, children: null }, api);
    expect(html).toContain("Score : 1 sur 2");
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Réponses enregistrées dans la conversation");
    expect(html).toContain("Recommencer");
    expect(html.match(/checked=""/g)).toHaveLength(2);
    expect(html).toContain("Plusieurs réponses possibles");
    // Not answered yet, outside a conversation: nothing checked, nothing to save.
    const fresh = render(QuizView, { data: quiz, children: null });
    expect(fresh).toContain("Valider mes réponses");
    expect(fresh).not.toContain("checked");
    expect(fresh).toContain("ce n&#x27;est pas un examen");
  });

  it("flashcards reviewed earlier show their summary again", () => {
    const cards = readFlashcards(CARDS)!;
    const posted: BlockResult = { of: "flashcards", key: cards.key, title: "Vocabulaire", summary: "1 / 2 connues", details: "", state: flashcardsState(cards, [true, false]) };
    const api: BlockResultsApi = { latest: () => posted, post: async () => true, busy: false, readOnly: false };
    const html = render(FlashcardsView, { data: cards, children: null }, api);
    expect(html).toContain("Terminé : 1 connue(s), 1 à revoir");
    expect(html).toContain("Revoir les cartes à revoir");
    expect(render(FlashcardsView, { data: cards, children: null })).toContain("Carte 1 sur 2");
  });

  it("exports a quiz as its questions with the right choices marked, flashcards as front and back", () => {
    expect(exportForm(readBlock("quiz", quizText)!)).toMatchObject({ as: "markdown", title: "La facture" });
    const blocks = markdownToBlocks(`Révisez :\n\n\`\`\`quiz\n${quizText}\n\`\`\``);
    expect(blocks[1]).toEqual({ type: "heading", level: 2, inlines: [{ text: "La facture" }] });
    expect(JSON.stringify(blocks)).toContain("A. 1 200 € ✓");
    expect(JSON.stringify(blocks)).toContain("Deux ateliers à 600 €.");
    expect(JSON.stringify(markdownToBlocks(`\`\`\`flashcards\n${CARDS}\n\`\`\``))).toContain("Proposition de prix");
  });

  it("one short rule for every model, in the cached system prompt", () => {
    expect(buildSystemPrompt({ company: { name: "Atelier" }, user: { name: "Olivier" }, locale: "fr", today: "2026-11-29" })).toContain(STUDY_RULES);
    expect(STUDY_RULES.length).toBeLessThan(700);
  });
});

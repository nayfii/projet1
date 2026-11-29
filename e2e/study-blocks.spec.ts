import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { minimalPdf } from "../tests/helpers/pdf";
import { shot, signIn, skipAvatarStep } from "./helpers";

/**
 * Scenario C (docs/CHAT_PARITY.md 15.2: CP-11, CP-12): a QCM generated from an attached PDF, answered with the keyboard
 * only; the score is announced and posted to the conversation as the person's message; after a reload the answers are
 * still there; another model then reads the score. Flashcards: turned over and sorted with the keyboard, the summary
 * posted and kept. Simulated provider (AI_FAKE_PROVIDER=true): "[[quiz]]" builds a QCM from the attached file's text,
 * "[[flashcards]]" cards; every answer lists the results it received.
 */
const run = Date.now().toString(36);
const owner = `study-owner-${run}@demo.local`;

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
const answers = () => page.locator("main article");
const composer = () => page.getByRole("textbox", { name: "Écrivez votre message…" });

async function send(text: string) {
  const before = await answers().count();
  await composer().fill(text);
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(answers()).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  return answers().last();
}

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR" });
  page = await context.newPage();
});
test.afterAll(async () => context.close());

test("a QCM made from an attached PDF, answered with the keyboard only: the score is announced and posted", async () => {
  await signIn(page, owner);
  await page.getByLabel("Votre nom").fill("Hugo Bernard");
  await page.getByLabel("Nom de l'entreprise").fill(`Atelier Quiz ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Continuer" }).click();
  await page.goto("/chat");

  await page.locator('input[type="file"]').setInputFiles({
    name: "procedure.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(minimalPdf("La reunion de lancement a lieu le 3 mars.", "Le budget du projet est de 12000 euros.", "Chaque facture est payee sous 30 jours.")),
  });
  await expect(page.getByText("procedure.pdf")).toBeVisible();
  const answer = await send("Fais-moi un QCM sur ce document [[quiz]]");
  const quiz = answer.getByTestId("quiz");
  await expect(quiz.getByRole("heading", { name: "[TEST] Quiz — procedure.pdf" })).toBeVisible({ timeout: 20_000 });
  await expect(quiz.getByRole("group")).toHaveCount(4);
  await expect(quiz).toContainText("La reunion de lancement a lieu le 3 mars.");
  await expect(quiz.getByRole("button", { name: "Valider mes réponses" })).toBeDisabled();

  // Keyboard only. Q1: the first choice (right). Q2: the second (right). Q3: the second (wrong: the third is right).
  // Q4 (several answers): the first and the third (right).
  await quiz.getByRole("radio").first().focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(quiz.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await page.keyboard.press("Tab");
  await expect(quiz.getByRole("button", { name: "Valider mes réponses" })).toBeFocused();
  await page.keyboard.press("Enter");

  const score = quiz.getByRole("status");
  await expect(score).toHaveAttribute("aria-live", "polite");
  await expect(score).toHaveText("Score : 3 sur 4");
  await expect(quiz.getByText("Réponse incorrecte")).toHaveCount(1);
  await expect(quiz.getByText("Réponse attendue : C")).toBeVisible();
  // The same button now starts again: the keyboard stayed where it was.
  await expect(quiz.getByRole("button", { name: "Recommencer" })).toBeFocused();
  await expect(quiz.getByText("Réponses enregistrées dans la conversation")).toBeVisible({ timeout: 10_000 });
  const card = page.getByTestId("my-message").last().getByTestId("result-card");
  await expect(card).toContainText("Quiz · [TEST] Quiz — procedure.pdf");
  await expect(card).toContainText("3 / 4");
  await shot(page, "152-quiz-answered");
});

test("after a reload the answers are still there; another model reads the score", async () => {
  await page.reload();
  const quiz = page.getByRole("main").getByTestId("quiz");
  await expect(quiz.getByRole("status")).toHaveText("Score : 3 sur 4", { timeout: 20_000 });
  await expect(quiz.getByRole("radio", { checked: true })).toHaveCount(3);
  await expect(quiz.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await expect(page.getByRole("main").getByTestId("result-card")).toContainText("3 / 4");

  await page.getByRole("button", { name: "Choisir le modèle" }).click();
  await page.getByRole("menuitem", { name: /Sonnet 5.5/ }).click();
  const next = await send("Qu'est-ce que je dois revoir ?");
  await expect(next).toContainText("Simulated answer from claude-sonnet-5-5");
  await expect(next).toContainText('Results received: quiz "[TEST] Quiz — procedure.pdf"');
  await expect(next).toContainText(": 3 / 4");
});

test("flashcards: turned over and sorted with the keyboard; the summary is announced, posted and kept", async () => {
  const answer = await send("Des cartes pour réviser [[flashcards]]");
  const cards = answer.getByTestId("flashcards");
  await expect(cards).toContainText("Carte 1 sur 2", { timeout: 20_000 });
  const card = cards.getByRole("button", { name: /Recto/ });
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(cards.getByRole("button", { name: /Verso/ })).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(cards.getByRole("button", { name: "Je savais" })).toBeFocused();
  await page.keyboard.press("Enter");
  // The next card takes the keyboard.
  await expect(cards).toContainText("Carte 2 sur 2");
  await expect(cards.getByRole("button", { name: /Recto/ })).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await expect(cards.getByRole("button", { name: "À revoir" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(cards.getByRole("status")).toHaveText("Terminé : 1 connue(s), 1 à revoir");
  await expect(cards.getByRole("button", { name: "Revoir les cartes à revoir" })).toBeFocused();
  await expect(cards.getByText("Résultat enregistré dans la conversation")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("my-message").last().getByTestId("result-card")).toContainText("1 / 2 connues");
  await shot(page, "152-flashcards-done");

  // Only the card to review comes back.
  await cards.getByRole("button", { name: "Revoir les cartes à revoir" }).click();
  await expect(cards).toContainText("Carte 1 sur 1");

  await page.reload();
  const kept = page.getByRole("main").getByTestId("flashcards");
  await expect(kept.getByRole("status")).toHaveText("Terminé : 1 connue(s), 1 à revoir", { timeout: 20_000 });
});

test("at phone width with reduced motion: the card turns over at once, nothing overflows the page", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const cards = page.getByRole("main").getByTestId("flashcards");
  await cards.getByRole("button", { name: "Revoir les cartes", exact: true }).click();
  const front = cards.locator('[data-face="front"]');
  const back = cards.locator('[data-face="back"]');
  await expect(back).toHaveCSS("opacity", "0");
  await cards.getByRole("button", { name: /Recto/ }).click();
  await expect(back).toHaveCSS("opacity", "1");
  await expect(front).toHaveCSS("opacity", "0");
  await expect(cards.locator("[data-card]")).toHaveCSS("transform", "none");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, "152-phone");
});

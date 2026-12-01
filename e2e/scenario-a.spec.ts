import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { answersIn, chooseModel, sendMessage, shot, startCompany } from "./helpers";

/**
 * Scenario A (Mission 29, FEATURE_MATRIX SCN-A) as one story: multi-LLM document continuity in ONE conversation.
 * ChatGPT makes a quiz from an attached brief (the person answers it: the score is posted to the conversation) and
 * writes an invoice (an artifact, open in the workspace). The person switches to Gemini, then to Claude: each one
 * receives the document as it stands, the posted score and the attached file, and writes the next version of the
 * document from the previous model's version. A reload keeps everything.
 *
 * Simulated provider (AI_FAKE_PROVIDER=true): each answer says what its model received ("[[files]]" lists the attached
 * files from the whole conversation, "[[change]]" writes the open document again from the newest version it received).
 * This proves the platform's continuity across providers, not the quality of real models (FEATURE_MATRIX SCN-A).
 */
const run = Date.now().toString(36);
const owner = `scn-a-${run}@demo.local`;
const BRIEF = "brief-client.txt";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR", viewport: { width: 1440, height: 900 } });
  page = await context.newPage();
});
test.afterAll(async () => context.close());

const panel = () => page.getByTestId("artifact-panel");
const versions = () => panel().getByRole("combobox", { name: "Versions" });
const EDITED = "[TEST] Modifié à la demande.";

test("ChatGPT: a quiz from an attached brief, answered and posted; then the invoice, open in the workspace", async () => {
  await startCompany(page, owner, "Inès Roy", `Atelier Continuité ${run}`);
  await page.goto("/chat");
  await chooseModel(page, /^GPT-6 Luna/);

  await page.locator('input[type="file"]').setInputFiles({
    name: BRIEF,
    mimeType: "text/plain",
    buffer: Buffer.from("La réunion de lancement a lieu le 3 mars.\nLe budget du projet est de 12 000 euros.\nChaque facture est payée sous 30 jours.\n"),
  });
  await expect(page.getByText(BRIEF)).toBeVisible();
  const first = await sendMessage(page, "Fais-moi un QCM sur ce brief [[quiz]]");
  await expect(first).toContainText("Simulated answer from gpt-6-luna");
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);

  // The person answers every question right and validates: the score is posted to the conversation as their message.
  const quiz = first.getByTestId("quiz");
  await expect(quiz.getByRole("group")).toHaveCount(4);
  await quiz.getByRole("group").nth(0).getByRole("radio").nth(0).click();
  await quiz.getByRole("group").nth(1).getByRole("radio").nth(1).click();
  await quiz.getByRole("group").nth(2).getByRole("radio").nth(2).click();
  await quiz.getByRole("group").nth(3).getByRole("checkbox").nth(0).click();
  await quiz.getByRole("group").nth(3).getByRole("checkbox").nth(2).click();
  await quiz.getByRole("button", { name: "Valider mes réponses" }).click();
  await expect(quiz.getByRole("status")).toHaveText("Score : 4 sur 4");
  await expect(quiz.getByText("Réponses enregistrées dans la conversation")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("my-message").last().getByTestId("result-card")).toContainText("4 / 4");

  const invoice = await sendMessage(page, "Prépare la facture de ce client [[invoice]]");
  await expect(invoice).toContainText("Simulated answer from gpt-6-luna");
  await expect(panel()).toBeVisible();
  await expect(panel().getByRole("heading", { level: 2 })).toHaveText("[TEST] Facture — Boulangerie Martin");
  await expect(invoice.getByTestId("artifact-card")).toContainText("Document · version 1");
  await expect(panel()).toContainText("1200");
  await expect(panel()).not.toContainText(EDITED);
});

test("Gemini continues: it receives the document, the posted score and the attached file, and writes version 2", async () => {
  await chooseModel(page, /^Flash(?!-)/);
  const answer = await sendMessage(page, "Ajoute les conditions de paiement du brief [[change]] [[files]]");
  await expect(answer).toContainText("Simulated answer from gemini-flash-latest");
  await expect(answer).toContainText("Open artifact received: facture-test");
  await expect(answer).toContainText(`Results received: quiz "[TEST] Quiz — ${BRIEF}"`);
  await expect(answer).toContainText(": 4 / 4");
  await expect(answer).toContainText(`Files received: ${BRIEF}`);
  // Its new version starts from ChatGPT's document as the model received it (same id, its table kept).
  await expect(versions()).toHaveValue("2");
  await expect(panel()).toContainText("Atelier de cadrage");
  await expect(panel().getByText(EDITED)).toHaveCount(1);
});

test("Claude continues from Gemini's version: version 3, and the score and the file still reach it", async () => {
  await chooseModel(page, /^Sonnet 5\.5/);
  const answer = await sendMessage(page, "Relis tout et termine la facture [[change]] [[files]]");
  await expect(answer).toContainText("Simulated answer from claude-sonnet-5-5");
  await expect(answer).toContainText("Open artifact received: facture-test");
  await expect(answer).toContainText(`Results received: quiz "[TEST] Quiz — ${BRIEF}"`);
  await expect(answer).toContainText(`Files received: ${BRIEF}`);
  // Built on Gemini's version, not on ChatGPT's: both changes are in it.
  await expect(versions()).toHaveValue("3");
  await expect(panel().getByText(EDITED)).toHaveCount(2);
  await shot(page, "scn-a-claude-version-3");
});

test("a reload keeps everything: each answer with its model, the score, the attachment and the three versions", async () => {
  await page.reload();
  await expect(answersIn(page)).toHaveCount(4);
  await expect(answersIn(page).nth(0).locator("header").first()).toContainText("Luna");
  await expect(answersIn(page).nth(1).locator("header").first()).toContainText("Luna");
  await expect(answersIn(page).nth(2).locator("header").first()).toContainText("Flash");
  await expect(answersIn(page).nth(3).locator("header").first()).toContainText("Sonnet");
  await expect(page.getByRole("button", { name: "Choisir le modèle" })).toContainText("Claude");

  await expect(page.getByRole("main").getByTestId("quiz").getByRole("status")).toHaveText("Score : 4 sur 4", { timeout: 20_000 });
  await expect(page.getByRole("main").getByTestId("result-card")).toContainText("4 / 4");
  await expect(page.getByRole("main").getByRole("link", { name: new RegExp(BRIEF.replace(".", "\\.")) })).toBeVisible();

  await expect(answersIn(page).last().getByTestId("artifact-card")).toContainText("version 3");
  await answersIn(page).last().getByTestId("artifact-card").click();
  await expect(versions()).toHaveValue("3");
  await expect(panel().getByText(EDITED)).toHaveCount(2);
  await versions().selectOption("1");
  await expect(panel()).toContainText("Version 1 sur 3");
  await expect(panel()).not.toContainText(EDITED);
});

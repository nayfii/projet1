import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn, skipAvatarStep } from "./helpers";

/**
 * The right panel, Mission 16 (docs/CHAT_PARITY.md 16.2–16.4): the chat edits the artifact open in the workspace, a
 * passage selected in it is changed alone; versions restored, undone and compared (scenario D); PowerPoint and HTML
 * downloads. Simulated provider (AI_FAKE_PROVIDER=true): "[[invoice]]" writes a document, "[[change]]" writes the open
 * artifact again with one line added (only when it is told which one is open), a selected passage comes back followed
 * by " [TEST] revu".
 */
const run = Date.now().toString(36);
const owner = `canvas-owner-${run}@demo.local`;

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
const answers = () => page.locator("main article");
const composer = () => page.getByRole("textbox", { name: "Écrivez votre message…" });
const panel = () => page.getByTestId("artifact-panel");
const versions = () => panel().getByRole("combobox", { name: "Versions" });

async function send(text: string) {
  const before = await answers().count();
  await composer().fill(text);
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(answers()).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  return answers().last();
}

/** Selects an element's text in the page, as a person dragging over it would. */
async function select(target: Locator) {
  await target.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
}

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR" });
  page = await context.newPage();
});
test.afterAll(async () => context.close());

test("16.2 — asking in the chat changes the open document; a selected passage is changed alone", async () => {
  await signIn(page, owner);
  await page.getByLabel("Votre nom").fill("Lina Perret");
  await page.getByLabel("Nom de l'entreprise").fill(`Atelier Canevas ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Continuer" }).click();
  await page.goto("/chat");

  await send("Prépare la facture [[invoice]]");
  await expect(panel()).toContainText("Facture n° 2026-042");

  // "Change it" while the panel is open: the model is told which artifact is open and writes it again under its id.
  const changed = await send("Ajoute une mention en bas [[change]]");
  await expect(changed).toContainText("Open artifact received: facture-test");
  await expect(versions()).toHaveValue("2");
  await expect(panel()).toContainText("[TEST] Modifié à la demande.");

  // A passage selected in the page: "Modifier ce passage", a short request, only that passage changes.
  const page$ = panel().getByTestId("artifact-page");
  await select(page$.locator("p", { hasText: "Client :" }));
  const button = panel().getByTestId("edit-passage");
  await expect(button).toBeVisible();
  // Keyboard: the button is reached and pressed like any other.
  await button.focus();
  await page.keyboard.press("Enter");
  const prompt = panel().getByTestId("passage-prompt");
  await expect(prompt).toContainText("Client : Boulangerie Martin");
  await expect(prompt.getByRole("textbox", { name: "Que faut-il changer dans ce passage ?" })).toBeFocused();
  const before = await answers().count();
  await page.keyboard.type("Plus formel");
  await page.keyboard.press("Enter");
  await expect(answers()).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(prompt).toHaveCount(0, { timeout: 20_000 });
  await expect(versions()).toHaveValue("3");
  await expect(page$).toContainText("Client : Boulangerie Martin [TEST] revu");
  // The rest is as it was.
  await expect(page$).toContainText("Facture n° 2026-042");
  await expect(page$).toContainText("[TEST] Modifié à la demande.");
  await expect(page$.getByRole("table")).toContainText("1200");
  // The person's message quotes the passage; it opens the document.
  const mine = page.getByTestId("my-message").last();
  await expect(mine).toContainText("Passage de « [TEST] Facture — Boulangerie Martin »");
  await expect(mine).toContainText("Client : Boulangerie Martin");
  await expect(mine).toContainText("Plus formel");
  await expect(answers().last().getByTestId("artifact-card")).toContainText("version 3");

  // Escape closes the request without sending anything.
  await select(page$.locator("p", { hasText: "Total HT" }));
  await panel().getByTestId("edit-passage").click();
  await expect(prompt).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(prompt).toHaveCount(0);
  await expect(answers()).toHaveCount(before + 1);

  // After a reload the same versions are there.
  await page.reload();
  await expect(answers().last().getByTestId("artifact-card")).toContainText("version 3");
  await expect(page.getByTestId("my-message").last()).toContainText("Passage de « [TEST] Facture — Boulangerie Martin »");
});

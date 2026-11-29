import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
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

test("16.3 — scenario D: edit, ask the AI, undo and redo, restore, compare, export", async () => {
  await page.goto("/chat");
  await send("Prépare la facture [[invoice]]");
  const page$ = panel().getByTestId("artifact-page");

  // 1. Edited by hand: version 2.
  await panel().getByRole("button", { name: "Modifier" }).click();
  const editor = panel().getByRole("textbox", { name: "Modifier" });
  await editor.fill((await editor.inputValue()).replace("| 2 | 600 | 1200 |", "| 2 | 600 | 999 |"));
  await panel().getByRole("button", { name: "Enregistrer" }).click();
  await expect(versions()).toHaveValue("2");
  await expect(page$.getByRole("table")).toContainText("999");

  // 2. Changed by the AI: version 3.
  await send("Ajoute une mention [[change]]");
  await expect(versions()).toHaveValue("3");
  await expect(page$).toContainText("[TEST] Modifié à la demande.");
  await expect(panel()).toContainText("Version 3 sur 3");

  // 3. Undo: version 2's content back as version 4; the toast offers it again (redo: version 5).
  await panel().getByRole("button", { name: "Annuler la dernière modification" }).click();
  await expect(page.getByText("Dernière modification annulée : retour à la version 2.")).toBeVisible();
  await expect(versions()).toHaveValue("4");
  await expect(page$).not.toContainText("[TEST] Modifié à la demande.");
  await expect(page$.getByRole("table")).toContainText("999");
  await page.getByRole("button", { name: "Rétablir" }).click();
  await expect(versions()).toHaveValue("5");
  await expect(page$).toContainText("[TEST] Modifié à la demande.");

  // 4. Restore version 1: a new version (6) with its content; nothing is rewritten, every version stays.
  await versions().selectOption("1");
  await expect(panel()).toContainText("Version 1 sur 5");
  await panel().getByRole("button", { name: "Restaurer cette version" }).click();
  await expect(page.getByText("Version 1 restaurée : c'est la nouvelle version.")).toBeVisible();
  await expect(versions()).toHaveValue("6");
  await expect(versions().locator("option")).toHaveCount(6);
  await expect(page$.getByRole("table")).toContainText("1200");
  await expect(page$).not.toContainText("[TEST] Modifié à la demande.");
  await expect(page.getByRole("main").getByText("J'ai restauré la version 1 de « [TEST] Facture — Boulangerie Martin ».")).toBeVisible();

  // 5. Compare: from version 5 to version 6 by default — 999 and the AI's line removed, 1200 back.
  await panel().getByRole("button", { name: "Comparer" }).click();
  const compare = panel().getByTestId("version-compare");
  await expect(compare.locator("del").filter({ hasText: "999" })).toBeVisible({ timeout: 10_000 });
  await expect(compare.locator("ins").filter({ hasText: "1200" })).toBeVisible();
  await expect(compare.locator("del").filter({ hasText: "Modifié" })).toBeVisible();
  await expect(compare.getByRole("status")).toContainText("ajouté");
  // Two other versions, chosen by the person: 2 → 3 is the AI's line only.
  await compare.getByRole("combobox").first().selectOption("2");
  await compare.getByRole("combobox").nth(1).selectOption("3");
  await expect(compare.locator("ins").filter({ hasText: "Modifié à la demande." })).toBeVisible();
  await expect(compare.locator("del")).toHaveCount(0);
  await panel().getByRole("button", { name: "Fermer la comparaison" }).click();
  await expect(compare).toHaveCount(0);

  // 6. Ctrl + Z in the panel undoes too (version 5's content back as version 7).
  await panel().getByRole("button", { name: "Comparer" }).focus();
  await page.keyboard.press("Control+z");
  await expect(versions()).toHaveValue("7");
  await expect(page$).toContainText("[TEST] Modifié à la demande.");

  // 7. Export the latest version.
  for (const [label, extension] of [["Word (.docx)", ".docx"], ["PDF", ".pdf"]] as const) {
    await panel().getByRole("button", { name: "Télécharger" }).click();
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: label }).click()]);
    expect(file.suggestedFilename()).toMatch(new RegExp(`facture-boulangerie-martin\\${extension}$`));
  }

  // After a reload every version is there.
  await page.reload();
  await answers().last().getByTestId("artifact-card").click();
  await expect(versions().locator("option")).toHaveCount(7);
  await panel().getByRole("button", { name: "Fermer l'espace de travail" }).click();
});

test("16.3 — at phone width with reduced motion: the versions bar and the comparison fit the screen", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await answers().last().getByTestId("artifact-card").click();
  await expect(panel()).toBeVisible();
  await panel().getByRole("button", { name: "Comparer" }).click();
  await expect(panel().getByTestId("version-compare").locator("ins, del").first()).toBeVisible({ timeout: 10_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(panel().getByRole("button", { name: "Fermer l'espace de travail" })).toBeInViewport();
  await panel().getByRole("button", { name: "Fermer l'espace de travail" }).click();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
});

test("16.4 — a presentation: PowerPoint download and present mode; a document as a web page", async () => {
  await send("Fais une présentation du lancement [[slides]]");
  await expect(panel().getByTestId("artifact-slide")).toContainText("Lancement du produit");

  // PowerPoint, built on our server: one slide per slide.
  await panel().getByRole("button", { name: "Télécharger" }).click();
  const [pptx] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "PowerPoint (.pptx)" }).click()]);
  expect(pptx.suggestedFilename()).toMatch(/lancement-du-produit\.pptx$/);
  const files = unzipSync(new Uint8Array(readFileSync((await pptx.path())!)));
  expect(Object.keys(files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toHaveLength(2);
  expect(strFromU8(files["ppt/slides/slide1.xml"])).toContain("Lancement du produit");

  // Present: the deck over the whole screen, the keyboard moves through it, Escape comes back to the same slide.
  await panel().getByRole("button", { name: "Présenter" }).click();
  const presenter = page.getByTestId("slides-presenter");
  await expect(presenter).toBeVisible();
  await expect(presenter).toContainText("Lancement du produit");
  await page.keyboard.press("ArrowRight");
  await expect(presenter).toContainText("Calendrier");
  await expect(presenter).toContainText("2 / 2");
  await page.keyboard.press("Escape");
  await expect(presenter).toHaveCount(0);
  await expect(panel().getByTestId("artifact-slide")).toContainText("Calendrier");
  await expect(panel().getByRole("button", { name: "Présenter" })).toBeFocused();
  // The workspace stays open (Escape left the presentation only).
  await expect(panel()).toBeVisible();

  // A document as a web page: escaped text, no script, nothing loaded.
  await send("Prépare la facture [[invoice]]");
  await expect(panel().getByTestId("artifact-page")).toContainText("Facture n° 2026-042");
  await panel().getByRole("button", { name: "Télécharger" }).click();
  const [html] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Page HTML (.html)" }).click()]);
  expect(html.suggestedFilename()).toMatch(/facture-boulangerie-martin\.html$/);
  const pageText = readFileSync((await html.path())!, "utf8");
  expect(pageText).toContain('http-equiv="Content-Security-Policy"');
  expect(pageText).toContain("Facture n° 2026-042");
  expect(pageText).not.toContain("<script");
});

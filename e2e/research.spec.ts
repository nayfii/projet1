import { writeFileSync } from "node:fs";
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { shot, signIn, skipAvatarStep } from "./helpers";

/**
 * Deep research (docs/CHAT_PARITY.md 17.4, CP-35): "Recherche approfondie" in the "+" menu; the plan written by a light
 * model, read and edited by keyboard (a search changed, one removed, one added); its estimated cost in the same dialog as
 * Confronter's; the progress of each search and of the report, announced to screen readers; the report as a document
 * in the workspace on the right, with its pages under the answer and as a PDF; Stop during a research. Simulated
 * provider (AI_FAKE_PROVIDER=true): three searches, each with one web search and two pages (one shared by all);
 * "[[slow]]" in a search makes it last about 6 seconds.
 */
const run = Date.now().toString(36);
const owner = `research-${run}@demo.local`;

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
const answers = () => page.locator("main article");
const composer = () => page.getByRole("textbox", { name: /Écrivez votre message…|Quelle question faut-il approfondir/ });
const dialog = () => page.getByRole("dialog", { name: "Recherche approfondie" });
const panel = () => page.getByTestId("artifact-panel");

async function researchMode() {
  await page.getByRole("button", { name: "Ajouter des fichiers et plus" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Recherche approfondie" }).click();
  await expect(page.getByRole("button", { name: "Quitter la recherche approfondie" })).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 900 } });
  page = await context.newPage();
});
test.afterAll(async () => context.close());

test("plan edited by keyboard → estimate → progress → report in the workspace → PDF", async () => {
  await signIn(page, owner);
  await page.getByLabel("Votre nom").fill("Hugo Bernard");
  await page.getByLabel("Nom de l'entreprise").fill(`Atelier Recherche ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Continuer" }).click();
  await page.goto("/chat");

  await researchMode();
  await expect(page.getByRole("textbox", { name: "Écrivez votre message…" })).toHaveAttribute("placeholder", "Quelle question faut-il approfondir ?");
  await composer().fill("Le marché des vélos cargo à Lyon");
  await page.keyboard.press("Enter");

  // The plan: written by the light model, nothing sent to the chat yet.
  await expect(dialog()).toBeVisible();
  const title = dialog().getByLabel("Titre du rapport");
  await expect(title).toHaveValue("[TEST] Recherche : Le marché des vélos cargo à Lyon", { timeout: 20_000 });
  await expect(answers()).toHaveCount(0);
  const steps = dialog().getByRole("textbox", { name: /^Recherche \d$/ });
  await expect(steps).toHaveCount(3);
  await expect(dialog().getByText(/^Coût estimé : environ \d+ crédits$/)).toBeVisible();
  const cost = Number(/(\d+)/.exec((await dialog().getByText(/^Coût estimé/).textContent())!)![1]);
  await expect(dialog().getByText(/Au plus 300 crédits par recherche approfondie/)).toBeVisible();
  await expect(dialog().getByText(/qui peut les traiter hors de l'Union européenne/)).toBeVisible();
  await shot(page, "174-research-plan");

  // By keyboard: change the second search, remove the third, add one; the estimate follows the number of searches.
  await dialog().getByRole("textbox", { name: "Recherche 2" }).focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Nombre de livraisons à vélo à Lyon en 2026");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(dialog().getByRole("button", { name: "Retirer la recherche 3" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(steps).toHaveCount(2);
  await expect(dialog().getByText(/^Coût estimé/)).not.toHaveText(`Coût estimé : environ ${cost} crédits`);
  await dialog().getByRole("button", { name: "Ajouter une recherche" }).click();
  await expect(dialog().getByRole("textbox", { name: "Recherche 3" })).toBeFocused();
  // "[[slow]]": this search lasts about 6 seconds in test mode, so its progress can be seen while the others are done.
  await page.keyboard.type("Aides de la métropole pour les vélos cargo [[slow]]");
  await expect(dialog().getByText(/^Coût estimé/)).toHaveText(`Coût estimé : environ ${cost} crédits`);

  // Run: the dialog closes, the first progress line comes at once, each search then the report.
  const runButton = dialog().getByRole("button", { name: `Lancer (≈ ${cost} crédits)` });
  // Measured in the page: the click on "Lancer" → the first progress line drawn.
  await page.evaluate(() => {
    const w = window as unknown as { __run?: number; __progress?: number };
    document.addEventListener("click", () => (w.__run ??= performance.now()), { capture: true, once: true });
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-testid="research-progress"] li')) {
        w.__progress = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(document.body, { subtree: true, childList: true });
  });
  await runButton.click();
  await expect(dialog()).toHaveCount(0);
  const progress = page.getByTestId("research-progress");
  await expect(progress).toBeVisible({ timeout: 10_000 });
  const firstLineMs = await page.evaluate(() => {
    const w = window as unknown as { __run?: number; __progress?: number };
    return Math.round((w.__progress ?? NaN) - (w.__run ?? NaN));
  });
  await expect(progress.getByRole("listitem")).toHaveCount(4);
  await expect(progress.getByRole("status")).toHaveAttribute("aria-live", "polite");
  await expect(progress).toContainText("Nombre de livraisons à vélo à Lyon en 2026");
  // Two searches done, the slow one still running, the report waiting; said to screen readers.
  await expect(progress.locator('[data-status="complete"]')).toHaveCount(2);
  await expect(progress.locator('[data-status="running"]')).toHaveCount(1);
  await expect(progress.getByRole("status")).toHaveText("2 sur 3 recherches terminées");
  await shot(page, "175-research-progress");

  // The report opens on the right; the answer lists the pages, each once.
  await expect(panel()).toBeVisible({ timeout: 30_000 });
  await expect(panel().getByRole("heading", { name: "Synthèse" })).toBeVisible();
  await expect(panel()).toContainText("[TEST] Rapport simulé");
  const answer = answers().last();
  await expect(answer).toContainText("Rapport de recherche approfondie : 3 recherches, 4 pages consultées.");
  const sources = answer.getByTestId("web-sources");
  await expect(sources.getByRole("link")).toHaveCount(4);
  await expect(sources.getByRole("link", { name: /Page commune/ })).toHaveCount(1);
  await expect(page.getByTestId("research-progress")).toHaveCount(0);
  await shot(page, "176-research-report");

  // PDF of the report.
  await panel().getByRole("button", { name: "Télécharger" }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "PDF" }).click()]);
  expect(file.suggestedFilename()).toMatch(/\.pdf$/);
  // After a reload the report and its pages are there.
  await page.reload();
  await expect(answers().last().getByTestId("web-sources").getByRole("link")).toHaveCount(4);
  await expect(answers().last().getByTestId("artifact-card")).toBeVisible();
  if (process.env.M17A_OUT) writeFileSync(process.env.M17A_OUT, JSON.stringify({ firstLineMs }));
  console.log("research first progress line (click → visible)", firstLineMs, "ms");
});

test("Stop during a research: the searches end, no report, the answer says it stopped", async () => {
  await researchMode();
  await composer().fill("Les loyers de bureaux à Nantes [[slow]]");
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(dialog().getByLabel("Titre du rapport")).toHaveValue(/\[TEST\] Recherche/, { timeout: 20_000 });
  await dialog().getByRole("button", { name: /^Lancer \(≈ \d+ crédits\)$/ }).click();
  const progress = page.getByTestId("research-progress");
  await expect(progress).toBeVisible({ timeout: 10_000 });
  await expect(progress.locator('[data-status="running"]').first()).toBeVisible();
  await page.getByRole("button", { name: "Arrêter la réponse" }).click();
  const answer = answers().last();
  await expect(answer).toContainText("Réponse interrompue.", { timeout: 15_000 });
  await expect(answer.getByTestId("artifact-card")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Envoyer", exact: true })).toBeVisible();
  // After a reload it stays stopped (our server ended it).
  await page.reload();
  await expect(answers().last()).toContainText("Réponse interrompue.", { timeout: 15_000 });
});

test("phone width, dark, reduced motion: the dialog and the progress fit", async ({ browser }) => {
  const phone = await browser.newContext({ locale: "fr-FR", viewport: { width: 390, height: 844 }, colorScheme: "dark", reducedMotion: "reduce", hasTouch: true });
  const p = await phone.newPage();
  await signIn(p, owner);
  await p.goto("/chat");
  await p.getByRole("button", { name: "Ajouter des fichiers et plus" }).click();
  await p.getByRole("menuitemcheckbox", { name: "Recherche approfondie" }).click();
  await p.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Les salons professionnels du vélo en 2027 [[slow]]");
  await p.getByRole("button", { name: "Envoyer", exact: true }).click();
  const d = p.getByRole("dialog", { name: "Recherche approfondie" });
  await expect(d.getByLabel("Titre du rapport")).toHaveValue(/\[TEST\]/, { timeout: 20_000 });
  const box = await d.boundingBox();
  expect(box!.width).toBeLessThanOrEqual(390);
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(p, "177-research-plan-phone-dark");
  await d.getByRole("button", { name: /^Lancer \(≈ \d+ crédits\)$/ }).click();
  await expect(p.getByTestId("research-progress")).toBeVisible({ timeout: 10_000 });
  await shot(p, "178-research-progress-phone-dark");
  await expect(p.locator("main article").last()).toContainText("Rapport de recherche approfondie", { timeout: 30_000 });
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(p, "179-research-report-phone-dark");
  await phone.close();
});

import { test, expect, type Page } from "@playwright/test";
import { signIn, skipAvatarStep } from "./helpers";

/**
 * Motion checks (CLAUDE.md §14, docs/MOTION.md, docs/MOTION_AUDIT.md — Mission 27c): the chat's right panel comes in
 * from its edge once per opening, and with reduced motion it is there at once, in place; loops are still with reduced
 * motion; a tab's content switches at once (no entrance replayed on a frequent action); the panel opens from the
 * keyboard. Simulated provider (AI_FAKE_PROVIDER=true): "[[invoice]]" writes a document that opens in the panel.
 */
const run = Date.now().toString(36);

test.describe.configure({ mode: "serial" });

const style = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => {
    const s = getComputedStyle(el);
    return { opacity: s.opacity, transform: s.transform, animation: s.animationName, duration: s.animationDuration };
  });

test("the right panel slides in once, is still with reduced motion, opens from the keyboard; tabs switch at once", async ({ page }) => {
  await signIn(page, `motion-${run}@demo.local`);
  await page.getByLabel("Votre nom").fill("Inès Motion");
  await page.getByLabel("Nom de l'entreprise").fill(`Mouvement ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Continuer" }).click();
  await page.goto("/chat");
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Prépare la facture [[invoice]]");
  await page.getByRole("button", { name: "Envoyer" }).click();
  const panel = page.getByTestId("artifact-panel");
  await expect(panel).toContainText("Facture n° 2026-042", { timeout: 20_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  const workspace = "aside:has([data-testid='artifact-panel'])";
  const card = page.getByTestId("artifact-card").first();
  const close = async () => {
    await panel.getByRole("button", { name: "Fermer l'espace de travail" }).click();
    await expect(panel).toHaveCount(0);
  };

  // Full motion: it comes in from its edge (transform and opacity only), then rests in place.
  await close();
  await card.click();
  expect((await style(page, workspace)).animation).toBe("panel-in");
  await expect.poll(async () => (await style(page, workspace)).opacity).toBe("1");
  expect((await style(page, workspace)).transform).toBe("none");

  // Reduced motion: there at once, in place; loops do one 1 ms cycle and stay visible.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await close();
  await card.click();
  const reduced = await style(page, workspace);
  expect(reduced.opacity).toBe("1");
  expect(reduced.transform).toBe("none");
  const pulse = await page.evaluate(() => {
    const dot = document.createElement("span");
    dot.className = "motion-pulse";
    document.body.appendChild(dot);
    const s = getComputedStyle(dot);
    const out = { duration: s.animationDuration, count: s.animationIterationCount };
    dot.remove();
    return out;
  });
  expect(pulse).toEqual({ duration: "0.001s", count: "1" });
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // The keyboard: the card is reached and opened with Enter.
  await close();
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  await expect.poll(async () => (await style(page, workspace)).opacity).toBe("1");

  // A workflow's panel tabs: the content switches at once (no entrance on each switch).
  await page.goto("/workflows");
  await page.getByTestId("template-meeting_minutes").click();
  await page.getByRole("button", { name: "Créer" }).click();
  await expect(page.getByTestId("workflow-editor")).toBeVisible();
  await page.getByTestId("node-ai.summarize").click();
  await page.getByRole("tab", { name: "Cendr AI" }).click();
  await page.getByRole("tab", { name: "Réglages" }).click();
  const settings = page.locator("#wf-tabpanel-settings");
  await expect(settings).toBeVisible();
  expect(await settings.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
});

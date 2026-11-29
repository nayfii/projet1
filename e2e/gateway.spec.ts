import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { shot, signIn, skipAvatarStep } from "./helpers";

/**
 * Missions 09–10 in a real browser against the production build (AI_FAKE_PROVIDER=true): when the provider of
 * the model someone chose is down, the company decides whether another allowed model may answer
 * (Administration → Modèles); the answer then says so in one line under it, also after a reload. Our team sees
 * each model's outages and timings in our console.
 */
const run = Date.now().toString(36);
const owner = `gateway-owner-${run}@demo.local`;

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR" });
  page = await context.newPage();
});
test.afterAll(async () => context.close());

const composer = () => page.getByRole("textbox", { name: "Écrivez votre message…" });
const answers = () => page.locator("article");

async function send(text: string) {
  const before = await answers().count();
  await composer().fill(text);
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(answers()).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
}

test("an outage of the chosen model is explained when the company has not allowed a stand-in", async () => {
  await signIn(page, owner);
  await page.getByLabel("Votre nom").fill("Camille Durand");
  await page.getByLabel("Nom de l'entreprise").fill(`Relais ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.goto("/chat");
  await page.getByRole("button", { name: "Choisir le modèle" }).click();
  await page.getByRole("menuitem", { name: /Sonnet 5.5/ }).click();
  await send("[[fail:unavailable@anthropic]] Rédige un mot de bienvenue");
  await expect(answers().last().getByRole("alert")).toContainText("Claude ne répond pas pour le moment");
  await expect(page.getByTestId("fallback-note")).toHaveCount(0);
});

test("allowed by an admin: another model answers, and the answer says which in one line", async () => {
  await page.goto("/admin/models");
  const toggle = page.getByRole("switch", { name: "Relais si le modèle choisi est indisponible" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(page.getByText("Enregistré").first()).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  await page.goto("/chat");
  await page.getByRole("button", { name: "Choisir le modèle" }).click();
  await page.getByRole("menuitem", { name: /Sonnet 5.5/ }).click();
  await send("[[fail:unavailable@anthropic]] Rédige un mot de bienvenue");
  const answer = answers().last();
  await expect(answer).toContainText("[TEST] Simulated answer from");
  await expect(answer).not.toContainText("claude-sonnet-5-5");
  await expect(answer.getByTestId("fallback-note")).toContainText(/Claude Sonnet 5\.5 indisponible : réponse par (ChatGPT|Gemini) /);
  await expect(answer.getByRole("alert")).toHaveCount(0);
  await shot(page, "m09-fallback-note");

  // Saved with the answer: the same after a reload.
  await page.reload();
  await expect(answers().last().getByTestId("fallback-note")).toContainText("Claude Sonnet 5.5 indisponible : réponse par");
});

test("our console shows each model's outages and timings", async ({ browser }) => {
  const admin = await browser.newContext({ locale: "fr-FR" });
  const console = await admin.newPage();
  await signIn(console, "platform@demo.local");
  await console.goto("/platform/health");
  const card = console.getByTestId("model-health");
  await expect(card).toContainText("Par modèle (24 heures)");
  await expect(console.getByTestId("model-health-claude-sonnet-5-5")).toContainText("Sonnet 5.5");
  await admin.close();
});

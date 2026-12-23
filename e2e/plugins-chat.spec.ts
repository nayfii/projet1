import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { shot, signIn, skipAvatarStep } from "./helpers";

/**
 * Plugins in the chat (Missions 18 and 20), in a real browser against the production build, with the
 * SIMULATED plugin provider ("Applis de test", test mode only: AI_FAKE_PROVIDER=true on a local address) and
 * the simulated model, which calls our tool when the message says "[[plugin…]]". The server under test needs
 * INTEGRATIONS_ENCRYPTION_KEY (a throwaway local value is enough) to seal the connection's tokens; without it,
 * the catalogue says the test apps are not ready and this spec stops there.
 */
const run = Date.now().toString(36);
const owner = `plugins-chat-${run}@demo.local`;

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
/** The test apps could be connected (the server under test has INTEGRATIONS_ENCRYPTION_KEY). */
let connected = false;
const NO_KEY = "INTEGRATIONS_ENCRYPTION_KEY is not set on the server under test: the test apps cannot be connected.";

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

test("the catalogue: categories, permissions in plain words, honest statuses, and the test apps connected in one click", async () => {
  await signIn(page, owner);
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill(`Lumen Apps ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.goto("/integrations");
  const main = page.getByRole("main");

  // By category; the real providers our team has not set up say so; entries beyond P0 are "Bientôt" only.
  await expect(main.getByRole("heading", { name: "Messagerie et agenda", level: 2 })).toBeVisible();
  await expect(main.getByRole("heading", { name: "CRM et ventes", level: 2 })).toBeVisible();
  const google = main.getByTestId("provider-google");
  await expect(google.getByTestId("not-ready")).toHaveText("Bientôt disponible");
  // What it may read and write is one click away, before connecting anything.
  await google.getByRole("button", { name: "Détails" }).click();
  const permissions = page.getByRole("dialog", { name: "Google Workspace" }).getByTestId("permissions");
  await expect(permissions).toContainText("vos e-mails");
  await expect(permissions).toContainText("toujours après votre confirmation");
  await page.keyboard.press("Escape");
  for (const id of ["pipedrive", "salesforce", "zoom"]) {
    const card = main.getByTestId(`provider-${id}`);
    await expect(card.getByTestId("not-ready")).toHaveText("Bientôt disponible");
    await expect(card.getByRole("button")).toHaveCount(0);
  }

  const test_ = main.getByTestId("provider-simulated");
  await expect(main.getByTestId("test-plugins")).toContainText("Mode test (jamais visible par les clients)");
  if (!(await test_.getByText("Prêt à connecter").isVisible())) {
    test.skip(true, NO_KEY);
  }
  await shot(page, "72-plugins-catalogue");
  await test_.getByRole("button", { name: "Connecter", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Connecter Applis de test" });
  for (const app of ["Boîte mail de test", "Fichiers de test", "Canal de test"]) await dialog.getByText(app, { exact: true }).click();
  await dialog.getByRole("link", { name: "Continuer vers Applis de test" }).click();
  await expect(page.getByText("Applis de test est connecté.")).toBeVisible();
  await expect(test_).toHaveAttribute("data-state", "connected");
  await expect(test_.getByTestId("connections")).toContainText("test@cendr.local");
  await expect(test_.getByTestId("connections")).toContainText("pas encore utilisé");
  connected = true;
});

test("the chat reads a connected app: what was read is cited and can be opened", async () => {
  test.skip(!connected, NO_KEY);
  await page.goto("/chat");
  await send("Résume mes derniers e-mails [[plugin]]");
  const answer = answers().last();
  await expect(answer).toContainText("Apps offered: sim_mail.search");
  await expect(answer).toContainText("D'après vos applis");
  // Hide: the model read placeholders; the person sees the real values back.
  await expect(answer).toContainText("FR76 3000 6000 0112 3456 7890 189");
  const sources = answer.getByTestId("app-sources");
  await expect(sources).toContainText("Depuis vos applis");
  await expect(sources).toContainText("[TEST] Devis Lumen — validé");
  await answer.getByRole("button", { name: "A1", exact: true }).first().click();
  const item = page.getByRole("dialog", { name: "[TEST] Devis Lumen — validé" });
  await expect(item.getByTestId("app-source")).toContainText("le devis de 12 400 € est validé");
  await expect(item.getByRole("link", { name: "Ouvrir dans Boîte mail de test" })).toHaveAttribute("href", "https://example.com/simulated/mail/sim-m1");
  await shot(page, "73-chat-app-source");
  await page.keyboard.press("Escape");
});

test("a write is only proposed: nothing is sent until the person confirms the card", async () => {
  test.skip(!connected, NO_KEY);
  await send('Publie le point d\'étape sur le canal [[plugin:sim_chat.post {"channel":"C-general","text":"Point d\'étape : maquettes prêtes lundi"}]]');
  const answer = answers().last();
  const card = answer.getByTestId("app-action");
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("data-status", "pending");
  await expect(card).toContainText("Publier un message · Canal de test");
  await expect(card).toContainText("ceci publie un message visible par d'autres");
  await expect(card).toContainText("Point d'étape : maquettes prêtes lundi");
  await expect(card).toContainText("Rien ne part tant que vous n'avez pas confirmé");
  await shot(page, "74-chat-app-write");
  await card.getByTestId("app-action-confirm").click();
  await expect(card).toHaveAttribute("data-status", "done");
  await expect(card.getByTestId("app-action-status")).toHaveText("Fait");
  await expect(card.getByRole("link", { name: "Ouvrir dans Canal de test" })).toBeVisible();
  // Kept after a reload: confirmed once, never asked again.
  await page.reload();
  const kept = answers().last().getByTestId("app-action");
  await expect(kept).toHaveAttribute("data-status", "done");
  await expect(kept.getByTestId("app-action-confirm")).toHaveCount(0);

  // Another proposal, cancelled: nothing runs.
  await send('Publie aussi [[plugin:sim_chat.post {"channel":"C-general","text":"Brouillon à ne pas envoyer"}]]');
  const other = answers().last().getByTestId("app-action");
  await other.getByTestId("app-action-cancel").click();
  await expect(other).toHaveAttribute("data-status", "cancelled");
  await expect(other.getByTestId("app-action-status")).toHaveText("Annulé");
});

test("a plugin the Owner switches off is no longer offered to the AI; the card shows the last synchronisation", async () => {
  test.skip(!connected, NO_KEY);
  await page.goto("/integrations");
  const card = page.getByRole("main").getByTestId("provider-simulated");
  await expect(card.getByTestId("connections")).toContainText("dernière synchronisation");
  await card.getByRole("switch", { name: "Autoriser Applis de test dans l'entreprise" }).click();
  await expect(card.getByTestId("not-ready")).toHaveText("Désactivé par votre entreprise");
  await page.goto("/chat");
  await send("Résume mes derniers e-mails [[plugin]]");
  const answer = answers().last();
  await expect(answer).toContainText("[TEST] Simulated answer");
  await expect(answer).not.toContainText("Apps offered");
  await expect(answer.getByTestId("app-sources")).toHaveCount(0);
  // On again for the rest of the suite.
  await page.goto("/integrations");
  await page.getByRole("main").getByTestId("provider-simulated").getByRole("switch", { name: "Autoriser Applis de test dans l'entreprise" }).click();
  await expect(page.getByRole("main").getByTestId("provider-simulated")).toHaveAttribute("data-state", "connected");
});

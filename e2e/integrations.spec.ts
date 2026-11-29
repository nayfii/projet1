import { test, expect, type Browser } from "@playwright/test";
import { execSync } from "node:child_process";
import pg from "pg";
import { shot, signIn, skipAvatarStep } from "./helpers";

/**
 * Plugins in a real browser: the customers' page (one card per app, honest about what is not set up)
 * and our console's Plugins page (our team registers an app once; customers can then connect it).
 *
 * The second test enters a made-up Slack app in our console. It needs INTEGRATIONS_ENCRYPTION_KEY on the
 * server under test (a throwaway local value is enough); without it, it checks what our console says
 * instead and stops there. The made-up app is removed at the end (and by afterAll if a step failed).
 */
const run = Date.now().toString(36);
const ownerEmail = `integ-owner-${run}@demo.local`;
const slackId = `e2e-slack-${run}`;
const slackSecret = `e2e-secret-${run}-do-not-show`;

async function removeTestApp() {
  const status = JSON.parse(execSync("supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString()) as { DB_URL: string };
  const db = new pg.Client({ connectionString: status.DB_URL });
  await db.connect();
  try {
    await db.query("delete from public.integration_provider_apps where provider = 'slack' and client_id = $1", [slackId]);
  } finally {
    await db.end();
  }
}

test.afterAll(removeTestApp);

async function ownerPage(browser: Browser) {
  const page = await (await browser.newContext({ locale: "fr-FR" })).newPage();
  await signIn(page, ownerEmail);
  return page;
}

test("customers see one card per plugin, what Cendr does with it, and honestly what is not set up", async ({ page }) => {
  await signIn(page, ownerEmail);
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill(`Lumen ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Passer" }).click();

  // Reachable from the left menu, and from Applis.
  await page.goto("/apps");
  await expect(page.getByRole("navigation").getByRole("link", { name: "Plugins" })).toHaveAttribute("href", "/integrations");
  await page.getByRole("main").getByRole("link", { name: "Plugins" }).click();
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Plugins", level: 1 })).toBeVisible();
  for (const name of ["Google Workspace", "Microsoft 365", "Slack", "Notion", "Canva", "HubSpot"]) {
    await expect(main.getByRole("heading", { name, exact: true })).toBeVisible();
  }

  // Nothing real is set up on the test server: every card says "Bientôt disponible", no button that cannot
  // work. (Only the simulated "Applis de test" of test mode, in its own section, can be connected here.)
  const google = main.getByTestId("provider-google");
  await expect(google).toContainText("Lire vos e-mails, votre agenda et vos fichiers Drive");
  await expect(google.getByTestId("not-ready")).toHaveText("Bientôt disponible");
  const real = main.locator('[data-testid^="category-"]');
  await expect(real.getByRole("button", { name: "Connecter", exact: true })).toHaveCount(0);
  await expect(real.getByRole("link", { name: "Connecter", exact: true })).toHaveCount(0);
  await expect(main.getByTestId("provider-hubspot")).toContainText("Bientôt disponible");
  await shot(page, "70-integrations");

  // The details: what Cendr can do, read or write, and the limits.
  await google.getByRole("button", { name: "Détails" }).click();
  const details = page.getByRole("dialog", { name: "Google Workspace" });
  await expect(details).toContainText("Envoyer un e-mail");
  await expect(details).toContainText("vérification de sécurité de Google");
  await expect(details).toContainText("l'équipe Cendr termine sa mise en place");
  await details.getByRole("button", { name: "Fermer" }).first().click();
  await main.getByTestId("provider-canva").getByRole("button", { name: "Détails" }).click();
  await expect(page.getByRole("dialog", { name: "Canva" })).toContainText("ne permet pas d'écrire du contenu");
  await page.keyboard.press("Escape");

  // Back from a provider: a toast says it worked, and the address is cleaned.
  await page.goto("/integrations?connected=slack");
  await expect(page.getByText("Slack est connecté.")).toBeVisible();
  await expect(page).toHaveURL(/\/integrations$/);

  // In a memory, documents can come from an app; with none connected, the picker says how to connect one.
  await page.goto("/memory");
  await page.getByRole("link", { name: /Mémoire de l'entreprise/ }).click();
  await page.getByRole("tab", { name: /Documents/ }).click();
  await page.getByRole("button", { name: "Depuis une application" }).click();
  await expect(page.getByText("Aucune application de documents n'est connectée pour vous")).toBeVisible();
  await expect(page.getByRole("link", { name: "Connecter une application" })).toHaveAttribute("href", "/integrations");
});

test("our team sets a plugin up from our console; customers can then connect it in one click", async ({ browser }) => {
  const admin = await (await browser.newContext({ locale: "fr-FR" })).newPage();
  await signIn(admin, "platform@demo.local");
  await admin.goto("/platform");
  await admin.getByRole("navigation").getByRole("link", { name: "Plugins" }).click();
  const panel = admin.getByRole("main");
  await expect(panel.getByRole("heading", { name: "Plugins", level: 1 })).toBeVisible();

  const slack = panel.getByTestId("plugin-setup-slack");
  await expect(slack.getByTestId("plugin-redirect")).toHaveText(/\/api\/integrations\/slack\/callback$/);
  await expect(slack.getByTestId("plugin-scopes")).toContainText("chat:write");
  await expect(slack.getByRole("link", { name: "Ouvrir Slack API" })).toHaveAttribute("href", "https://api.slack.com/apps");
  await expect(slack).toContainText("Bot Token Scopes");
  await expect(slack.getByText("À configurer", { exact: true })).toBeVisible();
  await expect(slack.getByRole("button", { name: "Vérifier" })).toBeDisabled();

  if (await panel.getByText("Clé de chiffrement des connexions à définir.").isVisible()) {
    // Without the key nothing can be saved; our console says why and offers a key to copy into Vercel.
    await expect(slack.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await panel.getByRole("button", { name: "Générer une clé" }).click();
    await expect(panel.getByLabel("Clé générée")).toHaveValue(/^[A-Za-z0-9+/=]{64}$/);
    await shot(admin, "71-plugins-console-no-key");
    test.skip(true, "INTEGRATIONS_ENCRYPTION_KEY is not set on the server under test: saving an app is not possible there.");
  }

  await slack.getByLabel("Client ID").fill(slackId);
  await slack.getByLabel("Client secret").fill(slackSecret);
  await slack.getByRole("button", { name: "Enregistrer" }).click();
  await expect(admin.getByText("Slack est enregistré.")).toBeVisible();
  await expect(slack.getByText("Prêt", { exact: true })).toBeVisible();
  await expect(slack.getByTestId("plugin-source")).toContainText("Application enregistrée ici le");
  await expect(slack.getByLabel("Client secret")).toHaveValue("");
  await expect(slack).toContainText("Laissez vide pour le garder");
  // The secret never comes back to the browser, even after a reload.
  await admin.reload();
  expect(await admin.content()).not.toContain(slackSecret);
  // "Vérifier" asks Slack with the made-up app: whatever Slack answers (or not), the outcome is shown.
  await slack.getByRole("button", { name: "Vérifier" }).click();
  await expect(slack.getByTestId("plugin-check")).toContainText("Slack");
  await shot(admin, "71-plugins-console");

  // The Owner now sees Slack ready, and "Connecter" goes to Slack's consent screen with our app.
  const owner = await ownerPage(browser);
  await owner.goto("/integrations");
  const card = owner.getByRole("main").getByTestId("provider-slack");
  await expect(card).toContainText("Prêt à connecter");
  await card.getByRole("button", { name: "Connecter", exact: true }).click();
  const dialog = owner.getByRole("dialog", { name: "Connecter Slack" });
  await expect(dialog.getByRole("radio", { name: /Pour moi/ })).toBeChecked();
  await owner.route("https://slack.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>Slack</title>" }));
  await dialog.getByRole("link", { name: "Continuer vers Slack" }).click();
  await owner.waitForURL(/^https:\/\/slack\.com\/oauth\/v2\/authorize/);
  const consent = new URL(owner.url());
  expect(consent.searchParams.get("client_id")).toBe(slackId);
  expect(consent.searchParams.get("scope")).toBe("channels:read,channels:history,chat:write");
  expect(consent.searchParams.get("redirect_uri")).toMatch(/\/api\/integrations\/slack\/callback$/);
  expect(consent.toString()).not.toContain(slackSecret);

  // The person refuses on Slack's page: back on Plugins with a plain message, nothing connected.
  await owner.goto(`/api/integrations/slack/callback?error=access_denied&state=${consent.searchParams.get("state")}`);
  await expect(owner.getByRole("main").getByRole("alert")).toContainText("L'accès n'a pas été autorisé");

  // The Owner switches Slack off for the company, then on again.
  const allowed = card.getByRole("switch", { name: "Autoriser Slack dans l'entreprise" });
  await allowed.click();
  await expect(card.getByTestId("not-ready")).toHaveText("Désactivé par votre entreprise");
  await allowed.click();
  await expect(allowed).toBeChecked();
  await expect(card).toContainText("Prêt à connecter");

  // Our team removes the made-up app: Slack goes back to "Bientôt disponible" for customers.
  await slack.getByRole("button", { name: "Retirer" }).click();
  await admin.getByRole("dialog", { name: "Retirer l'application Slack ?" }).getByRole("button", { name: "Retirer" }).click();
  await expect(admin.getByText("Slack est retiré.")).toBeVisible();
  await expect(slack.getByText("À configurer", { exact: true })).toBeVisible();
  await owner.reload();
  await expect(card.getByTestId("not-ready")).toHaveText("Bientôt disponible");
  await owner.context().close();
  await admin.context().close();
});

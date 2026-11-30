import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { shot, signIn, skipAvatarStep } from "./helpers";

/**
 * Workflows from the chat and guided mode (CHAT_PARITY 17.2 and 17.3, Mission 22), in a real browser against the
 * production build, with the simulated AI ("[TEST]"):
 * - a wish to repeat in the chat → the "Planifier" card (time in Paris time, the request, the model, where the
 *   result goes, the credits per run) → the workflow is on, the header says "1 tâche planifiée", and "Lancer un
 *   test" posts a test result into the conversation;
 * - "Créer un workflow à partir de cette conversation" → the editor, Cendr AI given the conversation → a graph;
 * - guided mode: a sentence → the graph → the missing connection with the way to Plugins → Tester → Activer,
 *   with the warning first, and nothing on before.
 */
const run = Date.now().toString(36);

test.describe.configure({ mode: "serial" });
let context: BrowserContext;
let page: Page;
let conversationUrl = "";

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 800 } });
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

test("a scheduled task from the chat: the card says it all, the task is on, « Lancer un test » posts into the conversation", async () => {
  await signIn(page, `wf-chat-${run}@demo.local`);
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill(`Lumen Tâches ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await expect(page.getByRole("heading", { name: "Présentez votre entreprise" })).toBeVisible();
  await page.goto("/chat");

  // An ordinary message offers nothing.
  await send("Résume les nouvelles du secteur en trois points");
  await expect(page.getByTestId("schedule-offer")).toHaveCount(0);
  conversationUrl = page.url();

  await send("Chaque lundi à 8 h, résume les nouvelles du secteur");
  const offer = page.getByTestId("schedule-offer");
  await expect(offer).toContainText("Répéter cette demande chaque lundi à 08:00 ?");
  await offer.getByRole("button", { name: "Planifier…" }).click();
  const card = page.getByTestId("schedule-card");
  await expect(card.getByLabel("Demande")).toHaveValue("Résume les nouvelles du secteur");
  await expect(card.getByLabel("Quand")).toHaveValue("weekly");
  await expect(card.getByLabel("Jour")).toHaveValue("1");
  await expect(card.getByLabel("Heure", { exact: true })).toHaveValue("08:00");
  await expect(card).toContainText("Heure de Paris");
  await expect(card).toContainText("Dans cette conversation");
  await expect(card).toContainText(/prochaine fois lundi \d+ \S+ à 08:00/);
  await expect(card.getByTestId("run-estimate")).toContainText("par exécution (estimation)");
  await expect(card).toContainText("Heure approximative");
  await shot(page, "90-chat-schedule-card");

  await card.getByTestId("schedule-confirm").click();
  await expect(card).toContainText("Tâche planifiée");
  await expect(page.getByTestId("scheduled-tasks")).toContainText("1 tâche planifiée");

  // A test posts its result here, marked as a test, without waiting for Monday.
  const before = await answers().count();
  await card.getByTestId("schedule-test").click();
  await expect(card).toContainText("Le résultat du test vient d'arriver dans la conversation", { timeout: 30_000 });
  await expect(answers()).toHaveCount(before + 1);
  const posted = answers().last();
  await expect(posted.getByTestId("scheduled-answer")).toContainText("Test de la tâche · Résume les nouvelles du secteur");
  await expect(posted).toContainText("[TEST]");
  await shot(page, "91-chat-schedule-tested");

  // It is still there after a reload (the header and the posted answer come from our server); not offered again.
  await page.reload();
  await expect(page.getByTestId("scheduled-tasks")).toContainText("1 tâche planifiée");
  await expect(answers().last().getByTestId("scheduled-answer")).toBeVisible();
  await expect(page.getByTestId("schedule-offer")).toHaveCount(0);

  // The header opens the workflow: on, the three steps.
  await page.getByTestId("scheduled-tasks").click();
  await expect(page.getByTestId("workflow-editor")).toBeVisible();
  await expect(page.getByTestId("workflow-status")).toHaveText("Actif");
  for (const type of ["trigger.schedule", "ai.generate", "action.post_conversation"]) await expect(page.getByTestId(`node-${type}`)).toBeVisible();
});

test("a workflow from the conversation: Cendr AI starts from it and proposes a graph", async () => {
  await page.goto(conversationUrl);
  await page.getByRole("button", { name: "Actions sur la conversation" }).click();
  await page.getByRole("menuitem", { name: "Créer un workflow à partir de cette conversation" }).click();
  await expect(page.getByTestId("workflow-editor")).toBeVisible({ timeout: 15_000 });
  const copilot = page.getByTestId("copilot");
  // (The conversation's title, as automatic titles named it.)
  await expect(copilot).toContainText("Crée un workflow à partir de la conversation «");
  await expect(copilot).toContainText("Modifications appliquées au workflow.", { timeout: 20_000 });
  await expect(page.getByTestId("node-ai.generate")).toBeVisible();
  await expect(page.getByTestId("node-action.post_conversation")).toBeVisible();
  await expect(page.getByTestId("workflow-status")).toHaveText("En pause");
  // The address forgets where it came from: a reload does not ask Cendr AI again.
  await expect(page).toHaveURL(/\/workflows\/[0-9a-f-]{36}$/);
  await shot(page, "92-workflow-from-conversation");
});

test("guided mode: a sentence, the graph, the missing connection with the way to Plugins", async () => {
  await page.goto("/workflows");
  await page.getByTestId("guided-start").click();
  await expect(page.getByTestId("workflow-editor")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("guided-intro")).toContainText("Vous l'activez.");
  await page.getByRole("textbox", { name: "Décrivez votre workflow en une phrase…" }).fill("Chaque matin, résume mes e-mails importants");
  await page.getByTestId("copilot").getByRole("button", { name: "Envoyer" }).click();
  const checklist = page.getByTestId("guided-checklist");
  await expect(checklist).toBeVisible({ timeout: 20_000 });
  for (const type of ["trigger.schedule", "app.search_email", "ai.summarize"]) await expect(page.getByTestId(`node-${type}`)).toBeVisible();
  await expect(checklist.getByTestId("guided-steps")).toContainText("Chercher des e-mails");
  const missing = checklist.getByTestId("guided-missing");
  await expect(missing).toContainText("Chercher des e-mails : connectez Gmail ou Outlook");
  await expect(missing.getByRole("link", { name: "Ouvrir Plugins" })).toHaveAttribute("href", "/integrations");
  await expect(checklist.getByTestId("run-estimate")).toContainText("par exécution (estimation)");
  // The workflow took its name from the sentence.
  await expect(page.getByRole("textbox", { name: "Nom" })).toHaveValue("Chaque matin, résume mes e-mails importants");
  await shot(page, "93-workflow-guided-missing");
  // Activer cannot turn on a workflow with a missing connection: it says what is missing.
  await checklist.getByTestId("guided-activate").click();
  await expect(page.getByTestId("issues")).toContainText("Chercher des e-mails");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("workflow-status")).toHaveText("En pause");
});

test("guided mode: Tester runs it in test mode, Activer shows the warning first; nothing is on before", async () => {
  await page.goto("/workflows");
  await page.getByTestId("guided-start").click();
  await expect(page.getByTestId("workflow-editor")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("textbox", { name: "Décrivez votre workflow en une phrase…" }).fill("Chaque vendredi à 17 h, fais le point de la semaine et garde-le dans la Conscience");
  await page.getByTestId("copilot").getByRole("button", { name: "Envoyer" }).click();
  // The proposal writes into the Conscience: Cendr AI asks before applying it, as for any such change.
  await expect(page.getByTestId("copilot")).toContainText("touchent une action qui écrit vers l'extérieur", { timeout: 20_000 });
  await expect(page.getByTestId("guided-checklist")).toHaveCount(0);
  await page.getByTestId("copilot").getByRole("button", { name: "Appliquer" }).click();
  const checklist = page.getByTestId("guided-checklist");
  await expect(checklist).toBeVisible({ timeout: 20_000 });
  for (const type of ["trigger.schedule", "ai.generate", "action.memory_entry"]) await expect(page.getByTestId(`node-${type}`)).toBeVisible();
  await expect(checklist).toContainText("Aucune connexion à ajouter");
  await expect(checklist.getByTestId("guided-steps")).toContainText("Chaque semaine (Vendredi) 17:00");

  await checklist.getByTestId("guided-test").click();
  await expect(checklist).toContainText("Réussi", { timeout: 30_000 });
  // The action was only shown: the test's steps say so.
  await page.getByRole("tab", { name: "Exécutions" }).click();
  await expect(page.getByTestId("run-detail")).toContainText("Simulé (non envoyé)");
  await expect(page.getByTestId("runs-panel").getByTestId("run-estimate")).toContainText("par exécution (estimation)");
  await page.getByRole("tab", { name: "Cendr AI" }).click();
  await expect(page.getByTestId("workflow-status")).toHaveText("En pause");

  await checklist.getByTestId("guided-activate").click();
  await expect(page.getByTestId("play-warnings")).toContainText("Créer ou modifier des données");
  await expect(page.getByTestId("workflow-status")).toHaveText("En pause");
  await shot(page, "94-workflow-guided-warning");
  await page.getByRole("dialog").getByRole("button", { name: "Activer" }).click();
  await expect(page.getByTestId("workflow-status")).toHaveText("Actif", { timeout: 10_000 });
  await expect(checklist).toContainText("Actif");
});

import { execSync } from "node:child_process";
import pg from "pg";
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { openSetup, shot, signIn, skipAvatarStep } from "./helpers";

/**
 * Mission 23 — the agent engine in a real browser against the production build, with the SIMULATED plugin provider
 * ("Applis de test", test mode only) and the simulated model, which calls our tool when the text says "[[plugin…]]".
 *
 * The Owner turns a conversation into an app that uses connected apps (e-mails, files, team messages), sets its
 * highest autonomy per role in Administration → Agents et outils, then runs it:
 * - scenario H: at "Exécuter avec validation" the app prepares an e-mail; nothing is sent until the Owner confirms
 *   its card (also listed in the home's "Aujourd'hui");
 * - scenario L: lowered to "Brouillon", a write is refused and a loop of reads stops at its call limit; on the most
 *   expensive model, a small budget stops the loop before the step that would go past it.
 * The server under test needs INTEGRATIONS_ENCRYPTION_KEY to seal the test connection's tokens (else this spec stops).
 * M23_SHOTS: a folder for the light, dark and phone captures of the new screens.
 */
const run = Date.now().toString(36);
const owner = `agent-engine-${run}@demo.local`;
const SHOTS = process.env.M23_SHOTS;
const NO_KEY = "INTEGRATIONS_ENCRYPTION_KEY is not set on the server under test: the test apps cannot be connected.";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let connected = false;
let toolUrl = "";

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR" });
  page = await context.newPage();
});
test.afterAll(async () => context.close());

const answers = () => page.locator("article");

async function db<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const status = JSON.parse(execSync("supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString()) as { DB_URL: string };
  const client = new pg.Client({ connectionString: status.DB_URL });
  await client.connect();
  try {
    return (await client.query(text, params)).rows as T[];
  } finally {
    await client.end();
  }
}

/** Light, dark and phone captures of what is on screen (the founder's visual check). */
async function capture(name: string, target: Page = page) {
  if (!SHOTS) return;
  const size = target.viewportSize()!;
  for (const scheme of ["light", "dark"] as const) {
    await target.emulateMedia({ colorScheme: scheme });
    // The theme follows the computer: let its colours settle before the capture.
    await target.waitForTimeout(600);
    await target.screenshot({ path: `${SHOTS}/${name}-${scheme}.png`, fullPage: true });
  }
  await target.setViewportSize({ width: 390, height: 844 });
  await target.waitForTimeout(600);
  await target.screenshot({ path: `${SHOTS}/${name}-phone-dark.png`, fullPage: true });
  await target.emulateMedia({ colorScheme: "light" });
  await target.waitForTimeout(600);
  await target.screenshot({ path: `${SHOTS}/${name}-phone-light.png`, fullPage: true });
  await target.setViewportSize(size);
}

async function waitForAnswer(count: number) {
  await expect(answers()).toHaveCount(count, { timeout: 30_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  return answers().last();
}

/** Runs the app from its page with these notes, at this level ("" keeps the highest allowed). */
async function runApp(notes: string, level = "") {
  await page.goto(toolUrl);
  await page.getByRole("combobox", { name: "Client" }).click();
  await page.getByRole("option", { name: "Client A" }).click();
  await page.getByLabel("Notes de réunion *").fill(notes);
  if (level) {
    await page.getByRole("combobox", { name: "Niveau d'autonomie" }).click();
    await page.getByRole("option", { name: level, exact: true }).click();
  }
  await page.getByRole("button", { name: "Lancer", exact: true }).click();
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
  return waitForAnswer(1);
}

test("setup: a company, Client A and the test apps connected", async () => {
  await signIn(page, owner);
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill(`Atelier Agents ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await expect(page.getByRole("heading", { name: "Présentez votre entreprise" })).toBeVisible();
  await page.getByRole("button", { name: "Continuer" }).click();
  await openSetup(page, "client");
  await page.getByLabel("Nom du client").fill("Client A");
  await page.getByRole("button", { name: "Créer le client" }).click();
  await page.waitForURL((url) => url.pathname === "/" || url.pathname === "/chat");

  await page.goto("/integrations");
  const card = page.getByRole("main").getByTestId("provider-simulated");
  if (!(await card.getByText("Prêt à connecter").isVisible())) test.skip(true, NO_KEY);
  await card.getByRole("button", { name: "Connecter", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Connecter Applis de test" });
  for (const app of ["Boîte mail de test", "Fichiers de test", "Canal de test"]) await dialog.getByText(app, { exact: true }).click();
  await dialog.getByRole("link", { name: "Continuer vers Applis de test" }).click();
  await expect(page.getByText("Applis de test est connecté.")).toBeVisible();
  connected = true;
});

test("the Owner turns a conversation into an app that uses connected apps; its form says what it uses and at which level", async () => {
  test.skip(!connected, NO_KEY);
  await page.goto("/chat");
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Prépare les relances clients de la semaine à partir de mes e-mails.");
  await page.getByRole("button", { name: "Envoyer" }).click();
  await waitForAnswer(1);
  await page.getByRole("button", { name: "Actions sur la conversation" }).click();
  await page.getByRole("menuitem", { name: "Transformer en outil" }).click();
  const dialog = page.getByRole("dialog", { name: "Transformer en outil" });
  await expect(dialog.getByLabel("Nom")).toHaveValue("[TEST] Synthèse client", { timeout: 20_000 });
  const apps = dialog.getByTestId("tool-app-tools");
  await expect(apps).toContainText("Applis connectées");
  for (const name of ["E-mails", "Fichiers", "Messages d'équipe"]) await apps.getByRole("checkbox", { name }).click();
  await dialog.getByRole("radio", { name: /Toute l'entreprise/ }).check();
  await dialog.getByRole("button", { name: "Enregistrer l'outil" }).click();
  await expect(page).toHaveURL(/\/apps\/[0-9a-f-]{36}$/);
  toolUrl = page.url();

  const autonomy = page.getByTestId("run-autonomy");
  // A tool that may write somewhere starts at "Exécuter avec validation"; e-mail keeps it there at launch.
  await expect(autonomy.getByRole("combobox", { name: "Niveau d'autonomie" })).toHaveText("Exécuter avec validation");
  await expect(autonomy).toContainText("Chaque envoi ou création attend votre confirmation sur une carte.");
  await expect(autonomy.getByTestId("run-apps")).toHaveText("Utilise : E-mails, Fichiers, Messages d'équipe.");
  await expect(autonomy.getByTestId("run-apps-missing")).toHaveCount(0);
  await autonomy.getByRole("combobox", { name: "Niveau d'autonomie" }).click();
  await expect(page.getByRole("option")).toHaveText(["Observer", "Recommander", "Brouillon", "Exécuter avec validation"]);
  await page.keyboard.press("Escape");
  await shot(page, "m23-run-form");
  await capture("run-form");
});

test("Administration → Agents et outils: the highest level per role, never above the app's ceiling", async () => {
  test.skip(!connected, NO_KEY);
  await page.goto("/admin/agents");
  // A built-in: the e-mail reply stops at "Exécuter avec validation"; the others draft.
  await expect(page.getByText(/Réponse aux e-mails.*Autonomie : Exécuter avec validation/).first()).toBeVisible();
  await expect(page.getByText(/Proposition commerciale.*Autonomie : Brouillon/).first()).toBeVisible();
  await page.getByRole("button", { name: "Adapter Réponse aux e-mails" }).click();
  const adapt = page.getByRole("dialog", { name: "Adapter « Réponse aux e-mails »" });
  await expect(adapt.getByTestId("autonomy-fields")).toContainText("Autonomie maximale par rôle");
  await expect(adapt.getByTestId("autonomy-fields")).toContainText("Par défaut pour cette appli : Exécuter avec validation.");
  await adapt.getByRole("combobox", { name: "Niveau maximal : Membre" }).click();
  await expect(page.getByRole("option").first()).toHaveText("Par défaut");
  await page.keyboard.press("Escape");
  await adapt.getByRole("button", { name: "Annuler" }).click();

  // The team tool: members may at most draft; the Owner keeps the default.
  await page.getByRole("button", { name: "Autonomie de [TEST] Synthèse client" }).click();
  const dialog = page.getByRole("dialog", { name: "Autonomie de « [TEST] Synthèse client »" });
  await expect(dialog.getByTestId("autonomy-cap")).toContainText("ne va jamais au-delà de « Exécuter avec validation »");
  await dialog.getByRole("combobox", { name: "Niveau maximal : Membre" }).click();
  await page.getByRole("option", { name: "Brouillon", exact: true }).click();
  await shot(page, "m23-admin-autonomy");
  await capture("admin-autonomy");
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Autonomie enregistrée.")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Autonomie de [TEST] Synthèse client" }).click();
  await expect(page.getByRole("dialog").getByRole("combobox", { name: "Niveau maximal : Membre" })).toHaveText("Brouillon");
  await expect(page.getByRole("dialog").getByRole("combobox", { name: "Niveau maximal : Propriétaire" })).toHaveText("Par défaut");
  await page.keyboard.press("Escape");
});

test("scenario H: the app prepares an e-mail; nothing is sent until the person confirms its card", async () => {
  test.skip(!connected, NO_KEY);
  const answer = await runApp('Réponds à Jeanne pour confirmer le devis [[plugin:sim_mail.send {"to":["jeanne.martin@example.com"],"subject":"Votre devis","body":"Bonjour Jeanne, le devis est confirmé."}]]');
  const report = answer.getByTestId("agent-run");
  await expect(report).toContainText("Ce que l'appli a fait · Niveau : Exécuter avec validation");
  await expect(report.getByTestId("agent-run-call")).toHaveText(["A préparé « Envoyer un e-mail » (Boîte mail de test) : rien ne part sans votre confirmation sur sa carte"]);
  await expect(report.getByTestId("agent-run-usage")).toContainText("1 action sur 6 au plus");
  await expect(report.getByTestId("agent-run-usage")).toContainText("crédits utilisés sur 300");
  const card = answer.getByTestId("app-action");
  await expect(card).toHaveAttribute("data-status", "pending");
  await expect(card).toContainText("jeanne.martin@example.com");
  await shot(page, "m23-scenario-h-card");
  await capture("scenario-h");
  const conversation = page.url();

  // Where approvals already wait: the home's "Aujourd'hui".
  await page.goto("/");
  await expect(page.getByTestId("home-today").getByRole("listitem").filter({ hasText: "Envoyer un e-mail" })).toBeVisible();

  await page.goto(conversation);
  const kept = answers().last().getByTestId("app-action");
  // Right after the page opens, a click can land before its script runs (lost under a loaded full run): clicked again
  // only while the card still waits and its button is enabled (a click in flight disables it), so it is sent once.
  const confirm = kept.getByTestId("app-action-confirm");
  await expect(async () => {
    if ((await kept.getAttribute("data-status")) === "pending" && (await confirm.isEnabled())) await confirm.click();
    await expect(kept).toHaveAttribute("data-status", "done", { timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await expect(kept.getByTestId("app-action-status")).toHaveText("Fait");
  // The run's report reads the same after a reload.
  await page.reload();
  await expect(answers().last().getByTestId("agent-run")).toContainText("Niveau : Exécuter avec validation");
});

test("scenario L: lowered to Brouillon a write is refused, a loop stops at its limit, then at its budget", async () => {
  test.skip(!connected, NO_KEY);
  const answer = await runApp(`Publie l'annonce [[plugin:sim_chat.post {"channel":"C-general","text":"Lancement"}]] puis cherche partout ${"[[plugin:sim_files.search]] ".repeat(7)}`, "Brouillon");
  const report = answer.getByTestId("agent-run");
  await expect(report).toContainText("Niveau : Brouillon");
  const calls = report.getByTestId("agent-run-call");
  await expect(calls.first()).toHaveText("N'a pas fait « Publier un message » : à ce niveau, l'appli n'écrit jamais dans vos applis");
  await expect(report.locator('[data-outcome="read"]')).toHaveCount(5);
  await expect(calls.last()).toHaveAttribute("data-outcome", "limit");
  await expect(report.getByTestId("agent-run-stopped")).toHaveText("Arrêtée à 6 actions, la limite d'une exécution.");
  await expect(answer.getByTestId("app-action")).toHaveCount(0);
  await shot(page, "m23-scenario-l-steps");
  await capture("scenario-l-steps");

  // The budget: the most expensive model, one call measured, then a budget just above it for a loop of six.
  const id = page.url().split("/").at(-1)!;
  const [settings] = await db<{ agent_run_credits: string }>("select agent_run_credits from public.platform_settings where id");
  await db("update public.conversations set model_choice = 'gpt-6-astra' where id = $1", [id]);
  try {
    await page.reload();
    const composer = page.getByRole("textbox", { name: "Écrivez votre message…" });
    await composer.fill("Encore une recherche [[plugin:sim_files.search]]");
    await page.getByRole("button", { name: "Envoyer" }).click();
    await waitForAnswer(2);
    const [measured] = await db<{ credits: string }>(
      "select credits from public.usage_events where conversation_id = $1 and feature = 'chat' order by created_at desc limit 1",
      [id],
    );
    const budget = Math.ceil(Number(measured.credits) * 1.3 * 100) / 100;
    await db("update public.platform_settings set agent_run_credits = $1 where id", [budget]);
    await composer.fill(`Cherche encore ${"[[plugin:sim_files.search]] ".repeat(6)}`);
    await page.getByRole("button", { name: "Envoyer" }).click();
    await waitForAnswer(3);
    // A run refused before its first step says why after a reload too (its report is kept with the answer).
    await page.reload();
    const stopped = answers().last();
    const last = stopped.getByTestId("agent-run");
    await expect(last.getByTestId("agent-run-stopped")).toHaveAttribute("data-reason", "budget");
    await expect(last.getByTestId("agent-run-stopped")).toContainText("aurait dépassé le budget de");
    await expect(stopped).toContainText("budget de crédits");
    await shot(page, "m23-scenario-l-budget");
    await capture("scenario-l-budget");
  } finally {
    await db("update public.platform_settings set agent_run_credits = $1 where id", [settings.agent_run_credits]);
  }
});

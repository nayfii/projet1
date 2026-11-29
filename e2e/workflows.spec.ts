import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { shot, signIn, skipAvatarStep } from "./helpers";

/**
 * Workflows in a real browser, with the simulated AI ("[TEST]"): start from a template; add, link and
 * remove steps on the canvas; change it with Cendr AI (docked in the side panel); test it (actions
 * shown, never sent); turn it on after the warning, update it while on, pause it; delete it.
 */
const run = Date.now().toString(36);
// The links in our e-mails point at the app's configured address (localhost:3000): a run against
// another address (E2E_BASE_URL, e.g. a second dev server) follows them there.
const base = process.env.E2E_BASE_URL;
const rerouted = Boolean(base && !base.startsWith("http://localhost:3000"));

test.describe.configure({ mode: "serial" });
let context: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 800 } });
  if (rerouted) await context.route(/^http:\/\/localhost:3000\//, (route) => route.fulfill({ status: 302, headers: { location: route.request().url().replace("http://localhost:3000", base!) } }));
  page = await context.newPage();
});
test.afterAll(async () => context.close());

const box = async (l: Locator) => (await l.boundingBox())!;
const apart = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
/** No two steps of the canvas overlap. */
async function expectNoOverlap() {
  const steps = await page.locator(".react-flow__node").all();
  const boxes = await Promise.all(steps.map(box));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(apart(boxes[i], boxes[j])).toBe(true);
}

test("a template opens in the editor: canvas, Cendr AI docked on the right, the library in a drawer", async () => {
  if (rerouted) {
    // The sign-in ends on the configured address; its session cookie (per host) is the same here.
    await signIn(page, `wf-owner-${run}@demo.local`).catch(() => undefined);
    await expect.poll(async () => (await context.cookies()).some((c) => c.name.includes("auth-token") && !c.name.includes("code-verifier")), { timeout: 20_000 }).toBe(true);
    await page.goto("/onboarding");
  } else await signIn(page, `wf-owner-${run}@demo.local`);
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill(`Lumen ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Passer" }).click();
  await page.getByRole("link", { name: "Workflows" }).click();
  await expect(page.getByRole("heading", { name: "Workflows", level: 1 })).toBeVisible();
  await page.getByTestId("template-meeting_minutes").click();
  await page.getByRole("button", { name: "Créer" }).click();
  await expect(page.getByTestId("workflow-editor")).toBeVisible();
  for (const type of ["trigger.manual", "ai.summarize", "ai.extract", "action.memory_entry"]) await expect(page.getByTestId(`node-${type}`)).toBeVisible();
  await expect(page.getByTestId("workflow-status")).toHaveText("En pause");
  // Cendr AI is docked in the side panel, its box at the bottom, beside the canvas (not over it).
  const panel = page.getByTestId("side-panel");
  await expect(panel.getByTestId("copilot")).toBeVisible();
  const input = await box(page.getByRole("textbox", { name: "Demandez une modification…" }));
  const panelBox = await box(panel);
  expect(input.y + input.height).toBeGreaterThan(panelBox.y + panelBox.height - 80);
  for (const step of await page.locator(".react-flow__node").all()) expect(apart(await box(step), panelBox)).toBe(true);

  // The library opens as a drawer over the canvas, never over the panel.
  await page.getByRole("button", { name: "Ajouter une étape", exact: true }).click();
  const library = page.getByTestId("node-library");
  await expect(library).toContainText("Chercher dans la Conscience");
  expect(apart(await box(library), await box(panel))).toBe(true);
  await shot(page, "80-workflow-editor");
  await library.getByRole("button", { name: "Fermer la bibliothèque" }).click();
  await expect(library).toHaveCount(0);
});

test("steps are added after a chosen one without overlapping, linked and unlinked, and removed", async () => {
  // "+" under "Résumer": the new step comes right after it, the steps below make room.
  await page.getByTestId("node-ai.summarize").click();
  await expect(page.getByTestId("settings-panel")).toContainText("L'IA résume un texte.");
  await page.getByTestId("node-ai.summarize").getByRole("button", { name: "Ajouter une étape après" }).click();
  await expect(page.getByTestId("node-library")).toContainText("Elle viendra après « Résumer ».");
  await page.getByTestId("node-library").getByRole("button", { name: /^Classer/ }).click();
  await expect(page.getByTestId("node-ai.classify")).toBeVisible();
  await expect(page.getByTestId("settings-panel")).toContainText("Classer");
  await expectNoOverlap();
  await expect(page.locator('[aria-label="Edge from n2 to n5"]')).toHaveCount(1);
  await expect(page.locator('[aria-label="Edge from n5 to n3"]')).toHaveCount(1);

  // A link is selected, then removed with its button; drawing it again links the steps back.
  // Clicked where it is (a locator click would scroll the canvas), once the canvas has settled.
  await page.waitForTimeout(400);
  const link = await box(page.locator('[aria-label="Edge from n5 to n3"]'));
  await page.mouse.click(link.x + link.width / 2, link.y + link.height * 0.8);
  await page.getByRole("button", { name: "Supprimer ce lien" }).click();
  await expect(page.locator('[aria-label="Edge from n5 to n3"]')).toHaveCount(0);
  const from = page.locator('.react-flow__node[data-id="n5"] .react-flow__handle.source');
  const to = page.locator('.react-flow__node[data-id="n3"] .react-flow__handle.target');
  const a = await box(from);
  const b = await box(to);
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator('[aria-label="Edge from n5 to n3"]')).toHaveCount(1);

  // The step is removed from its settings; its neighbours stay linked.
  await page.getByTestId("node-ai.classify").click();
  await page.getByTestId("settings-panel").getByRole("button", { name: "Supprimer", exact: true }).click();
  await expect(page.getByTestId("node-ai.classify")).toHaveCount(0);
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(page.getByTestId("node-ai.classify")).toBeVisible();
  await page.getByRole("button", { name: "Rétablir" }).click();
  await expect(page.getByTestId("node-ai.classify")).toHaveCount(0);
  await expect(page.locator('[aria-label="Edge from n2 to n3"]')).toHaveCount(1);
});

test("Cendr AI really edits the workflow, and undo puts it back", async () => {
  await page.getByRole("tab", { name: "Cendr AI" }).click();
  await page.getByRole("textbox", { name: "Demandez une modification…" }).fill("Ajoute une étape qui génère un e-mail de remerciement");
  await page.getByTestId("copilot").getByRole("button", { name: "Envoyer" }).click();
  await expect(page.getByTestId("node-ai.generate")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("copilot")).toContainText("Modifications appliquées au workflow.");
  await expectNoOverlap();
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(page.getByTestId("node-ai.generate")).toHaveCount(0);
  await page.getByRole("button", { name: "Rétablir" }).click();
  await expect(page.getByTestId("node-ai.generate")).toBeVisible();
});

test("a test runs the AI steps, only shows the action, and its results stay when another tab is opened", async () => {
  await page.getByRole("tab", { name: "Exécutions" }).click();
  await page.getByLabel("Données de test").fill("Réunion Atlas. décisions: budget validé. actions: envoyer le planning.");
  await page.getByRole("button", { name: "Lancer un test" }).click();
  const detail = page.getByTestId("run-detail");
  await expect(detail).toContainText("Réussi", { timeout: 30_000 });
  await expect(detail).toContainText("Simulé (non envoyé)");
  await expect(detail).toContainText("[TEST] Résumé");
  // Each step shows its result on the canvas.
  await expect(page.getByTestId("node-ai.summarize").getByLabel("Fait")).toBeVisible();
  await expect(page.getByTestId("node-action.memory_entry").getByLabel("Simulé (non envoyé)")).toBeVisible();
  await shot(page, "81-workflow-test");
  // Another tab, then back: the conversation and the run are still there; the run is in the history.
  await page.getByRole("tab", { name: "Cendr AI" }).click();
  await expect(page.getByTestId("copilot")).toContainText("Ajoute une étape qui génère un e-mail de remerciement");
  await page.getByRole("tab", { name: "Exécutions" }).click();
  await expect(detail).toContainText("[TEST] Résumé");
  await expect(page.getByTestId("run-history")).toContainText("Réussi");
  // "Tester" in the top bar runs it again at once, with the same data.
  await page.getByRole("button", { name: "Tester", exact: true }).click();
  await expect(page.getByTestId("run-history").getByRole("listitem")).toHaveCount(2, { timeout: 15_000 });
  await expect(detail).toContainText("Réussi", { timeout: 30_000 });
});

test("Play lists what is missing, then warns before going live; an edit is turned on with Mettre à jour; Pause stops it", async () => {
  await page.getByTestId("play").click();
  const issues = page.getByTestId("issues");
  await expect(issues).toContainText("Ajouter à la Conscience · Réglage obligatoire manquant (Mémoire)");
  // The problem opens the step's settings (the template leaves the memory to the person).
  await issues.getByRole("menuitem", { name: /Ajouter à la Conscience/ }).click();
  const settings = page.getByTestId("settings-panel");
  await settings.getByLabel("Mémoire *").selectOption({ index: 1 });
  await expect(page.getByText("Brouillon enregistré")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("play").click();
  await expect(page.getByTestId("play-warnings")).toContainText("Créer ou modifier des données");
  await page.getByRole("button", { name: "Activer" }).click();
  await expect(page.getByTestId("workflow-status")).toHaveText("Actif", { timeout: 10_000 });
  await expect(page.getByTestId("publish")).toHaveCount(0);

  // While it is on, a change waits as a draft until "Mettre à jour".
  await page.getByTestId("node-ai.summarize").click();
  await settings.getByLabel("Longueur").selectOption("short");
  await expect(page.getByTestId("publish")).toBeVisible();
  await page.getByTestId("publish").click();
  await page.getByRole("button", { name: "Activer" }).click();
  await expect(page.getByTestId("publish")).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByTestId("workflow-status")).toHaveText("Actif");

  await page.getByTestId("pause").click();
  await expect(page.getByTestId("workflow-status")).toHaveText("En pause", { timeout: 10_000 });
});

test("the workflow is deleted after a confirmation", async () => {
  await page.getByRole("button", { name: "Plus d'options" }).click();
  await page.getByRole("menuitem", { name: "Supprimer le workflow" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Supprimer" }).click();
  await page.waitForURL((url) => url.pathname === "/workflows");
  await expect(page.getByText("Aucun workflow pour l'instant. Partez d'un modèle ci-dessous.")).toBeVisible();
});

// ─── Mission 21: approvals, parallel branches, chains that cannot loop ───────────────────────────

/** From the Workflows page: a new empty workflow (a manual start), open in the editor. */
async function newWorkflow(name: string) {
  await page.getByRole("button", { name: "Nouveau workflow" }).click();
  await page.getByRole("dialog").getByLabel("Nom").fill(name);
  await page.getByRole("dialog").getByRole("button", { name: "Créer" }).click();
  await expect(page.getByTestId("workflow-editor")).toBeVisible();
  await expect(page.getByTestId("node-trigger.manual")).toBeVisible();
}

/** "+" under a step's exit, then a step from the library. */
async function addAfter(node: string, button: string, step: RegExp) {
  await page.getByTestId(node).click();
  await page.getByTestId(node).getByRole("button", { name: button, exact: true }).click();
  await page.getByTestId("node-library").getByRole("button", { name: step }).click();
  await expect(page.getByTestId("node-library")).toHaveCount(0);
}

async function backToList() {
  await expect(page.getByText("Brouillon enregistré")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("link", { name: "Retour aux workflows" }).click();
  await expect(page.getByRole("heading", { name: "Workflows", level: 1 })).toBeVisible();
}

test("an approval step waits for a yes: approved the run goes on, refused it stops; the request is in « À valider »", async () => {
  await newWorkflow(`Validation ${run}`);
  const settings = page.getByTestId("settings-panel");
  await addAfter("node-trigger.manual", "Ajouter une étape après", /^Demander une validation/);
  await settings.getByLabel("Message pour la personne qui valide").fill("Vérifiez la note {{trigger.text}}");
  await addAfter("node-logic.approval", "Ajouter une étape après", /^Ajouter à la Conscience/);
  await settings.getByLabel("Mémoire *").selectOption({ index: 1 });
  await settings.getByLabel("Titre *").fill("Note {{trigger.text}}");
  await settings.getByLabel("Contenu *").fill("Contact : lea.martin@client-atlas.fr");
  await expect(page.getByText("Brouillon enregistré")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("play").click();
  // The Play warning offers to approve each sensitive action too.
  await expect(page.getByTestId("play-warnings")).toContainText("Créer ou modifier des données");
  await expect(page.getByTestId("confirm-approval")).not.toBeChecked();
  await page.getByRole("button", { name: "Activer" }).click();
  await expect(page.getByTestId("workflow-status")).toHaveText("Actif", { timeout: 10_000 });

  // A real run stops and shows what will be written; Hide blurs the e-mail address until clicked.
  await page.getByRole("tab", { name: "Exécutions" }).click();
  await page.getByLabel("Données de test").fill("Atlas");
  await page.getByRole("button", { name: "Exécuter maintenant (réel)" }).click();
  const approval = page.getByTestId("approval");
  await expect(approval).toContainText("Vérifiez la note Atlas", { timeout: 20_000 });
  await expect(approval).toContainText("Note Atlas");
  const email = approval.locator('[data-sensitive="email"]');
  await expect(email).toHaveAttribute("aria-pressed", "false");
  await email.click();
  await expect(email).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("node-logic.approval").getByLabel("En attente")).toBeVisible();
  await shot(page, "82-workflow-approval");
  await approval.getByTestId("approve").click();
  const detail = page.getByTestId("run-detail");
  await expect(detail).toContainText("Réussi", { timeout: 20_000 });
  await expect(page.getByTestId("node-action.memory_entry").getByLabel("Fait")).toBeVisible();

  // Refused: the run stops there, nothing is written.
  await page.getByRole("button", { name: "Exécuter maintenant (réel)" }).click();
  await expect(approval).toBeVisible({ timeout: 20_000 });
  await approval.getByTestId("refuse").click();
  await expect(detail).toContainText("Validation refusée", { timeout: 20_000 });
  await expect(detail).toContainText("Annulé");

  // A third one, answered from the Workflows page.
  await page.getByRole("button", { name: "Exécuter maintenant (réel)" }).click();
  await expect(approval).toBeVisible({ timeout: 20_000 });
  await backToList();
  const list = page.getByTestId("approvals");
  await expect(list).toContainText(`Validation ${run}`);
  await expect(list).toContainText("Avant « Ajouter à la Conscience »");
  await list.getByRole("button", { name: new RegExp(`Validation ${run}`) }).click();
  await page.getByRole("dialog").getByTestId("approve").click();
  await expect(list).toHaveCount(0, { timeout: 15_000 });
});

test("parallel branches run together, and « Rejoindre les branches » gathers them", async () => {
  await newWorkflow(`Parallèle ${run}`);
  const settings = page.getByTestId("settings-panel");
  await addAfter("node-trigger.manual", "Ajouter une étape après", /^En parallèle/);
  await expect(page.getByTestId("node-logic.parallel")).toContainText("Branche 3");
  await addAfter("node-logic.parallel", "Ajouter une étape après « Branche 1 »", /^Générer un texte/);
  await settings.getByLabel("Consigne *").fill("Idée A pour {{trigger.text}}");
  await addAfter("node-logic.parallel", "Ajouter une étape après « Branche 2 »", /^Résumer/);
  await settings.getByLabel("Texte *").fill("{{trigger.text}}");
  await addAfter("node-ai.generate", "Ajouter une étape après", /^Rejoindre les branches/);
  // The second branch is linked to the join by hand.
  await page.waitForTimeout(400);
  const a = await box(page.locator('.react-flow__node[data-id="n4"] .react-flow__handle.source'));
  const b = await box(page.locator('.react-flow__node[data-id="n5"] .react-flow__handle.target'));
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator('[aria-label="Edge from n4 to n5"]')).toHaveCount(1);
  await expect(page.getByRole("button", { name: /point.* à corriger/ })).toHaveCount(0);
  await expectNoOverlap();

  await page.getByRole("tab", { name: "Exécutions" }).click();
  await page.getByLabel("Données de test").fill("Le lancement de la nouvelle offre.");
  await page.getByRole("button", { name: "Lancer un test" }).click();
  const detail = page.getByTestId("run-detail");
  await expect(detail).toContainText("Réussi", { timeout: 30_000 });
  for (const step of ["En parallèle", "Générer un texte", "Résumer", "Rejoindre les branches"]) await expect(detail).toContainText(step);
  await expect(page.getByTestId("node-logic.join").getByLabel("Fait")).toBeVisible();
  await shot(page, "83-workflow-parallel");
  await backToList();
});

test("a chain of workflows that would loop is stopped, with the reason", async () => {
  // A: a manual start only, turned on.
  await newWorkflow(`Boucle A ${run}`);
  await expect(page.getByText("Brouillon enregistré")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("play").click();
  await expect(page.getByTestId("workflow-status")).toHaveText("Actif", { timeout: 10_000 });
  await backToList();
  // B starts A.
  await newWorkflow(`Boucle B ${run}`);
  await addAfter("node-trigger.manual", "Ajouter une étape après", /^Lancer un autre workflow/);
  await page.getByTestId("settings-panel").getByLabel("Workflow *").selectOption({ label: `Boucle A ${run}` });
  await expect(page.getByText("Brouillon enregistré")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("play").click();
  await expect(page.getByTestId("workflow-status")).toHaveText("Actif", { timeout: 10_000 });
  await backToList();
  // A now starts B: A → B → A would never end.
  await page.getByTestId("workflow-list").getByRole("link", { name: new RegExp(`Boucle A ${run}`) }).click();
  await expect(page.getByTestId("workflow-editor")).toBeVisible();
  await addAfter("node-trigger.manual", "Ajouter une étape après", /^Lancer un autre workflow/);
  await page.getByTestId("settings-panel").getByLabel("Workflow *").selectOption({ label: `Boucle B ${run}` });
  await expect(page.getByTestId("publish")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("publish").click();
  await expect(page.getByTestId("publish")).toHaveCount(0, { timeout: 10_000 });
  await page.getByRole("tab", { name: "Exécutions" }).click();
  await page.getByLabel("Données de test").fill("départ");
  await page.getByRole("button", { name: "Exécuter maintenant (réel)" }).click();
  await expect(page.getByTestId("run-detail")).toContainText("Réussi", { timeout: 20_000 });
  await backToList();
  // B's run, started by A, refused to start A again.
  await page.getByTestId("workflow-list").getByRole("link", { name: new RegExp(`Boucle B ${run}`) }).click();
  await page.getByRole("tab", { name: "Exécutions" }).click();
  const history = page.getByTestId("run-history");
  await expect(history).toContainText("Échec", { timeout: 15_000 });
  await history.getByRole("button", { name: /Échec/ }).first().click();
  await expect(page.getByTestId("run-detail")).toContainText("Boucle évitée : ce workflow a déjà été lancé plus haut dans la chaîne.");
});

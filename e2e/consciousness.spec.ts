import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { latestLinkFor } from "./mail";
import { openEmailLink, openSetup, shot, signIn, skipAvatarStep } from "./helpers";

/**
 * Cendr Consciousness in a real browser (the product promise): Claire tells Claude facts in a
 * conversation linked to Atlas; Cendr learns them on its server; her colleague Bruno opens a NEW
 * conversation with Gemini from Atlas's page and gets them, with their sources, without repeating
 * anything. A changed budget replaces the old one. The server must run with AI_FAKE_PROVIDER=true:
 * the models and the extraction are SIMULATED (answers labelled "[TEST]"); this proves the pipeline,
 * the permissions and the interface, not the quality of a real model.
 */
const run = Date.now().toString(36);
const owner = `cs-owner-${run}@demo.local`;
const bruno = `cs-bruno-${run}@demo.local`;
const company = `Atelier Conscience ${run}`;

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let atlasUrl: string;

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR" });
  page = await context.newPage();
});
test.afterAll(async () => context.close());

const answers = (p: Page) => p.locator("article");

async function send(p: Page, text: string) {
  const before = await answers(p).count();
  await p.getByRole("textbox", { name: "Écrivez votre message…" }).fill(text);
  await p.getByRole("button", { name: "Envoyer" }).click();
  await expect(answers(p)).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(p.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
}

test("Claire sets up her company, invites Bruno and adds the client Atlas", async () => {
  await signIn(page, owner);
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill(company);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Continuer" }).click();

  await openSetup(page, "invite");
  await page.getByLabel("Adresses e-mail").fill(bruno);
  await page.getByRole("button", { name: "Envoyer les invitations" }).click();
  await expect(page.getByText("E-mail envoyé")).toHaveCount(1);
  await page.getByRole("button", { name: "Continuer" }).click();

  await openSetup(page, "client");
  await page.getByLabel("Nom du client").fill("Atlas");
  await page.getByRole("button", { name: "Créer le client" }).click();
  await page.waitForURL((url) => url.pathname !== "/onboarding");
  await page.goto("/clients");
  await page.getByRole("main").getByRole("link", { name: /Atlas/ }).first().click();
  await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);
  atlasUrl = page.url();
  await expect(page.getByRole("main").getByTestId("client-brief")).toContainText("Ce que Cendr sait sur Atlas");
});

test("Claire tells Claude about Atlas: Cendr learns the facts on its server and says so under the answer", async () => {
  await page.goto(atlasUrl);
  await page.getByRole("link", { name: "Nouvelle conversation avec Claude" }).click();
  await expect(page.getByTestId("learning-state")).toContainText("Apprend");
  await send(page, "Pour Atlas : le budget est de 15 000 €, lancement le 12 mars 2027. Contact principal : Jean Dupont, directeur marketing. Nous avons décidé de commencer par LinkedIn.");
  await expect(answers(page).last()).toContainText("claude");
  const learned = answers(page).last().getByTestId("memory-learned");
  await expect(learned).toHaveText(/4 faits appris/, { timeout: 20_000 });
  await learned.click();
  const panel = page.getByTestId("memory-learned-panel");
  await expect(panel).toContainText("Ajouté à la mémoire de Atlas");
  await expect(panel).toContainText("15 000");
  await expect(panel).toContainText("Jean Dupont");
  await shot(page, "c1-learned-in-claude");
});

test("Bruno opens a new Gemini conversation from Atlas: the facts are there, with their sources", async ({ browser }) => {
  const brunoContext = await browser.newContext({ locale: "fr-FR" });
  const p = await brunoContext.newPage();
  await openEmailLink(p, await latestLinkFor(bruno, new Date(0)));
  await p.getByRole("button", { name: "Accepter l'invitation" }).click();
  await p.getByLabel("Votre nom").fill("Bruno Petit");
  await p.getByRole("button", { name: "Continuer" }).click();
  await expect(p.getByRole("heading", { name: "Que puis-je faire pour vous ?" })).toBeVisible();

  // Atlas's living brief: what Claire told Claude, for Bruno, with its date.
  await p.goto(atlasUrl);
  // Scoped to the page shown: while a page streams in, a hidden copy of its content can be in the document.
  const brief = p.getByRole("main").getByTestId("client-brief");
  await expect(brief).toContainText("15 000 €");
  await expect(brief).toContainText("12 mars 2027");
  await expect(brief).toContainText("Jean Dupont");
  await shot(p, "c2-client-brief");

  await p.getByRole("link", { name: "Nouvelle conversation avec Gemini" }).click();
  await send(p, "Rédige le mail d'annonce du lancement pour Atlas.");
  const answer = answers(p).last();
  await expect(answer).toContainText("gemini");
  // The simulated model shows what it received: the four key facts of Atlas.
  await expect(answer).toContainText("Knowledge passages received: 4");
  const used = answer.getByTestId("memory-used");
  await expect(used).toHaveText(/4 mémoires utilisées/);
  await used.click();
  const panel = p.getByTestId("memory-used-panel");
  await expect(panel).toContainText("Faits clés du client (toujours transmis)");
  await expect(panel).toContainText("15 000");
  // Learned facts say they were learned, and how sure the learning was (Consciousness 2.0).
  await expect(panel.getByTestId("memory-used-why").first()).toContainText("confiance");
  await shot(p, "c3-gemini-uses-memory");

  // Claire changes the budget (with Claude); Bruno's next answer has the new one only.
  await page.bringToFront();
  await send(page, "Mise à jour : le budget d'Atlas passe à 18 000 €.");
  await expect(answers(page).last().getByTestId("memory-learned")).toHaveText(/1 fait appris/, { timeout: 20_000 });

  await p.bringToFront();
  await send(p, "Et quel est le budget maintenant ?");
  await answers(p).last().getByTestId("memory-used").click();
  const latest = answers(p).last().getByTestId("memory-used-panel");
  await expect(latest).toContainText("18 000");
  await expect(latest).not.toContainText("15 000");
  await p.goto(atlasUrl);
  await expect(p.getByRole("main").getByTestId("client-brief")).toContainText("Changements récents");
  await shot(p, "c4-budget-changed");
  await brunoContext.close();
});

/** Says something to Conscience and waits for what it answered and did. */
async function tell(p: Page, text: string) {
  await p.getByRole("textbox", { name: "Demandez, ajoutez, corrigez…" }).fill(text);
  await p.keyboard.press("Enter");
  const turn = p.getByTestId("conscience-turn").first();
  await expect(turn).toContainText(text);
  await expect(turn.getByText("Je cherche dans la mémoire…")).toHaveCount(0, { timeout: 20_000 });
  return turn;
}

test("Conscience is a memory one talks to: it finds with its sources, files, corrects, and undoes", async () => {
  await page.goto("/memory");
  await expect(page.getByRole("heading", { name: "Conscience" })).toBeVisible();
  await expect(page.getByTestId("conscience-knows")).toContainText("J’en ai appris");
  await shot(page, "c5-conscience");

  // Finds, with the exact passage one click away.
  const found = await tell(page, "Quel est le budget d'Atlas ?");
  await expect(found.getByTestId("conscience-answer")).toContainText("18 000");
  await found.getByTestId("conscience-sources").getByRole("button").first().click();
  await expect(page.getByRole("dialog", { name: "Passage cité" })).toContainText("Atlas");
  await page.keyboard.press("Escape");

  // Files by itself, where it belongs, and says so; the way back is one click.
  const filed = await tell(page, "Retiens que Atlas ferme ses bureaux du 3 au 21 août");
  await expect(filed.getByTestId("conscience-outcome")).toContainText("Rangé dans Atlas");
  await filed.getByRole("button", { name: "Annuler" }).click();
  await expect(filed).toContainText("Annulé, je ne le garde pas.");

  // Something nobody said is asked, never saved.
  const doubt = await tell(page, "Retiens que Atlas prépare un salon à Lyon [[invent]]");
  await expect(doubt.getByTestId("conscience-outcome").nth(0)).toContainText("Rangé dans Atlas");
  await expect(doubt.getByTestId("conscience-outcome").nth(1)).toContainText("Je ne suis pas sûr");
  await doubt.getByRole("button", { name: "Ignorer" }).click();
  await expect(doubt).toContainText("Je ne le garde pas.");
  await shot(page, "c6-conscience-talk");
});

test("Conscience forgets for good, only once confirmed; a colleague's question then finds nothing", async () => {
  await tell(page, "Retiens que Atlas range ses clés chez le gardien");
  const asked = await tell(page, "Oublie les clés chez le gardien pour Atlas");
  await expect(asked.getByTestId("conscience-outcome")).toContainText("Voici ce que je peux oublier");
  await shot(page, "c7-conscience-forget");
  await asked.getByRole("button", { name: /^Oublier/ }).click();
  await expect(asked).toContainText(/C’est oublié|informations oubliées/);
  await page.reload();
  const after = await tell(page, "Où sont les clés de Atlas, chez le gardien ?");
  await expect(after.getByTestId("conscience-answer")).not.toContainText("range ses clés");
});

test("Conscience looks after a memory by itself, says why, takes it back when told, and asks what it does not know", async () => {
  await page.goto("/clients");
  await page.getByRole("button", { name: "Nouveau client" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nom du client").fill("Vega");
  await dialog.getByRole("button", { name: "Créer le client" }).click();
  await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);

  await page.goto("/memory");
  await tell(page, "Retiens que les commandes de Vega sont livrées sous 5 jours ouvrés, à Lyon ; les factures de Vega partent chez Marc Petit");
  const told = await tell(page, "Retiens que les commandes Vega arrivent en 5 jours ouvrés ; Julie Moreau remplace Marc Petit pour les factures de Vega");
  await expect(told.getByTestId("conscience-outcome").first()).toContainText("Vega");

  // Nobody asked: two sentences that say the same thing are one, and what a newer fact replaced is no longer used.
  const done = page.getByTestId("conscience-cared");
  await expect(async () => {
    await page.reload();
    await done.locator("summary").click({ timeout: 1_500 });
    // Both: the page may open while it is still at work.
    await expect(done.getByTestId("cared-merged")).toContainText("disent la même chose", { timeout: 1_500 });
    await expect(done.getByTestId("cared-replaced")).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 30_000 });
  await expect(done.getByTestId("cared-replaced")).toContainText("Julie Moreau remplace Marc Petit");
  await shot(page, "c8-conscience-by-itself");

  // "Annuler": it is current again.
  await done.getByTestId("cared-replaced").getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByText("Annulé. Je n’y toucherai plus.")).toBeVisible();
  await expect(done.getByTestId("cared-replaced")).toHaveCount(0);

  // What nobody told it yet: answered in the box, filed where it belongs, not asked again.
  const queue = page.getByTestId("conscience-decisions");
  const question = queue.getByText("Qui est le contact principal chez Vega ?");
  for (let i = 0; i < 6 && !(await question.isVisible()); i++) await queue.getByRole("button", { name: "Plus tard" }).click();
  await expect(question).toBeVisible();
  await queue.getByRole("button", { name: "Répondre" }).click();
  const box = page.getByRole("textbox", { name: "Demandez, ajoutez, corrigez…" });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue(/^Le contact principal chez Vega est $/);
  await box.pressSequentially("Jean Martin");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("conscience-turn").first().getByTestId("conscience-outcome")).toContainText("Rangé dans Vega");
  await page.reload();
  await expect(page.getByText("Qui est le contact principal chez Vega ?")).toHaveCount(0);
});

test("what governs Conscience is behind « ⋯ », and a document dropped on it is filed where one says", async () => {
  await page.goto("/memory");
  await page.getByRole("button", { name: "Réglages de Conscience" }).click();
  await page.getByRole("menuitem", { name: "État de la mémoire" }).click();
  const health = page.getByRole("dialog");
  await expect(health).toContainText("Entreprise");
  await expect(health).toContainText("Client");
  await page.keyboard.press("Escape");

  await page.getByTestId("conscience-file").setInputFiles({ name: "horaires.txt", mimeType: "text/plain", buffer: Buffer.from("Les bureaux ouvrent à 8 h 30 et ferment à 18 h.") });
  const added = page.getByTestId("conscience-document").first();
  await expect(added).toContainText("Où dois-je ranger ce document ?");
  await added.getByRole("button", { name: "Mémoire de l'entreprise" }).click();
  await expect(added).toContainText("Document rangé dans");
  await added.getByRole("link", { name: "Mémoire de l'entreprise" }).click();
  await page.getByRole("tab", { name: /Documents/ }).click();
  await expect(page.getByText("horaires.txt")).toBeVisible();
});

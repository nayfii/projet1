import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import pg from "pg";
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { latestLinkFor } from "./mail";
import { followLinksHere, openSetup, signInHere, skipAvatarStep, TEAM } from "./helpers";

/**
 * The problems found by the functional audit (docs/FUNCTIONAL_AUDIT.md, Mission 03), fixed and kept
 * fixed: a spreadsheet exported from an answer; a network drop keeps the screen and what was typed
 * (forms, the first message, optimistic changes rolled back); "Ajouter" leaves nothing behind; who can
 * join a restricted client's conversation is explained; deactivating someone is confirmed; a memory
 * the person may not open is a real 404; no next-intl fallback on a client page; an app says which
 * field is missing; our console's Journal says who did what; an empty check is "not checked"; Studio
 * confirms deletions with the product's dialog. Simulated provider (AI_FAKE_PROVIDER=true).
 */
const run = Date.now().toString(36);
const owner = `res-owner-${run}@demo.local`;
const olivier = `res-olivier-${run}@demo.local`;

test.describe.configure({ mode: "serial" });
const contexts: BrowserContext[] = [];
let ownerPage: Page;
let olivierPage: Page;
let restrictedClientId = "";

const db = async <T,>(sql: string, params: unknown[] = []) => {
  const status = JSON.parse(execSync("supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString()) as { DB_URL: string };
  const client = new pg.Client({ connectionString: status.DB_URL });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
};

async function openContext(browser: Browser) {
  const context = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 860 } });
  await followLinksHere(context);
  contexts.push(context);
  return context;
}

const composer = (p: Page) => p.getByRole("textbox", { name: "Écrivez votre message…" });
const answers = (p: Page) => p.getByRole("main").locator("article");
const lost = (p: Page) => p.getByText("Connexion perdue, réessayez.");
const crashed = (p: Page) => p.getByRole("heading", { name: "Un problème est survenu" });

async function send(p: Page, text: string) {
  const before = await answers(p).count();
  await composer(p).fill(text);
  await p.getByRole("button", { name: "Envoyer" }).click();
  await expect(answers(p)).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(p.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
}

test.beforeAll(async ({ browser }) => {
  ownerPage = await (await openContext(browser)).newPage();
  olivierPage = await (await openContext(browser)).newPage();
});
test.afterAll(async () => Promise.all(contexts.map((c) => c.close())));

test("setup: an Owner, Olivier, and a restricted client Olivier has no access to", async () => {
  await signInHere(ownerPage, owner, "/onboarding");
  await ownerPage.getByLabel("Votre nom").fill("Claire Martin");
  await ownerPage.getByLabel("Nom de l'entreprise").fill(`Atelier Résilience ${run}`);
  await ownerPage.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(ownerPage);
  await ownerPage.getByRole("button", { name: "Passer" }).click();
  await openSetup(ownerPage, "invite");
  await ownerPage.getByLabel("Adresses e-mail").fill(olivier);
  await ownerPage.getByRole("button", { name: "Envoyer les invitations" }).click();
  await expect(ownerPage.getByText("E-mail envoyé")).toHaveCount(1);

  await olivierPage.goto(await latestLinkFor(olivier, new Date(0)));
  await olivierPage.getByRole("button", { name: "Accepter l'invitation" }).click();
  await olivierPage.getByLabel("Votre nom").fill("Olivier Martin");
  await olivierPage.getByRole("button", { name: "Continuer" }).click();
  await expect(olivierPage.getByRole("heading", { name: "Que puis-je faire pour vous ?" })).toBeVisible();

  await ownerPage.goto("/");
  await ownerPage.getByRole("button", { name: "Nouveau client" }).first().click();
  const dialog = ownerPage.getByRole("dialog", { name: "Nouveau client" });
  await dialog.getByLabel("Nom du client").fill(`Client R ${run}`);
  await dialog.getByRole("button", { name: /Restreint/ }).click();
  await dialog.getByRole("button", { name: "Créer le client" }).click();
  await expect(ownerPage).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);
  restrictedClientId = ownerPage.url().split("/clients/")[1];
});

test("the client page formats its dates without next-intl's environment fallback", async () => {
  // Something to summarise (the summary's date is the relative date that fell back).
  await db(
    "insert into public.memory_entries (space_id, company_id, title, content) select id, company_id, 'Budget', 'Le budget annuel est de 50 000 euros.' from public.memory_spaces where client_id = $1",
    [restrictedClientId],
  );
  const messages: string[] = [];
  ownerPage.on("console", (m) => messages.push(m.text()));
  await ownerPage.goto(`/clients/${restrictedClientId}`);
  await expect(ownerPage.getByText(/Résumé fait par l'IA à partir de ce que vous pouvez voir/)).toBeVisible({ timeout: 20_000 });
  expect(messages.filter((m) => m.includes("ENVIRONMENT_FALLBACK"))).toEqual([]);
  ownerPage.removeAllListeners("console");
});

test("a spreadsheet answer exports from its Exporter menu; a failed export says so, no error file", async () => {
  await ownerPage.goto("/chat");
  await send(ownerPage, "Fais un tableau des ventes [[sheet]]");
  const answer = answers(ownerPage).last();
  await answer.hover();
  await answer.getByRole("button", { name: "Exporter" }).click();
  const [csv] = await Promise.all([ownerPage.waitForEvent("download"), ownerPage.getByRole("menuitem", { name: "Tableau CSV" }).click()]);
  expect(csv.suggestedFilename()).toMatch(/\.csv$/);
  expect(readFileSync(await csv.path(), "utf8")).toContain("Publicité");
  await answer.hover();
  await answer.getByRole("button", { name: "Exporter" }).click();
  const [xlsx] = await Promise.all([ownerPage.waitForEvent("download"), ownerPage.getByRole("menuitem", { name: "Tableau Excel (.xlsx)" }).click()]);
  expect(xlsx.suggestedFilename()).toMatch(/\.xlsx$/);

  // The route refusing (here simulated): a clear message, and no file saved.
  await ownerPage.route("**/api/messages/*/export?format=csv", (route) => route.fulfill({ status: 404, contentType: "application/json", body: '{"error":"no_table"}' }));
  let downloaded = false;
  ownerPage.on("download", () => (downloaded = true));
  await answer.hover();
  await answer.getByRole("button", { name: "Exporter" }).click();
  await ownerPage.getByRole("menuitem", { name: "Tableau CSV" }).click();
  await expect(ownerPage.getByText("Aucun tableau à exporter dans cette réponse.")).toBeVisible();
  expect(downloaded).toBe(false);
  await ownerPage.unroute("**/api/messages/*/export?format=csv");
  ownerPage.removeAllListeners("download");
});

test("the first message of a new conversation, sent offline, says to try again and keeps the text", async () => {
  await ownerPage.goto("/chat");
  await composer(ownerPage).fill("Bonjour, message envoyé hors ligne");
  await ownerPage.context().setOffline(true);
  await ownerPage.getByRole("button", { name: "Envoyer" }).click();
  await expect(ownerPage.getByRole("alert").filter({ hasText: "Votre message n'a pas été perdu : réessayez." })).toBeVisible();
  await expect(composer(ownerPage)).toHaveValue("Bonjour, message envoyé hors ligne");
  await ownerPage.context().setOffline(false);
  await ownerPage.getByRole("button", { name: "Envoyer" }).click();
  await expect(ownerPage).toHaveURL(/\/chat\/[0-9a-f-]{36}/, { timeout: 20_000 });
  await expect(ownerPage.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
});

test("a network drop while saving keeps the form and what was typed (client, profile, memory, Hide)", async () => {
  const offline = (on: boolean) => ownerPage.context().setOffline(on);

  // New client.
  await ownerPage.goto("/");
  await ownerPage.getByRole("button", { name: "Nouveau client" }).first().click();
  const clientDialog = ownerPage.getByRole("dialog", { name: "Nouveau client" });
  await clientDialog.getByLabel("Nom du client").fill(`Client hors ligne ${run}`);
  await offline(true);
  await clientDialog.getByRole("button", { name: "Créer le client" }).click();
  await expect(lost(ownerPage)).toBeVisible();
  await expect(crashed(ownerPage)).toHaveCount(0);
  await expect(clientDialog.getByLabel("Nom du client")).toHaveValue(`Client hors ligne ${run}`);
  await offline(false);
  await clientDialog.getByRole("button", { name: "Créer le client" }).click();
  await expect(ownerPage).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);

  // Profile.
  await ownerPage.goto("/profile");
  await ownerPage.getByLabel("Nom", { exact: true }).fill("Claire Martin-Hors-Ligne");
  await offline(true);
  await ownerPage.getByRole("button", { name: "Enregistrer" }).first().click();
  await expect(lost(ownerPage)).toBeVisible();
  await expect(crashed(ownerPage)).toHaveCount(0);
  await expect(ownerPage.getByLabel("Nom", { exact: true })).toHaveValue("Claire Martin-Hors-Ligne");
  await offline(false);

  // Memory entry.
  await ownerPage.goto("/memory");
  await ownerPage.getByRole("main").getByRole("link", { name: /Mémoire de l'entreprise/ }).first().click();
  await ownerPage.getByRole("button", { name: "Nouvelle entrée" }).first().click();
  const entry = ownerPage.getByRole("dialog");
  await entry.getByLabel("Titre").fill("Procédure hors ligne");
  await entry.getByLabel("Contenu").fill("Ce texte ne doit pas disparaître.");
  await offline(true);
  await entry.getByRole("button", { name: "Enregistrer" }).click();
  await expect(lost(ownerPage)).toBeVisible();
  await expect(crashed(ownerPage)).toHaveCount(0);
  await expect(entry.getByLabel("Contenu")).toHaveValue("Ce texte ne doit pas disparaître.");
  await offline(false);
  await entry.getByRole("button", { name: "Enregistrer" }).click();
  await expect(ownerPage.getByText("Entrée enregistrée en mémoire.")).toBeVisible();

  // Hide settings.
  await ownerPage.goto("/admin/hide");
  await ownerPage.getByRole("switch", { name: "Montant" }).click();
  await offline(true);
  await ownerPage.getByRole("button", { name: "Enregistrer" }).click();
  await expect(lost(ownerPage)).toBeVisible();
  await expect(crashed(ownerPage)).toHaveCount(0);
  await offline(false);
  await ownerPage.getByRole("button", { name: "Enregistrer" }).click();
  await expect(ownerPage.getByText("Réglages de protection enregistrés.")).toBeVisible();
});

test("offline, a renamed conversation and a starred app come back as they were, and the person is told", async () => {
  await ownerPage.goto("/chat");
  const row = ownerPage.getByTestId("conversation-row").first();
  const before = (await row.innerText()).trim();
  await row.hover();
  await row.getByRole("button", { name: /Options de/ }).click();
  await ownerPage.getByRole("menuitem", { name: "Renommer" }).click();
  const input = ownerPage.getByRole("textbox", { name: "Renommer" });
  await input.fill("Titre jamais enregistré");
  await ownerPage.context().setOffline(true);
  await input.press("Enter");
  await expect(ownerPage.getByText("Le nouveau nom n'a pas été enregistré : l'ancien est revenu.")).toBeVisible();
  await expect(ownerPage.getByTestId("conversation-row").first()).toContainText(before.split("\n")[0]);
  await ownerPage.context().setOffline(false);
  await ownerPage.reload();
  await expect(ownerPage.getByText("Titre jamais enregistré")).toHaveCount(0);

  await ownerPage.goto("/apps");
  await ownerPage.context().setOffline(true);
  await ownerPage.getByRole("button", { name: "Ajouter Proposition commerciale à vos applis" }).click();
  await expect(ownerPage.getByText("L'accès rapide n'a pas été enregistré.")).toBeVisible();
  await expect(ownerPage.getByRole("button", { name: "Ajouter Proposition commerciale à vos applis" })).toBeVisible();
  await ownerPage.context().setOffline(false);
});

test("an app says which required field is missing beside its greyed 'Lancer'", async () => {
  await ownerPage.goto("/apps");
  await ownerPage.getByRole("link", { name: /Proposition commerciale/ }).first().click();
  await expect(ownerPage.getByRole("button", { name: "Lancer" })).toBeDisabled();
  await expect(ownerPage.getByTestId("run-hint")).toContainText(/À remplir pour lancer : .*Client/);
});

test("'Ajouter' in an empty chat leaves nothing behind; colleagues added there start the conversation", async () => {
  const count = async () => Number((await db<{ n: string }>("select count(*)::text as n from public.conversations c join public.profiles p on p.id = c.owner_id where p.email = $1", [owner]))[0].n);
  const start = await count();
  await ownerPage.goto("/chat");
  await ownerPage.getByRole("button", { name: "Ajouter", exact: true }).click();
  const dialog = ownerPage.getByRole("dialog", { name: "Ajouter des collègues" });
  await expect(dialog).toBeVisible();
  // One click, even with the colleague list open (it used to fold first and move the button away).
  await expect(dialog.getByRole("listbox")).toBeVisible();
  await dialog.getByRole("button", { name: "Annuler" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await count()).toBe(start);

  await ownerPage.getByRole("button", { name: "Ajouter", exact: true }).click();
  await dialog.getByText("Olivier Martin").click();
  await dialog.getByRole("button", { name: "Ajouter", exact: true }).click();
  await expect(ownerPage).toHaveURL(/\/chat\/[0-9a-f-]{36}/);
  expect(await count()).toBe(start + 1);
});

test("a restricted client's conversation explains who could join, without options for nobody", async () => {
  await ownerPage.goto(`/chat?client=${restrictedClientId}`);
  await ownerPage.getByRole("button", { name: "Ajouter", exact: true }).click();
  const dialog = ownerPage.getByRole("dialog", { name: "Ajouter des collègues" });
  await expect(dialog.getByTestId("no-colleagues")).toContainText(`Personne d'autre n'a accès au client « Client R ${run} »`);
  await expect(dialog.getByTestId("no-colleagues")).toContainText("Gérer les accès");
  await expect(dialog.getByText("Lecture seule")).toHaveCount(0);
  await expect(dialog.getByText("À partir de maintenant")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Ajouter", exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Fermer" }).first().click();
});

test("a memory Olivier may not open is a real 404, with nothing of it shown", async () => {
  const [space] = await db<{ id: string }>("select id from public.memory_spaces where client_id = $1", [restrictedClientId]);
  const response = await olivierPage.goto(`/memory/${space.id}`);
  expect(response?.status()).toBe(404);
  await expect(olivierPage.getByRole("heading", { name: "Page introuvable" })).toBeVisible();
  await expect(olivierPage.getByText(`Client R ${run}`)).toHaveCount(0);
  // The Owner opens it.
  expect((await ownerPage.goto(`/memory/${space.id}`))?.status()).toBe(200);
});

test("deactivating an employee asks first, in the product's dialog, and says it can be undone", async () => {
  await ownerPage.goto("/admin/members");
  await ownerPage.getByRole("button", { name: "Actions" }).click();
  await ownerPage.getByRole("menuitem", { name: "Désactiver l'accès" }).click();
  const dialog = ownerPage.getByRole("dialog", { name: "Désactiver l'accès de Olivier Martin ?" });
  await expect(dialog).toContainText("C'est réversible");
  await dialog.getByRole("button", { name: "Annuler" }).click();
  await expect(ownerPage.getByText("Désactivé", { exact: true })).toHaveCount(0);

  await ownerPage.getByRole("button", { name: "Actions" }).click();
  await ownerPage.getByRole("menuitem", { name: "Désactiver l'accès" }).click();
  await dialog.getByRole("button", { name: "Désactiver l'accès" }).click();
  await expect(ownerPage.getByText("Désactivé", { exact: true })).toBeVisible();
  await ownerPage.getByRole("button", { name: "Actions" }).click();
  await ownerPage.getByRole("menuitem", { name: "Réactiver l'accès" }).click();
  await expect(ownerPage.getByText("Désactivé", { exact: true })).toHaveCount(0);
});

test("our console: the Journal says who did what in words; an empty check is 'not checked'; Studio confirms in its own dialog", async ({ browser }) => {
  const page = await (await openContext(browser)).newPage();
  page.on("dialog", (d) => {
    throw new Error(`a browser dialog was opened: ${d.message()}`);
  });
  await signInHere(page, TEAM, "/platform", { twoStep: true });

  // An event of our own to read: this story must not count on what other stories left in the database.
  await db("insert into public.audit_log (scope, actor_id, action, target_type, target_id) select 'platform', id, 'platform_admin.joined', 'user', id::text from auth.users where email = $1", [TEAM]);
  await page.goto("/platform/audit");
  await expect(page.getByRole("heading", { name: "Journal de la plateforme" })).toBeVisible();
  await expect(page.getByText(/action : /)).toHaveCount(0);
  await expect(page.getByText("a rejoint l'équipe Cendr (accès à notre console)").first()).toBeVisible();

  const [row] = await db<{ id: string }>("insert into public.platform_check_runs (version, status, results, finished_at) values ('v-empty-' || $1, 'passed', '[]', now() + interval '1 minute') returning id", [run]);
  try {
    await page.goto("/platform/preview");
    await expect(page.getByText("Non vérifié").first()).toBeVisible();
    await expect(page.getByText("Aucun écran n'a été vérifié").first()).toBeVisible();
  } finally {
    await db("delete from public.platform_check_runs where id = $1", [row.id]);
  }

  await page.goto("/studio/tasks");
  const main = page.locator("main");
  await main.getByRole("button", { name: "Ajouter — Priorité moyenne" }).click();
  const field = page.getByLabel("Nouvelle tâche — Priorité moyenne");
  await field.fill(`Tâche à supprimer ${run}`);
  await field.press("Enter");
  await field.press("Escape");
  await main.getByRole("button", { name: new RegExp(`Tâche à supprimer ${run}`) }).click();
  const panel = page.getByTestId("studio-panel");
  await panel.getByRole("button", { name: "Plus d'actions" }).click();
  await page.getByRole("menuitem", { name: "Supprimer la tâche" }).click();
  const confirm = page.getByRole("dialog", { name: "Supprimer la tâche" });
  await expect(confirm).toContainText("Elle disparaîtra aussi de son jalon.");
  await confirm.getByRole("button", { name: "Annuler" }).click();
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Plus d'actions" }).click();
  await page.getByRole("menuitem", { name: "Supprimer la tâche" }).click();
  await confirm.getByRole("button", { name: "Supprimer la tâche" }).click();
  await expect(main.getByText(`Tâche à supprimer ${run}`)).toHaveCount(0);
});

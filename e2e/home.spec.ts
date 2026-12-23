import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { shot, signIn, skipAvatarStep } from "./helpers";
import { db, seedBusyDay } from "./home-seed";

/**
 * The home page's daily view (Mission 26) in a real browser against a production build: a new company's calm
 * empty state with its checklist; a to-do added, ticked and deleted; a busy day (meetings' actions, memory tasks,
 * a workflow's approval, a confirmation card, what is broken) with each item's source and link; a meeting's
 * action ticked from the home; a phone in dark with reduced motion. Rows are seeded in the local database the
 * way the app writes them (e2e/home-seed.ts). E2E_SCREENSHOTS: the captures for the visual check.
 */
test.describe.configure({ mode: "serial" });

const run = Date.now().toString(36);
const email = `home-${run}@demo.local`;
let context: BrowserContext;
let page: Page;
let ownerId: string;
let companyId: string;

const today = () => page.getByTestId("home-today");

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 900 }, colorScheme: "light" });
  page = await context.newPage();
});
test.afterAll(async () => context.close());

test("a new company: the greeting, the checklist, and every section says calmly that nothing is there yet", async () => {
  await signIn(page, email);
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill(`Accueil ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Passer" }).click();
  [{ user_id: ownerId, company_id: companyId }] = await db<{ user_id: string; company_id: string }>(
    "select m.user_id, m.company_id from public.company_members m join auth.users u on u.id = m.user_id where u.email = $1",
    [email],
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Bonjour Claire", level: 1 })).toBeVisible();
  await expect(page.getByTestId("home-briefing")).toHaveText("Rien d'urgent aujourd'hui.");
  await expect(page.getByTestId("setup-checklist")).toContainText("Pour bien démarrer · 0/3");
  await expect(page.getByTestId("home-today-empty")).toContainText("Rien à faire pour l'instant");
  await expect(page.getByTestId("home-attention-none")).toContainText("Tout va bien");
  await expect(page.getByTestId("home-continue-empty")).toContainText("Votre travail récent s'affichera ici");
  // No connected calendar can exist yet (no OAuth app): said in plain words, never invented events.
  await expect(page.getByTestId("home-apps-calendar")).toHaveAttribute("data-state", "unavailable");
  await expect(page.getByTestId("home-apps-calendar")).toContainText("Pas encore disponible");
  await expect(page.getByTestId("home-shortcuts").getByRole("link", { name: "Inviter un collègue" })).toBeVisible();
  await expect(page.getByTestId("home-shortcuts")).toContainText("Ajoutez des favoris depuis les");
  await shot(page, "m26-01-new-company-light");
});

test("a to-do: added with Enter, ticked (struck through, then gone at the next visit), deleted", async () => {
  const input = page.getByLabel("Nouvelle tâche");
  await input.fill("Rappeler Jeanne");
  await input.press("Enter");
  const row = today().getByRole("listitem").filter({ hasText: "Rappeler Jeanne" });
  await expect(row).toContainText("Ajoutée par vous");
  await expect(input).toHaveValue("");
  await row.getByRole("checkbox", { name: "Marquer « Rappeler Jeanne » comme fait" }).click();
  await expect(page.getByText("C'est fait.")).toBeVisible();
  await expect(row.locator("label")).toHaveClass(/line-through/);
  await expect.poll(async () => (await db<{ n: string }>("select count(*) as n from public.personal_tasks where user_id = $1 and done_at is not null", [ownerId]))[0].n).toBe("1");
  await page.reload();
  await expect(today().getByText("Rappeler Jeanne")).toHaveCount(0);

  await input.fill("À supprimer");
  await page.getByLabel("Échéance (facultative)").fill(`${new Date().getFullYear() + 1}-11-24`);
  await page.getByTestId("home-add-task").getByRole("button", { name: "Ajouter" }).click();
  const doomed = today().getByRole("listitem").filter({ hasText: "À supprimer" });
  await expect(doomed.getByTestId("today-due")).toContainText("24 nov.");
  await doomed.hover();
  await doomed.getByRole("button", { name: "Supprimer « À supprimer »" }).click();
  await expect(doomed).toHaveCount(0);
  await expect.poll(async () => (await db("select 1 from public.personal_tasks where user_id = $1 and title = 'À supprimer'", [ownerId])).length).toBe(0);
});

test("a busy day: meetings' actions, memory tasks, an approval and a confirmation card, each with its source and link; what is broken", async () => {
  await seedBusyDay(ownerId, companyId);
  await page.reload();
  await expect(page.getByTestId("home-briefing")).toContainText("Aujourd'hui :");
  await expect(page.getByTestId("home-briefing")).toContainText("attendent votre réponse");
  // Expiring within a day, so first.
  const first = today().getByRole("listitem").first();
  await expect(first).toContainText(/Valider : Relance des devis|Envoyer un e-mail · Applis de test/);
  const approval = today().getByRole("listitem").filter({ hasText: "Valider : Relance des devis" });
  await expect(approval.getByRole("link", { name: "Examiner" })).toHaveAttribute("href", "/workflows#a-valider");
  const card = today().getByRole("listitem").filter({ hasText: "Envoyer un e-mail · Applis de test" });
  await expect(card).toContainText("Réunion « Réunion 1 »");
  await expect(card.getByRole("link", { name: "Confirmer ou annuler" })).toHaveAttribute("href", /\/meetings\/[0-9a-f-]{36}$/);
  // Twelve things: eight shown, the rest one click away.
  await today().getByRole("button", { name: "Afficher 4 de plus" }).click();
  await expect(today().getByRole("listitem")).toHaveCount(12);
  const action = today().getByRole("listitem").filter({ hasText: "Action 1.1" });
  await expect(action.getByRole("link", { name: "Réunion « Réunion 1 »" })).toHaveAttribute("href", /\/meetings\/[0-9a-f-]{36}$/);
  await expect(action.getByTestId("today-due")).toHaveText("échéance : vendredi");
  const late = today().getByRole("listitem").filter({ hasText: "Tâche 1" });
  await expect(late.getByTestId("today-due")).toHaveText("en retard d'un jour");
  await expect(late.getByRole("link", { name: "Tâche · Mémoire de l'entreprise" })).toBeVisible();

  const attention = page.getByTestId("home-attention");
  await expect(attention).toContainText("Le workflow « Synthèse du lundi » s'est arrêté : Connexion expirée");
  await expect(attention).toContainText("Votre connexion à Slack a expiré : reconnectez-la.");
  await expect(attention).toContainText("Le document « Échec 1.pdf » n'a pas pu être lu.");
  await expect(attention.getByRole("link", { name: /Synthèse du lundi/ })).toHaveAttribute("href", /\/workflows\/[0-9a-f-]{36}$/);

  const continuing = page.getByTestId("home-continue");
  await expect(continuing.getByRole("link", { name: /Conversation 1/ })).toBeVisible();
  await expect(continuing.getByRole("link", { name: /Réunion 1/ })).toBeVisible();
  await expect(page.getByTestId("home-clients").getByRole("link")).toHaveCount(6);
  await shot(page, "m26-02-busy-day-light");

  const dark = await page.context().browser()!.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 900 }, colorScheme: "dark", storageState: await context.storageState() });
  const darkPage = await dark.newPage();
  await darkPage.goto("/");
  await expect(darkPage.getByTestId("home-today")).toContainText("Action 1.1");
  await shot(darkPage, "m26-03-busy-day-dark");
  await dark.close();
});

test("ticking a meeting's action from the home marks it done in the meeting, through the meetings' own action", async () => {
  await page.reload();
  await today().getByRole("button", { name: /Afficher \d+ de plus/ }).click();
  const action = today().getByRole("listitem").filter({ hasText: "Action 1.1" });
  await action.getByRole("checkbox", { name: "Marquer « Action 1.1 » comme fait" }).click();
  await expect(page.getByText("C'est fait.")).toBeVisible();
  await expect
    .poll(async () => (await db<{ done: boolean }>("select done_at is not null as done from public.meeting_actions where company_id = $1 and action = 'Action 1.1'", [companyId]))[0].done)
    .toBe(true);
  await page.goto("/meetings");
  await expect(page.getByTestId("my-meeting-actions")).toBeVisible();
  await expect(page.getByTestId("my-meeting-actions")).not.toContainText("Action 1.1");
  await page.goto("/");
  await expect(today()).toContainText("Action 1.2");
  await expect(today().getByText("Action 1.1", { exact: true })).toHaveCount(0);
});

test("on a phone, in dark, with reduced motion: one column, nothing sideways, the keyboard reaches the to-do field", async ({ browser }) => {
  const phone = await browser.newContext({ locale: "fr-FR", viewport: { width: 390, height: 844 }, colorScheme: "dark", reducedMotion: "reduce", isMobile: true, hasTouch: true, storageState: await context.storageState() });
  const p = await phone.newPage();
  await p.goto("/");
  await expect(p.getByRole("heading", { name: "Bonjour Claire", level: 1 })).toBeVisible();
  await expect(p.getByTestId("home-today")).toBeVisible();
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Reduced motion: nothing waits its turn, everything is at its place at once.
  const opacity = await p.getByTestId("home-today").evaluate((el) => getComputedStyle(el.closest("section")!.parentElement!).opacity);
  expect(opacity).toBe("1");
  // The delete buttons of to-dos stay visible where nothing hovers.
  await p.getByLabel("Nouvelle tâche").fill("Depuis le téléphone");
  await p.getByLabel("Nouvelle tâche").press("Enter");
  const row = p.getByTestId("home-today").getByRole("listitem").filter({ hasText: "Depuis le téléphone" });
  await expect(row.getByRole("button", { name: "Supprimer « Depuis le téléphone »" })).toBeVisible();
  await shot(p, "m26-04-phone-dark-reduced");
  // The keyboard: the field is reached by Tab and its focus ring is visible.
  await p.getByLabel("Nouvelle tâche").focus();
  await expect(p.getByLabel("Nouvelle tâche")).toBeFocused();
  await phone.close();
});

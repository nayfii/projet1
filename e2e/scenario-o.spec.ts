import { readFileSync } from "node:fs";
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { answersIn, localQuery, openSetup, shot, startCompany } from "./helpers";

/**
 * Scenario O (Mission 29, FEATURE_MATRIX SCN-O): meeting → CRM → e-mail → dashboard → proposal → artifact, as far as
 * it exists without outside services. An imported meeting (a transcript) → its report and actions → an action given to
 * Claire → a follow-up e-mail drafted from the report and sent only through a confirmation card (the simulated test
 * mailbox) → from the meeting's conversation, "/" opens the Proposal Writer on the meeting's client → the proposal is
 * a document in the workspace, downloaded as PDF and Word.
 *
 * Blocked, never simulated as connected (FEATURE_MATRIX SCN-O, DEPENDENCIES_AND_BLOCKERS): the CRM update (no CRM
 * plugin; HubSpot, Pipedrive and Salesforce are "Bientôt disponible") and a dashboard fed by connected sources (the
 * OAuth apps). The last test checks the catalogue says so.
 *
 * Simulated provider (AI_FAKE_PROVIDER=true): transcription, report, follow-up and proposal are the simulated model's
 * ("[[proposal]]" asks it for the proposal as a document, as real models are told to in the system prompt).
 */
const run = Date.now().toString(36);
const owner = `scn-o-${run}@demo.local`;
const TITLE = "Comité Atlas";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let meetingId = "";
let mailbox = false;

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR", acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  page = await context.newPage();
});
test.afterAll(async () => context.close());

const status = () => page.getByTestId("meeting-status").first();

test("setup: a company, its client Atlas, and the test mailbox connected", async () => {
  await startCompany(page, owner, "Claire Martin", `Atelier Suivi ${run}`);
  await page.getByRole("button", { name: "Continuer" }).click();
  await openSetup(page, "client");
  await page.getByLabel("Nom du client").fill("Atlas");
  await page.getByRole("button", { name: "Créer le client" }).click();
  await page.waitForURL((url) => url.pathname !== "/onboarding");

  // The simulated mailbox of test mode ("Applis de test"): real mailboxes need the OAuth apps (DEPENDENCIES #6).
  await page.goto("/integrations");
  const card = page.getByRole("main").getByTestId("provider-simulated");
  mailbox = await card.getByText("Prêt à connecter").isVisible();
  if (mailbox) {
    await card.getByRole("button", { name: "Connecter", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Connecter Applis de test" });
    await dialog.getByText("Boîte mail de test", { exact: true }).click();
    await dialog.getByRole("link", { name: "Continuer vers Applis de test" }).click();
    await expect(page.getByText("Applis de test est connecté.")).toBeVisible();
  }
});

test("a meeting's transcript is imported: its report holds the decision, its actions the next step", async () => {
  await page.goto("/meetings");
  const vtt = [
    "WEBVTT",
    "",
    "00:00:02.000 --> 00:00:06.000",
    "Nous avons décidé de proposer la refonte du site à Atlas.",
    "",
    // More than a minute apart: each cue is a passage of its own (meetings/rules.ts joinPieces).
    "00:01:10.000 --> 00:01:15.000",
    "Claire prépare la proposition commerciale avant vendredi.",
    "",
    "00:02:20.000 --> 00:02:24.000",
    "Qui envoie le compte rendu au client ?",
    "",
  ].join("\n");
  await page.getByTestId("meeting-import-input").setInputFiles({ name: "comite-atlas.vtt", mimeType: "text/vtt", buffer: Buffer.from(vtt) });
  await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  meetingId = /\/meetings\/([0-9a-f-]{36})/.exec(page.url())![1];
  await expect(status()).toHaveAttribute("data-status", "ready", { timeout: 60_000 });
  await expect(page.getByTestId("meeting-report")).toContainText("refonte du site");
  const action = page.getByTestId("meeting-action-item").filter({ hasText: "prépare la proposition commerciale" });
  await expect(action).toHaveCount(1);

  // Named and linked to its client: what follows (the conversation, the app) starts on Atlas.
  await page.getByTestId("meeting-more").click();
  await page.getByRole("menuitem", { name: "Renommer" }).click();
  await page.getByLabel("Titre").fill(TITLE);
  await page.getByRole("dialog").getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
  await page.getByTestId("meeting-more").click();
  await page.getByRole("menuitem", { name: "Lier à un client ou un projet" }).click();
  await page.getByRole("combobox", { name: "Lien" }).click();
  await page.getByRole("option", { name: "Client · Atlas" }).click();
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Client : Atlas").first()).toBeVisible();

  // The action is given to Claire: it is hers, with its source, in « Mes actions de réunions ».
  await action.getByTestId("meeting-action-owner").click();
  await page.getByRole("option", { name: "Claire Martin" }).click();
  await expect.poll(async () => (await localQuery<{ n: string }>("select count(*)::text as n from public.meeting_actions where meeting_id = $1 and owner_id is not null", [meetingId]))[0].n).toBe("1");
  await page.goto("/meetings");
  await expect(page.getByTestId("my-meeting-actions").getByRole("link", { name: TITLE })).toBeVisible();
});

test("the follow-up e-mail: drafted from the report, sent only once its card is confirmed", async () => {
  await page.goto(`/meetings/${meetingId}`);
  await expect(status()).toHaveAttribute("data-status", "ready");
  await page.getByTestId("meeting-make-follow-up").click();
  await expect(page.getByTestId("follow-up-subject")).toHaveValue(new RegExp(`\\[TEST\\] Suivi : ${TITLE}`), { timeout: 30_000 });
  await expect(page.getByTestId("follow-up-body")).toHaveValue(/refonte du site/);
  if (!mailbox) {
    // Without the test mailbox (no INTEGRATIONS_ENCRYPTION_KEY on the server), the page says how to send it.
    await expect(page.getByTestId("meeting-follow-up")).toContainText("connectez votre messagerie");
    test.info().annotations.push({ type: "skipped part", description: "INTEGRATIONS_ENCRYPTION_KEY is not set on the server: the send through the test mailbox was not run." });
    return;
  }
  await page.getByTestId("follow-up-to").fill("contact@atlas.example");
  await page.getByTestId("follow-up-propose").click();
  await expect(page.getByText("Vérifiez la carte, puis confirmez l'envoi.")).toBeVisible();
  const card = page.getByTestId("meeting-follow-up").getByTestId("app-action").first();
  await expect(card).toHaveAttribute("data-status", "pending");
  await expect(card).toContainText("contact@atlas.example");
  // Nothing has left before the confirmation.
  const [before] = await localQuery<{ status: string }>("select status from public.chat_plugin_actions where meeting_id = $1 order by created_at desc limit 1", [meetingId]);
  expect(before.status).toBe("pending");
  await card.getByTestId("app-action-confirm").click();
  await expect(card).toHaveAttribute("data-status", "done");
  const sent = await localQuery<{ status: string }>("select status from public.chat_plugin_actions where meeting_id = $1", [meetingId]);
  expect(sent.map((s) => s.status)).toEqual(["done"]);
  await shot(page, "scn-o-follow-up-sent");
});

test("from the meeting's conversation, the Proposal Writer starts on Atlas; the proposal is a document, downloaded", async () => {
  await page.goto(`/meetings/${meetingId}`);
  await page.getByTestId("meeting-ask").click();
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("meeting-banner")).toContainText(TITLE);

  const composer = page.getByRole("textbox", { name: "Écrivez votre message…" });
  await composer.click();
  await composer.pressSequentially("/propo");
  const menu = page.getByRole("listbox", { name: "Applis" });
  await expect(menu.getByRole("option").first()).toContainText("Proposition commerciale");
  await composer.press("Enter");
  await expect(page).toHaveURL(/\/apps\/[0-9a-f-]{36}\?client=[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Proposition commerciale" })).toBeVisible();
  // The conversation's client is already chosen in the form.
  await expect(page.getByRole("combobox", { name: "Client" })).toContainText("Atlas");
  await page.getByLabel("Besoins du client *").fill("Refonte du site décidée en comité, avec commande en ligne. [[proposal]]");
  await page.getByRole("button", { name: "Lancer", exact: true }).click();

  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
  await expect(answersIn(page)).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  const answer = answersIn(page).last();
  await expect(answer).toContainText("Tool instructions received: Proposal Writer");
  const panel = page.getByTestId("artifact-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("heading", { level: 2 }).first()).toHaveText("[TEST] Proposition commerciale — Atlas");
  await expect(panel).toContainText("Refonte du site décidée en comité");
  await expect(answer.getByTestId("artifact-card")).toContainText("Document · version 1");
  await shot(page, "scn-o-proposal");

  for (const [label, extension, magic] of [["PDF", ".pdf", "%PDF-"], ["Word (.docx)", ".docx", "PK"]] as const) {
    await panel.getByRole("button", { name: "Télécharger" }).click();
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: label }).click()]);
    expect(file.suggestedFilename()).toMatch(new RegExp(`proposition-commerciale-atlas\\${extension}$`));
    expect(readFileSync((await file.path())!).subarray(0, magic.length).toString()).toBe(magic);
  }
});

test("blocked steps are said, never faked: no CRM plugin and no connected dashboard source", async () => {
  await page.goto("/integrations");
  const main = page.getByRole("main");
  for (const crm of ["hubspot", "pipedrive", "salesforce"]) await expect(main.getByTestId(`provider-${crm}`)).toContainText("Bientôt disponible");
  // Nothing real is connected on a test server: only the simulated "Applis de test" may say "Connecté".
  await expect(main.locator('[data-testid^="category-"]').getByText("Connecté", { exact: true })).toHaveCount(0);
});

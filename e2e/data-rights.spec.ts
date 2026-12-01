import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import pg from "pg";
import { unzipSync, strFromU8 } from "fflate";
import { test, expect, type Browser, type Page } from "@playwright/test";
import { latestLinkFor } from "./mail";
import { applyTheme, openEmailLink, openSetup, shot, signIn, skipAvatarStep, TEAM } from "./helpers";

/**
 * Mission 07 part 2 — the four journeys of "Vos données" in the browser (production build, simulated AI):
 * a person exports their data and deletes their account; the Owner exports the company's data, schedules its
 * deletion (said on every page, AI stopped), cancels it, schedules it again; our console sees only the state
 * and the date; once the grace period is over, our clock deletes the company and the Owner's account.
 */
const run = Date.now().toString(36);
const owner = `rights-owner-${run}@demo.local`;
const member = `rights-member-${run}@demo.local`;
const companyName = `Atelier Données ${run}`;
const CRON = process.env.E2E_CRON_SECRET ?? "e2e-cron-secret";

test.describe.configure({ mode: "serial" });

let ownerPage: Page;
let memberPage: Page;

async function db<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const status = JSON.parse(execSync("supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString()) as { DB_URL: string };
  const client = new pg.Client({ connectionString: status.DB_URL });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}

/** Waits for the export to be ready, downloads it, and returns its files. */
async function downloadExport(page: Page, testId: string): Promise<Map<string, string>> {
  const card = page.getByTestId(testId);
  await card.getByRole("button", { name: /^Exporter/ }).click();
  await expect(card.getByText("Préparation de l'export…")).toBeVisible();
  await expect(card.getByText("Votre export est prêt.")).toBeVisible({ timeout: 60_000 });
  await expect(card.getByText(/Téléchargeable jusqu'au/)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), card.getByTestId("export-download").first().click()]);
  expect(download.suggestedFilename()).toMatch(/^cendr-export-(personal|company)-\d{4}-\d{2}-\d{2}\.zip$/);
  const zip = unzipSync(new Uint8Array(readFileSync((await download.path())!)));
  return new Map(Object.entries(zip).map(([path, bytes]) => [path, strFromU8(bytes)]));
}

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  ownerPage = await (await browser.newContext({ locale: "fr-FR" })).newPage();
  memberPage = await (await browser.newContext({ locale: "fr-FR" })).newPage();
});

test("setup: a company, a colleague, a conversation", async () => {
  await signIn(ownerPage, owner);
  await ownerPage.getByLabel("Votre nom").fill("Claire Martin");
  await ownerPage.getByLabel("Nom de l'entreprise").fill(companyName);
  await ownerPage.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(ownerPage);
  await ownerPage.getByRole("button", { name: "Continuer" }).click();
  await openSetup(ownerPage, "invite");
  await expect(ownerPage.getByRole("heading", { name: "Invitez votre équipe" })).toBeVisible();
  const sent = new Date(Date.now() - 1000);
  await ownerPage.getByLabel("Adresses e-mail").fill(member);
  await ownerPage.getByRole("button", { name: "Envoyer les invitations" }).click();
  await expect(ownerPage.getByText("E-mail envoyé")).toHaveCount(1);

  await applyTheme(memberPage);
  await openEmailLink(memberPage, await latestLinkFor(member, sent));
  await memberPage.getByRole("button", { name: "Accepter l'invitation" }).click();
  await memberPage.getByLabel("Votre nom").fill("Olivier Petit");
  await memberPage.getByRole("button", { name: "Continuer" }).click();
  await expect(memberPage.getByRole("heading", { name: "Que puis-je faire pour vous ?" })).toBeVisible();
  await memberPage.getByRole("textbox", { name: "Écrivez votre message…" }).fill(`Note de réunion ${run}`);
  await memberPage.getByRole("button", { name: "Envoyer" }).click();
  await expect(memberPage).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
  await expect(memberPage.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
});

test("Exporter mes données: prepared in the background, then a ZIP with a README in French and English", async () => {
  await memberPage.goto("/profile#data");
  await expect(memberPage.getByRole("heading", { name: "Vos données" })).toBeVisible();
  const files = await downloadExport(memberPage, "export-personal");
  expect(files.get("README.md")).toContain("## Français");
  expect(files.get("README.md")).toContain("## English");
  expect([...files.values()].join("\n")).toContain(`Note de réunion ${run}`);
  expect([...files.keys()].some((p) => p.startsWith("conversations/") && p.endsWith(".md"))).toBe(true);
  await shot(memberPage, "m07-01-profile-export-ready");
});

test("the Owner cannot delete their account alone, and the profile says why; phone width, dark, reduced motion", async ({ browser }) => {
  await ownerPage.goto("/profile#data");
  const section = ownerPage.getByTestId("delete-account");
  await expect(section.getByText(/Vous êtes le propriétaire de « Atelier Données/)).toBeVisible();
  await expect(section.getByRole("button", { name: "Supprimer mon compte" })).toHaveCount(0);

  // Same page on a phone, in the dark theme, with reduced motion: readable, nothing wider than the screen.
  const phone = await browser.newContext({ locale: "fr-FR", viewport: { width: 390, height: 844 }, colorScheme: "dark", reducedMotion: "reduce" });
  await phone.addCookies(await ownerPage.context().cookies());
  const small = await phone.newPage();
  await small.goto("/profile#data");
  await expect(small.getByRole("heading", { name: "Vos données" })).toBeVisible();
  expect(await small.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await shot(small, "m07-02-profile-phone-dark");
  await phone.close();
});

test("Exporter les données de l'entreprise: the Owner's, without anybody's conversation", async () => {
  await ownerPage.goto("/admin/company#data");
  await expect(ownerPage.getByRole("heading", { name: "Les données de l'entreprise", exact: true })).toBeVisible();
  const files = await downloadExport(ownerPage, "export-company");
  expect(files.has("members/members.json")).toBe(true);
  expect(files.get("members/members.json")).toContain(member);
  expect([...files.keys()].some((p) => p.startsWith("conversations/") || p.startsWith("personal-memory/"))).toBe(false);
  expect([...files.values()].join("\n")).not.toContain(`Note de réunion ${run}`);
  await shot(ownerPage, "m07-03-company-export-ready");
});

test("Supprimer mon compte: the e-mail retyped, then signed out with a notice", async () => {
  await memberPage.goto("/profile#data");
  await memberPage.getByTestId("delete-account").getByRole("button", { name: "Supprimer mon compte" }).click();
  const dialog = memberPage.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Supprimer définitivement votre compte ?" })).toBeVisible();
  await expect(dialog.getByText("Reste dans l'entreprise, signé « Ancien membre »")).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Supprimer définitivement" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/Tapez votre adresse e-mail pour confirmer/).fill("autre@demo.local");
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/Tapez votre adresse e-mail pour confirmer/).fill(member);
  await shot(memberPage, "m07-04-delete-account-dialog");
  await confirm.click();
  // Erasing an account is several steps (the database function, its queued files, then the sign-in account): a few
  // seconds on a machine busy with the whole suite, more than the default wait.
  await expect(memberPage).toHaveURL(/\/login\?account=deleted$/, { timeout: 20_000 });
  await expect(memberPage.getByText("Votre compte a été supprimé.")).toBeVisible();
  expect(await db("select 1 from auth.users where email = $1", [member])).toHaveLength(0);
  // Signed out for good: the app sends the browser back to the sign-in page.
  await memberPage.goto("/profile");
  await expect(memberPage).toHaveURL(/\/login/);
});

test("Supprimer l'entreprise: scheduled with its name retyped, said on every page, AI stopped, then cancelled", async () => {
  await ownerPage.goto("/admin/company#data");
  const card = ownerPage.getByTestId("company-deletion");
  await expect(card.getByText(/après un délai de 30 jours/)).toBeVisible();
  await card.getByRole("button", { name: "Supprimer l'entreprise" }).click();
  const dialog = ownerPage.getByRole("dialog");
  await dialog.getByLabel(/Tapez le nom de l'entreprise pour confirmer/).fill(companyName);
  await dialog.getByRole("button", { name: "Programmer la suppression" }).click();
  await expect(ownerPage.getByText("Suppression programmée.")).toBeVisible();
  await expect(card.getByText(/Suppression prévue le/)).toBeVisible();
  await expect(ownerPage.getByTestId("deletion-banner")).toContainText("Cette entreprise sera supprimée le");
  await shot(ownerPage, "m07-05-company-deletion-scheduled");

  // In the chat: the banner, and the composer says why the AI does not answer (never "limit reached").
  await ownerPage.goto("/chat");
  await expect(ownerPage.getByTestId("deletion-banner")).toBeVisible();
  await expect(ownerPage.getByRole("alert").filter({ hasText: "La suppression de l'entreprise est programmée : l'IA est arrêtée d'ici là." })).toBeVisible();
  await expect(ownerPage.getByText("Votre entreprise a atteint sa limite de crédits IA pour ce mois.", { exact: false })).toHaveCount(0);
  await expect(ownerPage.getByRole("textbox", { name: "Écrivez votre message…" })).toBeDisabled();
  await shot(ownerPage, "m07-06-chat-during-grace");

  await ownerPage.goto("/admin/company#data");
  await card.getByRole("button", { name: "Annuler la suppression" }).click();
  await ownerPage.getByRole("dialog").getByRole("button", { name: "Annuler la suppression" }).click();
  await expect(ownerPage.getByText("Suppression annulée.")).toBeVisible();
  await expect(ownerPage.getByTestId("deletion-banner")).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Supprimer l'entreprise" })).toBeVisible();
});

test("our console sees the state and the date only; after the grace period our clock deletes the company", async ({ browser }) => {
  await ownerPage.goto("/admin/company#data");
  await ownerPage.getByTestId("company-deletion").getByRole("button", { name: "Supprimer l'entreprise" }).click();
  await ownerPage.getByRole("dialog").getByLabel(/Tapez le nom de l'entreprise pour confirmer/).fill(companyName);
  await ownerPage.getByRole("dialog").getByRole("button", { name: "Programmer la suppression" }).click();
  await expect(ownerPage.getByTestId("deletion-banner")).toBeVisible();

  const admin = await (await browser.newContext({ locale: "fr-FR" })).newPage();
  await signIn(admin, TEAM);
  await admin.goto("/platform/companies");
  await admin.getByPlaceholder("Rechercher une entreprise ou une adresse").fill(companyName);
  const row = admin.getByRole("row", { name: new RegExp(companyName) });
  await expect(row.getByTestId("deletion-scheduled")).toContainText("Suppression le");
  // Nothing in our console schedules, cancels or opens it.
  await expect(row.getByRole("button", { name: /Supprimer|Annuler la suppression|Exporter/ })).toHaveCount(0);
  await expect(admin.getByLabel("Délai avant la suppression d'une entreprise")).toHaveValue("30");
  await shot(admin, "m07-07-console-deletion-state");

  // The grace period ends (the date moved back, as time would); our clock deletes it.
  await db("update public.companies set deletion_due_at = now() - interval '1 minute' where name = $1", [companyName]);
  for (let i = 0; i < 6 && (await db("select 1 from public.companies where name = $1", [companyName])).length; i++) {
    const response = await admin.request.get("/api/cron/workflows", { headers: { Authorization: `Bearer ${CRON}` } });
    expect(response.status()).toBe(200);
  }
  expect(await db("select 1 from public.companies where name = $1", [companyName])).toHaveLength(0);
  expect(await db("select 1 from auth.users where email = $1", [owner])).toHaveLength(0);
  await admin.reload();
  await admin.getByPlaceholder("Rechercher une entreprise ou une adresse").fill(companyName);
  await expect(admin.getByRole("row", { name: new RegExp(companyName) })).toHaveCount(0);
  await admin.context().close();
});

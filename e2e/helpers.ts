import { execSync } from "node:child_process";
import pg from "pg";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { latestLinkFor } from "./mail";
import { totpCode } from "../tests/helpers/totp";
import { readTwoStepSecrets, rememberTwoStepSecret } from "./two-step-secrets";

const shots = process.env.E2E_SCREENSHOTS;

/**
 * Our team's test account for this run (e2e/global-setup.ts: one per run, or `E2E_TEAM_EMAIL` to reuse one). Before
 * Mission 29 every run shared `platform@demo.local`, whose two-step factor one run could reset under another.
 */
export const TEAM = process.env.E2E_TEAM_EMAIL ?? "platform@demo.local";

/** Full-page screenshot into $E2E_SCREENSHOTS (used for the founder's step reports). */
export async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

/** E2E_THEME=light: the same screens in the light theme (screenshots for the visual check). */
export async function applyTheme(page: Page) {
  if (process.env.E2E_THEME) await page.context().addCookies([{ name: "theme", value: process.env.E2E_THEME, url: process.env.E2E_BASE_URL ?? "http://localhost:3000" }]);
}

/** Where the links of our e-mails point: the app's configured address (NEXT_PUBLIC_APP_URL of the local build). */
const LINK_ORIGIN = "http://localhost:3000";

/**
 * Opens an e-mail's link at the address under test (Playwright's baseURL, e.g. a second server on :3100). The link's
 * origin is rewritten; the auth server's redirect back to the configured address (a sign-in asked in this browser
 * confirms through it) cannot be rerouted in the browser, which routes only a navigation's first request, so the
 * redirects are followed by request (same cookies) until one comes back to the app, which the browser opens here.
 */
async function openLinkHere(page: Page, link: string, here: string) {
  if (here === LINK_ORIGIN) return page.goto(link);
  const local = (u: URL) => (u.origin === LINK_ORIGIN ? new URL(u.pathname + u.search + u.hash, here) : u);
  let url = local(new URL(link));
  for (let hop = 0; hop < 5; hop++) {
    const response = await page.request.get(url.toString(), { maxRedirects: 0 });
    const location = response.headers()["location"];
    if (response.status() < 300 || response.status() >= 400 || !location) break;
    url = local(new URL(location, url));
    if (url.origin === here) break;
  }
  return page.goto(url.toString());
}

/** Opens another e-mail's link (an invitation…) at the address under test, like `signIn` does (any port). */
export async function openEmailLink(page: Page, link: string) {
  return openLinkHere(page, link, new URL(process.env.E2E_BASE_URL ?? LINK_ORIGIN).origin);
}

/** Signs in with a magic link read from the local test mailbox, followed at the address under test. */
export async function signIn(page: Page, email: string) {
  const before = new Date(Date.now() - 1000);
  await applyTheme(page);
  await page.goto("/login");
  const here = new URL(page.url()).origin;
  await page.getByLabel("Adresse e-mail").fill(email);
  // One link per second and per address, and thirty every five minutes for the whole machine (supabase/config.toml, the
  // limits of the hosted project too: never raised for the tests). Refused, the link is asked for again.
  await expect(async () => {
    const ask = page.getByRole("button", { name: "Recevoir mon lien" });
    if (await ask.isVisible()) await ask.click();
    await expect(page.getByRole("heading", { name: "Vérifiez votre boîte mail" })).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000, intervals: [1_500, 5_000] });
  await openLinkHere(page, await latestLinkFor(email, before), here);
  await passTwoStep(page, email);
}

/**
 * Two-step sign-in, like a person with an authenticator app: our team sets it up at the first sign-in
 * (the key is kept for the next ones, per address, for this run); later sign-ins enter the code.
 */
export async function passTwoStep(page: Page, email: string) {
  await page.waitForLoadState("domcontentloaded");
  if (!new URL(page.url()).pathname.startsWith("/auth/two-step")) return;
  if (await page.getByTestId("two-step-qr").or(page.getByRole("heading", { name: "Protégez votre accès" })).first().isVisible()) {
    const secret = (await page.getByTestId("two-step-secret").textContent())!.trim();
    rememberTwoStepSecret(email, secret);
    await page.getByLabel("Code à 6 chiffres").fill(totpCode(secret));
    await page.getByRole("button", { name: "Activer la double authentification" }).click();
  } else {
    await page.getByLabel("Code à 6 chiffres").fill(totpCode(readTwoStepSecrets()[email]));
    await page.getByRole("button", { name: "Valider" }).click();
  }
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/two-step"));
}

/**
 * `E2E_NO_RENDER_WORKER=1`: this run has no render worker (the on-demand CI workflow by default). The tests that need
 * a real MP4 skip that part, saying why; what comes before it (forms, previews, plans) still runs.
 */
export const NO_RENDER_WORKER = process.env.E2E_NO_RENDER_WORKER === "1";
export const NO_RENDER_WORKER_REASON = "No render worker in this run (E2E_NO_RENDER_WORKER=1): the MP4 cannot be made here.";

/**
 * A new Owner with their own company (the scenario stories): sign-in, name and company, the avatar skipped; the page
 * is left on "Présentez votre entreprise", whose steps are optional.
 */
export async function startCompany(page: Page, email: string, person: string, company: string) {
  await signIn(page, email);
  await page.getByLabel("Votre nom").fill(person);
  await page.getByLabel("Nom de l'entreprise").fill(company);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await expect(page.getByRole("heading", { name: "Présentez votre entreprise" })).toBeVisible();
}

/** The answers drawn in the page (inside <main>: a streamed page can hold a hidden copy of its content for a moment). */
export const answersIn = (page: Page) => page.getByRole("main").locator("article");

/** Sends a message from the chat's box and waits until its answer is completely written; returns that answer. */
export async function sendMessage(page: Page, text: string) {
  const before = await answersIn(page).count();
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill(text);
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(answersIn(page)).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  return answersIn(page).last();
}

/** Picks a model in the conversation's model picker (`item`: the menu item's name, e.g. /^Sonnet 5\.5/). */
export async function chooseModel(page: Page, item: RegExp) {
  await page.getByRole("button", { name: "Choisir le modèle" }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

/** A query on the local database (checks that nothing was stored where it must not be, in the stories). */
export async function localQuery<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const status = JSON.parse(execSync("supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString()) as { DB_URL: string };
  const client = new pg.Client({ connectionString: status.DB_URL });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}

/** Onboarding: the avatar step comes right after the company is created; most specs skip it. */
export async function skipAvatarStep(page: Page) {
  await expect(page.getByRole("heading", { name: "Créez votre avatar" })).toBeVisible();
  await page.getByRole("button", { name: "Plus tard" }).click();
}

/** Setup screens opened from the home page's checklist (invite, client, document): each returns home. */
export async function openSetup(page: Page, step: "invite" | "client" | "document") {
  await page.waitForURL((url) => url.pathname === "/" || url.pathname === "/chat");
  await page.goto(`/onboarding?step=${step}`);
}

// The links in our e-mails point at the app's configured address (localhost:3000): a run against
// another address (E2E_BASE_URL, e.g. a second dev server) follows them there.
const base = process.env.E2E_BASE_URL;
export const rerouted = Boolean(base && !base.startsWith("http://localhost:3000"));

/** E-mail links and redirects to the configured address lead to the one under test. */
export async function followLinksHere(context: BrowserContext) {
  if (rerouted) await context.route(/^http:\/\/localhost:3000\//, (route) => route.fulfill({ status: 302, headers: { location: route.request().url().replace("http://localhost:3000", base!) } }));
}

async function localDb(sql: string, params: unknown[]) {
  const status = JSON.parse(execSync("supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString()) as { DB_URL: string };
  const client = new pg.Client({ connectionString: status.DB_URL });
  await client.connect();
  try {
    await client.query(sql, params);
  } finally {
    await client.end();
  }
}

/**
 * signIn() that also works against another address (followLinksHere on the context): the e-mail's link is
 * followed here (`openLinkHere`), then the page opens `landing` here. `twoStep` (our team): a development server runs the set-up step twice (React's strict
 * mode), which the auth server refuses, so a verified key is set in the local database instead and the
 * sign-in asks for its code.
 */
export async function signInHere(page: Page, email: string, landing: string, options: { twoStep?: boolean } = {}) {
  if (!rerouted) return signIn(page, email);
  const before = new Date(Date.now() - 1000);
  await applyTheme(page);
  await page.goto("/login");
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByRole("button", { name: "Recevoir mon lien" }).click();
  await expect(page.getByRole("heading", { name: "Vérifiez votre boîte mail" })).toBeVisible();
  await openLinkHere(page, await latestLinkFor(email, before), new URL(page.url()).origin).catch(() => undefined);
  await expect.poll(async () => (await page.context().cookies()).some((c) => c.name.includes("auth-token") && !c.name.includes("code-verifier")), { timeout: 20_000 }).toBe(true);
  if (options.twoStep) {
    const secret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    await localDb("delete from auth.mfa_factors where user_id = (select id from auth.users where email = $1)", [email]);
    await localDb(
      "insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) select gen_random_uuid(), id, 'e2e', 'totp', 'verified', now(), now(), $2 from auth.users where email = $1",
      [email, secret],
    );
    rememberTwoStepSecret(email, secret);
    await page.goto("/auth/two-step");
    await passTwoStep(page, email);
  }
  await page.goto(landing);
}

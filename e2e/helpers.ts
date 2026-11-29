import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { latestLinkFor } from "./mail";
import { totpCode } from "../tests/helpers/totp";

const shots = process.env.E2E_SCREENSHOTS;

/** Full-page screenshot into $E2E_SCREENSHOTS (used for the founder's step reports). */
export async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

/** Signs in with a magic link read from the local test mailbox. */
/** E2E_THEME=light: the same screens in the light theme (screenshots for the visual check). */
export async function applyTheme(page: Page) {
  if (process.env.E2E_THEME) await page.context().addCookies([{ name: "theme", value: process.env.E2E_THEME, url: process.env.E2E_BASE_URL ?? "http://localhost:3000" }]);
}

export async function signIn(page: Page, email: string) {
  const before = new Date(Date.now() - 1000);
  await applyTheme(page);
  await page.goto("/login");
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByRole("button", { name: "Recevoir mon lien" }).click();
  await expect(page.getByRole("heading", { name: "Vérifiez votre boîte mail" })).toBeVisible();
  // The e-mail's link points at the configured address (:3000): followed at this run's own address. The
  // sign-in then sends the browser back to the configured address once (`next`, Supabase's redirect):
  // that request is caught and made here instead (the session cookie is per host, not per port).
  const link = new URL(await latestLinkFor(email, before));
  const here = new URL(process.env.E2E_BASE_URL ?? link.origin);
  link.protocol = here.protocol;
  link.host = here.host;
  if (rerouted) {
    const toConfigured = page.waitForRequest((r) => r.url().startsWith("http://localhost:3000/"), { timeout: 20_000 }).catch(() => null);
    await page.goto(link.toString()).catch(() => undefined);
    const caught = await toConfigured;
    if (caught) {
      const target = new URL(caught.url());
      // The browser first shows its error page for the refused address: then this one opens.
      await page.waitForURL(/^chrome-error:/, { timeout: 5_000 }).catch(() => undefined);
      await page.goto(`${here.origin}${target.pathname}${target.search}`);
    }
  } else {
    await page.goto(link.toString());
  }
  await passTwoStep(page, email);
}

/**
 * Two-step sign-in, like a person with an authenticator app: our team sets it up at the first sign-in
 * (the key is kept for the next ones, per address, for this run); later sign-ins enter the code.
 */
export async function passTwoStep(page: Page, email: string) {
  await page.waitForLoadState("domcontentloaded");
  if (!new URL(page.url()).pathname.startsWith("/auth/two-step")) return;
  const secrets = readSecrets();
  if (await page.getByTestId("two-step-qr").or(page.getByRole("heading", { name: "Protégez votre accès" })).first().isVisible()) {
    const secret = (await page.getByTestId("two-step-secret").textContent())!.trim();
    secrets[email] = secret;
    mkdirSync("test-results", { recursive: true });
    writeFileSync(SECRETS, JSON.stringify(secrets));
    await page.getByLabel("Code à 6 chiffres").fill(totpCode(secret));
    await page.getByRole("button", { name: "Activer la double authentification" }).click();
  } else {
    await page.getByLabel("Code à 6 chiffres").fill(totpCode(secrets[email]));
    await page.getByRole("button", { name: "Valider" }).click();
  }
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/two-step"));
}

const SECRETS = "test-results/.two-step-secrets.json";
function readSecrets(): Record<string, string> {
  return existsSync(SECRETS) ? (JSON.parse(readFileSync(SECRETS, "utf8")) as Record<string, string>) : {};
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
 * signIn() that also works against another address (followLinksHere on the context): the e-mail's link
 * ends on the configured address, whose session cookie (per host) is the same here; the page then opens
 * `landing` here. `twoStep` (our team): a development server runs the set-up step twice (React's strict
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
  await page.goto(await latestLinkFor(email, before)).catch(() => undefined);
  await expect.poll(async () => (await page.context().cookies()).some((c) => c.name.includes("auth-token") && !c.name.includes("code-verifier")), { timeout: 20_000 }).toBe(true);
  if (options.twoStep) {
    const secret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    await localDb("delete from auth.mfa_factors where user_id = (select id from auth.users where email = $1)", [email]);
    await localDb(
      "insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) select gen_random_uuid(), id, 'e2e', 'totp', 'verified', now(), now(), $2 from auth.users where email = $1",
      [email, secret],
    );
    mkdirSync("test-results", { recursive: true });
    writeFileSync(SECRETS, JSON.stringify({ ...readSecrets(), [email]: secret }));
    await page.goto("/auth/two-step");
    await passTwoStep(page, email);
  }
  await page.goto(landing);
}

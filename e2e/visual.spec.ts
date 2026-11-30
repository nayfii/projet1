import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { setScheme, type Scheme } from "./a11y-helpers";
import { openSetup, signIn, skipAvatarStep } from "./helpers";

/**
 * Visual snapshots of key pages (Mission 27b, docs/ACCESSIBILITY.md §5; FEATURE_MATRIX DES-11): Sombre and Clair,
 * computer and phone width, compared with the committed images in `e2e/visual.spec.ts-snapshots/` (Linux Chromium
 * baselines: another system draws text differently). A fresh company per run with fixed names; the simulated model
 * (AI_FAKE_PROVIDER=true) writes the same answers; reduced motion and Playwright's own animation stop; what changes
 * from run to run (dates, the account's address, the clock) is masked.
 *
 * After an intended visual change: `--update-snapshots` on this spec (same command as the run), look at the new
 * images, commit them with the change.
 */
const run = Date.now().toString(36);
const owner = `visual-${run}@demo.local`;
const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 780 };

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let conversation = "";
let client = "";

async function newContext(browser: Browser) {
  return browser.newContext({ locale: "fr-FR", timezoneId: "Europe/Paris", viewport: DESKTOP, deviceScaleFactor: 1, reducedMotion: "reduce" });
}

/** What changes from one run to the next: the account's address and dates, the clock, the version. */
function dynamic(p: Page): Locator[] {
  return [
    p.locator("[data-shell-sidebar] [aria-haspopup='menu']").filter({ hasText: "@" }),
    p.getByTestId("home-date"),
    p.locator("time"),
    p.locator("[data-visual-mask]"),
  ];
}

async function show(p: Page, path: string, scheme: Scheme, size: { width: number; height: number }) {
  await setScheme(p.context(), scheme);
  await p.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await p.setViewportSize(size);
  await p.goto(path);
  await expect(p.locator("main").first()).toBeVisible();
}

async function snap(p: Page, name: string, mask: Locator[] = []) {
  await p.evaluate(() => document.fonts.ready);
  // The pointer away from every hover state.
  await p.mouse.move(0, 0);
  await expect(p).toHaveScreenshot(`${name}.png`, { mask: [...dynamic(p), ...mask], maxDiffPixelRatio: 0.01, animations: "disabled", caret: "hide" });
}

test.beforeAll(async ({ browser }) => {
  context = await newContext(browser);
  page = await context.newPage();
});
test.afterAll(async () => context.close());

test("sign-in", async () => {
  await show(page, "/login", "dark", DESKTOP);
  await expect(page.getByLabel("Adresse e-mail")).toBeVisible();
  await snap(page, "login-sombre-desktop");
  await show(page, "/login", "light", PHONE);
  await expect(page.getByLabel("Adresse e-mail")).toBeVisible();
  await snap(page, "login-clair-phone");
});

test("a fresh company with one client and one conversation", async () => {
  test.setTimeout(120_000);
  await page.setViewportSize(DESKTOP);
  await setScheme(context, "light");
  await signIn(page, owner);
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill("Atelier Lumière");
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Continuer" }).click();
  await openSetup(page, "client");
  await page.getByLabel("Nom du client").fill("Client Horizon");
  await page.getByRole("button", { name: "Créer le client" }).click();
  await page.waitForURL((url) => url.pathname === "/" || url.pathname === "/chat");

  await page.goto("/chat");
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Prépare le lancement [[code]] [[compare]] [[timeline]]");
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}/, { timeout: 20_000 });
  await expect(page.locator("main article")).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  conversation = new URL(page.url()).pathname;

  await page.goto("/clients");
  await page.getByRole("main").getByRole("link", { name: /Client Horizon/ }).first().click();
  await page.waitForURL(/\/clients\/[0-9a-f-]{36}/);
  client = new URL(page.url()).pathname;
});

test("home", async () => {
  for (const [scheme, size, name] of [
    ["dark", DESKTOP, "home-sombre-desktop"],
    ["light", DESKTOP, "home-clair-desktop"],
    ["light", PHONE, "home-clair-phone"],
  ] as const) {
    await show(page, "/", scheme, size);
    await expect(page.getByTestId("home-continue")).toBeVisible();
    await snap(page, name);
  }
});

test("chat: a new conversation and a conversation with answer blocks", async () => {
  await show(page, "/chat", "light", DESKTOP);
  await snap(page, "chat-new-clair-desktop");
  await show(page, "/chat", "dark", PHONE);
  await snap(page, "chat-new-sombre-phone");
  for (const [scheme, size, name] of [
    ["dark", DESKTOP, "conversation-sombre-desktop"],
    ["light", DESKTOP, "conversation-clair-desktop"],
    ["light", PHONE, "conversation-clair-phone"],
  ] as const) {
    await show(page, conversation, scheme, size);
    await expect(page.locator("main article").first()).toBeVisible();
    // The code is highlighted once its library is loaded: wait for it, so the colours are the final ones.
    await expect(page.locator("main pre code.hljs").first()).toBeVisible({ timeout: 20_000 });
    await snap(page, name);
  }
});

test("chat: the right panel open", async () => {
  await show(page, conversation, "light", DESKTOP);
  // Once the page is interactive (the code's colours come from the browser), the message is typed and sent.
  await expect(page.locator("main pre code.hljs").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Prépare la facture [[invoice]]");
  await expect(page.getByRole("button", { name: "Envoyer", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(page.getByTestId("artifact-panel")).toContainText("Facture n° 2026-042", { timeout: 20_000 });
  await expect(page.locator("main article")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId("artifact-panel")).toContainText("Facture n° 2026-042");
  await expect(page.getByRole("button", { name: "Envoyer", exact: true })).toBeDisabled();
  await snap(page, "right-panel-clair-desktop");
});

test("clients, a client space, the profile, the administration", async () => {
  await show(page, "/clients", "dark", DESKTOP);
  await snap(page, "clients-sombre-desktop");
  await show(page, client, "light", DESKTOP);
  await snap(page, "client-space-clair-desktop", [page.getByText(/^Client depuis /)]);
  await show(page, "/profile", "dark", DESKTOP);
  await snap(page, "profile-sombre-desktop", [page.getByRole("main").getByText(owner)]);
  await show(page, "/admin", "light", DESKTOP);
  await snap(page, "admin-overview-clair-desktop");
});

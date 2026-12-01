import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { audit, focused, setScheme, type Scheme } from "./a11y-helpers";
import { openSetup, signIn, skipAvatarStep, TEAM } from "./helpers";
import { db } from "./home-seed";

/**
 * Accessibility of the key pages (Mission 27b, docs/ACCESSIBILITY.md; FEATURE_MATRIX DES-10): axe-core's WCAG 2.2 A
 * and AA rules on sign-in, onboarding, the member's pages, the company administration, our console and Studio, in
 * Sombre and Clair, at computer width and, where the layout changes, at phone width; menus and the right panel open.
 * Serious and critical violations fail. A fresh company per run; AI_FAKE_PROVIDER=true ("[[…]]" asks the simulated
 * model for answer blocks). Contexts use reduced motion so entrances are finished when axe reads the colours.
 */
const run = Date.now().toString(36);
const owner = `a11y-owner-${run}@demo.local`;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let conversation = "";
let clientUrl = "";
let workflowUrl = "";

async function newContext(browser: Browser) {
  return browser.newContext({ locale: "fr-FR", viewport: DESKTOP, reducedMotion: "reduce" });
}

/** Opens `path` in Sombre then in Clair and audits it each time (after `prepare`, e.g. a menu opened). */
async function bothSchemes(p: Page, path: string, name: string, prepare?: (p: Page) => Promise<void>, options?: Parameters<typeof audit>[2]) {
  for (const scheme of ["dark", "light"] as Scheme[]) {
    await setScheme(p.context(), scheme);
    await p.emulateMedia({ colorScheme: scheme });
    await p.goto(path);
    await expect(p.locator("main").first()).toBeVisible();
    if (prepare) await prepare(p);
    await audit(p, `${name} — ${scheme === "dark" ? "Sombre" : "Clair"}${(p.viewportSize()?.width ?? 0) < 600 ? ", phone" : ""}`, options);
  }
}

test.beforeAll(async ({ browser }) => {
  context = await newContext(browser);
  page = await context.newPage();
});
test.afterAll(async () => context.close());

test("sign-in and onboarding", async () => {
  test.setTimeout(180_000);
  for (const scheme of ["dark", "light"] as Scheme[]) {
    await setScheme(context, scheme);
    await page.goto("/login");
    await expect(page.getByLabel("Adresse e-mail")).toBeVisible();
    await audit(page, `sign-in — ${scheme === "dark" ? "Sombre" : "Clair"}`);
  }
  await page.setViewportSize(PHONE);
  await page.reload();
  await audit(page, "sign-in — Clair, phone");
  await page.setViewportSize(DESKTOP);

  await setScheme(context, "dark");
  await signIn(page, owner);
  await expect(page.getByLabel("Votre nom")).toBeVisible();
  await audit(page, "onboarding: name and company — Sombre");
  await setScheme(context, "light");
  await page.reload();
  await expect(page.getByLabel("Votre nom")).toBeVisible();
  await audit(page, "onboarding: name and company — Clair");
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill(`Atelier Accès ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await expect(page.getByRole("heading", { name: "Créez votre avatar" })).toBeVisible();
  await audit(page, "onboarding: avatar — Clair");
  await skipAvatarStep(page).catch(() => undefined);
  await expect(page.getByRole("heading", { name: "Présentez votre entreprise" })).toBeVisible();
  await audit(page, "onboarding: company profile — Clair");
  await page.getByRole("button", { name: "Continuer" }).click();
  await openSetup(page, "client");
  await page.getByLabel("Nom du client").fill("Client Horizon");
  await page.getByRole("button", { name: "Créer le client" }).click();
  await page.waitForURL((url) => url.pathname === "/" || url.pathname === "/chat");
});

test("home, chat empty, a conversation with answer blocks, the right panel, the model picker and the + menu", async () => {
  test.setTimeout(240_000);
  await bothSchemes(page, "/", "home");
  await bothSchemes(page, "/chat", "chat, new conversation");

  await setScheme(context, "dark");
  await page.goto("/chat");
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Montre un exemple complet [[code]] [[math]] [[quiz]] [[compare]] [[timeline]] [[calculator]] [[form]] [[diagram]]");
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}/, { timeout: 20_000 });
  await expect(page.locator("main article")).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  conversation = new URL(page.url()).pathname;
  const answerReady = async (p: Page) => {
    await expect(p.locator("main article").first()).toBeVisible();
    await expect(p.getByTestId("diagram").getByRole("img").first()).toBeVisible({ timeout: 20_000 });
  };
  await bothSchemes(page, conversation, "chat, conversation with answer blocks", answerReady);

  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Prépare la facture [[invoice]]");
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(page.getByTestId("artifact-panel")).toContainText("Facture n° 2026-042", { timeout: 20_000 });
  await expect(page.locator("main article")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  const openPanel = async (p: Page) => {
    await answerReady(p);
    if (!(await p.getByTestId("artifact-panel").count())) await p.getByTestId("artifact-card").last().click();
    await expect(p.getByTestId("artifact-panel")).toContainText("Facture n° 2026-042");
  };
  await bothSchemes(page, conversation, "chat, right panel open", openPanel);

  const picker = async (p: Page) => {
    await answerReady(p);
    await p.getByRole("button", { name: "Choisir le modèle" }).click();
    await expect(p.getByRole("menu").or(p.getByRole("listbox")).or(p.getByRole("dialog")).first()).toBeVisible();
  };
  await bothSchemes(page, conversation, "chat, model picker open", picker);
  const plus = async (p: Page) => {
    await answerReady(p);
    await p.getByRole("button", { name: "Ajouter des fichiers et plus" }).click();
    await expect(p.getByRole("menu").first()).toBeVisible();
  };
  await bothSchemes(page, conversation, "chat, + menu open", plus);
  const search = async (p: Page) => {
    await answerReady(p);
    await p.getByRole("button", { name: /^Rechercher/ }).filter({ visible: true }).first().click();
    await expect(p.getByRole("dialog").getByRole("textbox", { name: "Rechercher" })).toBeFocused();
  };
  await bothSchemes(page, conversation, "chat, search dialog open", search);

  await page.setViewportSize(PHONE);
  await bothSchemes(page, "/", "home");
  await bothSchemes(page, conversation, "chat, conversation with answer blocks", answerReady);
  await page.setViewportSize(DESKTOP);
});

test("clients, Conscience, workflows, apps, profile", async () => {
  test.setTimeout(240_000);
  await bothSchemes(page, "/clients", "clients");
  await page.goto("/clients");
  await page.getByRole("main").getByRole("link", { name: /Client Horizon/ }).first().click();
  await page.waitForURL(/\/clients\/[0-9a-f-]{36}/);
  clientUrl = new URL(page.url()).pathname;
  await bothSchemes(page, clientUrl, "client space");
  await page.setViewportSize(PHONE);
  await bothSchemes(page, clientUrl, "client space");
  await page.setViewportSize(DESKTOP);

  await bothSchemes(page, "/memory", "Conscience (memory)");
  await bothSchemes(page, "/workflows", "workflows");
  await page.goto("/workflows");
  await page.getByTestId("template-meeting_minutes").click();
  await page.getByRole("button", { name: "Créer" }).click();
  await expect(page.getByTestId("workflow-editor")).toBeVisible();
  workflowUrl = new URL(page.url()).pathname;
  await bothSchemes(page, workflowUrl, "workflow editor", async (p) => {
    await expect(p.getByTestId("workflow-editor")).toBeVisible();
  });
  await bothSchemes(page, "/apps", "apps");
  // At launch the video apps show « Bientôt » (CLAUDE.md §11) until the render worker is hosted: audited in that state
  // too (a faded card's text fell to 3.2:1). The switch is put back at once, as global-setup left it.
  const [{ video }] = await db<{ video: boolean }>("select video_apps_enabled as video from public.platform_settings where id");
  await db("update public.platform_settings set video_apps_enabled = false where id");
  try {
    await bothSchemes(page, "/apps", "apps, video apps coming soon", async (p) => {
      await expect(p.getByText("Bientôt").first()).toBeVisible();
    });
  } finally {
    await db("update public.platform_settings set video_apps_enabled = $1 where id", [video]);
  }
  await bothSchemes(page, "/profile", "profile and appearance");
});

test("the company administration", async () => {
  test.setTimeout(180_000);
  await bothSchemes(page, "/admin", "administration: overview");
  await bothSchemes(page, "/admin/usage", "administration: usage");
  await bothSchemes(page, "/admin/activity", "administration: activity");
  await bothSchemes(page, "/admin/members", "administration: employees");
  await page.setViewportSize(PHONE);
  await bothSchemes(page, "/admin", "administration: overview");
  await page.setViewportSize(DESKTOP);
});

test("our console and Studio", async ({ browser }) => {
  test.setTimeout(240_000);
  const team = await newContext(browser);
  const p = await team.newPage();
  try {
    await setScheme(team, "dark");
    await signIn(p, TEAM);
    await bothSchemes(p, "/platform", "our console: home");
    await bothSchemes(p, "/platform/companies", "our console: companies");
    await bothSchemes(p, "/platform/usage", "our console: usage");
    await bothSchemes(p, "/platform/health", "our console: provider health");
    await bothSchemes(p, "/studio", "Studio: overview");
    await bothSchemes(p, "/studio/tasks", "Studio: tasks");
    await bothSchemes(p, "/studio/knowledge", "Studio: knowledge");
    await p.setViewportSize(PHONE);
    await bothSchemes(p, "/platform", "our console: home");
  } finally {
    await team.close();
  }
});

/**
 * Presses Tab `count` times and lists where the focus went ("" and tag "body": past the last stop, the browser's own
 * controls). From the top of the page, or `fromHere`: from the element that has the focus.
 */
async function tabStops(p: Page, count: number, options: { fromHere?: boolean } = {}) {
  if (!options.fromHere) {
    // A start mark before everything (not a stop itself): the next Tab goes to the page's first stop. `visible` sees an
  // outline or a ring on the element itself; fields that show the focus by their border (`focus-visible:border-ring`)
  // and the workflow canvas (its steps' ring, its links' colour) are checked by eye (docs/ACCESSIBILITY.md §4).
    await p.evaluate(() => {
      const mark = document.createElement("span");
      mark.tabIndex = -1;
      document.body.prepend(mark);
      mark.focus();
    });
  }
  const stops: Awaited<ReturnType<typeof focused>>[] = [];
  for (let i = 0; i < count; i++) {
    await p.keyboard.press("Tab");
    stops.push(await focused(p));
  }
  return stops;
}

test("keyboard: sign-in", async ({ browser }) => {
  const guest = await newContext(browser);
  const p = await guest.newPage();
  try {
    await p.goto("/login");
    await expect(p.getByLabel("Adresse e-mail")).toBeVisible();
    // The page opens with the focus in the e-mail field. Tab goes round the whole page (the language switch, the
    // password, both buttons) and comes back to it: no trap, and every stop shows where the focus is.
    await expect(p.getByLabel("Adresse e-mail")).toBeFocused();
    const stops = await tabStops(p, 9, { fromHere: true });
    expect(stops.map((s) => s.name)).toEqual(["Mot de passe oublié ?", "Mot de passe", "Afficher le mot de passe", "Se connecter", "Recevoir mon lien", "", "fr", "en", "Adresse e-mail"]);
    expect(stops.filter((s) => s.tag !== "body" && !s.visible), "every stop shows its focus").toEqual([]);
    await expect(p.getByLabel("Adresse e-mail")).toBeFocused();
    // Enter in the field signs in with the password (the form's first button); the link is one Tab stop further.
    await p.keyboard.type(`a11y-keyboard-${run}@demo.local`);
    const link = p.getByRole("button", { name: "Recevoir mon lien" });
    for (let i = 0; i < 6 && !(await link.evaluate((el) => el === document.activeElement)); i++) await p.keyboard.press("Tab");
    await expect(link).toBeFocused();
    await p.keyboard.press("Enter");
    await expect(p.getByRole("heading", { name: "Vérifiez votre boîte mail" })).toBeVisible();
  } finally {
    await guest.close();
  }
});

test("keyboard: the chat — tab order, visible focus, menus and dialogs close with Escape and give the focus back", async () => {
  test.setTimeout(120_000);
  await setScheme(context, "light");
  await page.goto(conversation);
  await expect(page.locator("main article").first()).toBeVisible();

  // The first stop skips the menu; then the menu, then the conversation. Every stop shows where the focus is: the
  // menu's width handle by its line (its ::after, in the focus ring's colour), a date field's own calendar button is
  // drawn by the browser.
  const stops = await tabStops(page, 45);
  expect(stops[0].name).toBe("Aller au contenu");
  const firstInMain = stops.findIndex((s) => s.where === "main");
  expect(stops.slice(1, firstInMain).every((s) => s.where === "menu"), JSON.stringify(stops.slice(0, firstInMain))).toBe(true);
  expect(stops[firstInMain].name).toBe("Auto, choisir le modèle");
  const handle = page.getByRole("separator", { name: /Largeur du menu/ });
  await handle.focus();
  const ring = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--ring").trim());
  expect(ring).not.toBe("");
  await expect.poll(() => handle.evaluate((el) => getComputedStyle(el, "::after").backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  const unseen = stops.filter((s) => s.tag !== "body" && !s.visible && !s.name.startsWith("Largeur du menu") && s.name !== "Lancement");
  expect(unseen, "every stop shows its focus").toEqual([]);

  // "Aller au contenu" takes the keyboard past the menu, to the conversation's first control.
  await tabStops(page, 1);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: /choisir le modèle/i })).toBeFocused();

  // The model picker: Enter opens it with the focus inside, arrows move, Escape closes and gives the focus back.
  const picker = page.getByRole("button", { name: /choisir le modèle/i });
  await picker.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("menuitem");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(picker).toBeFocused();

  // The "+" menu, the same way.
  const plus = page.getByRole("button", { name: "Ajouter des fichiers et plus" });
  await plus.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(plus).toBeFocused();

  // Search (Ctrl K) is a dialog: the focus goes into it, Escape closes it and the focus comes back to the message box.
  const composer = page.getByRole("textbox", { name: "Écrivez votre message…" });
  await composer.focus();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(composer).toBeFocused();

  // Writing and sending with the keyboard only.
  await page.keyboard.type("Bonjour, je navigue au clavier.");
  await page.keyboard.press("Enter");
  await expect(page.locator("main article")).toHaveCount(3, { timeout: 20_000 });
});

test("keyboard: no trap — Tab goes through the whole page and out, on the workflow editor and a client space", async () => {
  test.setTimeout(120_000);
  for (const path of [workflowUrl, clientUrl, "/admin/members"]) {
    await page.goto(path);
    await expect(page.locator("main").first()).toBeVisible();
    const stops = await tabStops(page, 160);
    const out = stops.findIndex((s) => s.tag === "body");
    expect(out, `${path}: Tab leaves the page after its last stop`).toBeGreaterThan(5);
    if (path === workflowUrl) {
      // The canvas is crossed too: its steps are stops of their own, and the copilot's field comes after them.
      const names = stops.slice(0, out).map((s) => s.name);
      expect(names.some((n) => n.startsWith("Déclencheur"))).toBe(true);
      expect(names.indexOf("Demandez une modification…")).toBeGreaterThan(names.findIndex((n) => n.startsWith("Déclencheur")));
    }
  }
});

import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { followLinksHere, signInHere, skipAvatarStep } from "./helpers";

/**
 * Mission 06: the Content Security Policy without 'unsafe-inline' for scripts (docs/SECURITY.md §1).
 * Every page gets a fresh nonce; Next.js and our theme script carry it; nothing the product needs is
 * refused (no `securitypolicyviolation` and no CSP error in the console) on sign-in, the chat (with an
 * answer), the workflow editor and our console; an injected inline script does not run.
 * Simulated provider (AI_FAKE_PROVIDER=true).
 */
const run = Date.now().toString(36);
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const owner = `csp-owner-${run}@demo.local`;
const APP_FRAME = /\/api\/messages\/[0-9a-f-]{36}\/artifacts\/\d+\/frame$/;

test.describe.configure({ mode: "serial" });
const contexts: BrowserContext[] = [];
let page: Page;
const violations: string[] = [];

/** Every refusal of the policy, from the page (event) and from the console. */
async function watch(p: Page) {
  await p.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      const w = window as unknown as { __csp?: string[] };
      (w.__csp ??= []).push(`${e.violatedDirective} ${e.blockedURI || "inline"} ${e.sourceFile}:${e.lineNumber}`);
    });
  });
  p.on("console", (m) => {
    // Pages of the server under test only (a run on another port passes through the configured address's sign-in links).
    if (!m.location().url.startsWith(BASE)) return;
    // An HTML artifact's frame: its own refusals are expected (they are its policy at work, tested below).
    if (APP_FRAME.test(new URL(m.location().url).pathname)) return;
    if (/Content Security Policy|Refused to (execute|load|apply|connect|frame)/i.test(m.text())) violations.push(m.text());
  });
}
async function refusals(p: Page) {
  return [...violations, ...((await p.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? [])) as string[])];
}

async function openContext(browser: Browser) {
  const context = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 860 } });
  await followLinksHere(context);
  contexts.push(context);
  return context;
}

test.beforeAll(async ({ browser }) => {
  page = await (await openContext(browser)).newPage();
  await watch(page);
});
test.afterAll(async () => Promise.all(contexts.map((c) => c.close())));

test("every response carries its own nonce policy, without 'unsafe-inline' for scripts", async () => {
  const first = await page.goto("/login");
  const policy = first!.headers()["content-security-policy"] ?? "";
  const scripts = policy.split("; ").find((d) => d.startsWith("script-src ")) ?? "";
  expect(scripts).toMatch(/'nonce-[A-Za-z0-9+/=]{16,}' 'strict-dynamic'/);
  expect(scripts).not.toContain("unsafe-inline");
  const second = await page.request.get("/login");
  expect(second.headers()["content-security-policy"]).not.toBe(policy);
  // Every inline script written into the page carries the nonce (the attribute is hidden once read; the
  // property is not). Scripts loaded later by those are trusted through 'strict-dynamic'.
  const nonce = /'nonce-([^']+)'/.exec(scripts)![1];
  const inline = await page.evaluate(() => [...document.querySelectorAll<HTMLScriptElement>("script:not([src])")].filter((s) => s.textContent!.trim()).map((s) => s.nonce));
  expect(inline.length).toBeGreaterThan(0);
  for (const n of inline) expect(n).toBe(nonce);
  expect(await page.evaluate(() => document.querySelectorAll("script[src][nonce]").length)).toBeGreaterThan(0);
  // A script injected without the nonce does not run.
  const ran = await page.evaluate(async () => {
    const s = document.createElement("div");
    s.innerHTML = '<img src="x" onerror="window.__injected = true">';
    document.body.appendChild(s);
    const inline = document.createElement("iframe");
    inline.srcdoc = "<script>parent.__injectedFrame = true<\/script>";
    document.body.appendChild(inline);
    await new Promise((r) => setTimeout(r, 300));
    return { handler: Boolean((window as unknown as { __injected?: boolean }).__injected), frame: Boolean((window as unknown as { __injectedFrame?: boolean }).__injectedFrame) };
  });
  expect(ran).toEqual({ handler: false, frame: false });
  violations.length = 0;
  await page.evaluate(() => ((window as unknown as { __csp?: string[] }).__csp = []));
});

test("sign-in, onboarding and the chat with an answer: nothing refused", async () => {
  await signInHere(page, owner, "/onboarding");
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill(`Atelier CSP ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Passer" }).click();
  await page.goto("/chat");
  // The theme script ran (it sets the scheme before the first paint).
  await expect(page.locator("html")).toHaveAttribute("data-scheme", /light|dark/);
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Bonjour, peux-tu résumer notre offre ?");
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(page.getByRole("main").locator("article").last()).toContainText("[TEST]", { timeout: 30_000 });
  await page.reload();
  await expect(page.getByRole("main").locator("article").last()).toContainText("[TEST]");
  expect(await refusals(page)).toEqual([]);
});

test("an app written by the AI runs in its sandbox: no cookie, storage, request, pop-up or reach into the page; nothing refused in the page", async () => {
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Fais un compteur [[app]]");
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  const app = page.frameLocator('[data-testid="artifact-frame"]');
  await expect(app.getByText("Prêt")).toBeVisible({ timeout: 30_000 });
  await expect(app.getByText("Réseau : bloqué")).toBeVisible();
  const frame = page.frames().find((f) => APP_FRAME.test(new URL(f.url()).pathname))!;
  const frameUrl = frame.url();
  const before = page.url();
  const inside = await frame.evaluate(async () => {
    const attempt = async (act: () => unknown) => {
      try {
        return await act();
      } catch {
        return "refused";
      }
    };
    return {
      origin: window.origin,
      cookie: await attempt(() => document.cookie),
      storage: await attempt(() => {
        localStorage.setItem("probe", "1");
        return "written";
      }),
      ownSite: await attempt(async () => (await fetch("/api/version")).status),
      outside: await attempt(async () => (await fetch("https://example.com/")).status),
      popup: window.open("https://example.com/") === null ? "none" : "opened",
      parent: await attempt(() => window.parent.document.title),
      top: await attempt(() => {
        window.top!.location.href = "https://example.com/";
        return "asked";
      }),
    };
  });
  expect(inside.origin).toBe("null");
  expect(["", "refused"]).toContain(inside.cookie);
  expect(inside).toMatchObject({ storage: "refused", ownSite: "refused", outside: "refused", popup: "none", parent: "refused" });
  // The page stays where it was, whatever the frame asked.
  await expect(app.getByText("Prêt")).toBeVisible();
  expect(page.url()).toBe(before);
  // The frame's response carries its own policy; the page's is unchanged.
  const response = await page.request.get(frameUrl);
  const policy = response.headers()["content-security-policy"] ?? "";
  expect(policy).toContain("sandbox allow-scripts");
  expect(policy).toContain("connect-src 'none'");
  expect(policy).toContain("frame-ancestors 'self'");
  expect(policy).not.toContain("unsafe-eval");
  expect(response.headers()["x-frame-options"]).toBe("SAMEORIGIN");
  const pagePolicy = (await page.request.get(before)).headers()["content-security-policy"] ?? "";
  expect(pagePolicy).toContain("frame-ancestors 'none'");
  expect(pagePolicy).not.toContain("sandbox");
  expect((await page.request.get(before)).headers()["x-frame-options"]).toBe("DENY");
  expect(await refusals(page)).toEqual([]);

  // A frame that tries to leave with what it shows (its own navigation): the page's policy refuses it (the frame then
  // shows the browser's error page), nothing reaches the other site.
  const outside: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith("https://example.com")) outside.push(r.url());
  });
  await frame.evaluate(() => {
    window.location.href = "https://example.com/?shown=secret";
  });
  await expect.poll(async () => (await refusals(page)).some((r) => /frame-src|Refused to frame/.test(r) && r.includes("example.com"))).toBe(true);
  expect(outside).toEqual([]);
  expect(page.url()).toBe(before);
  // Opened as a page of its own (a new tab), where nothing would hold such a navigation: refused.
  const direct = await page.context().newPage();
  expect((await direct.goto(frameUrl))?.status()).toBe(403);
  await direct.close();
  // That refusal was the point: the next tests start clean.
  violations.length = 0;
  await page.evaluate(() => ((window as unknown as { __csp?: string[] }).__csp = []));
});

test("diagrams (Mermaid, strict), formulas (KaTeX) and highlighted code in an answer: drawn, nothing refused", async () => {
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Schémas, formules et code [[diagram]] [[diagrams]] [[math]] [[code]]");
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  const answer = page.getByRole("main").locator("article").last();
  await expect(answer.getByRole("img", { name: /Processus de commande/ })).toBeVisible({ timeout: 30_000 });
  for (const kind of ["Diagramme de séquence", "Carte mentale", "Diagramme de Gantt"]) await expect(answer.getByRole("img", { name: new RegExp(kind) })).toBeVisible();
  await expect(answer.locator(".katex-display").first()).toBeVisible();
  await expect(answer.locator("code.hljs .hljs-keyword").first()).toBeVisible();
  // Drawn without eval and without a script of their own: the page's policy refused nothing.
  expect(await page.evaluate(() => document.querySelectorAll("main svg script, main [onclick], main [onerror]").length)).toBe(0);
  expect(await refusals(page)).toEqual([]);
});

test("a quiz and flashcards in an answer, answered and posted: nothing refused", async () => {
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Un QCM et des cartes [[quiz]] [[flashcards]]");
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  const answer = page.getByRole("main").locator("article").last();
  const quiz = answer.getByTestId("quiz");
  await expect(quiz.getByRole("group").first()).toBeVisible({ timeout: 30_000 });
  for (const group of await quiz.getByRole("group").all()) await group.locator("input").first().check();
  await quiz.getByRole("button", { name: "Valider mes réponses" }).click();
  await expect(quiz.getByText("Réponses enregistrées dans la conversation")).toBeVisible({ timeout: 10_000 });
  await answer.getByTestId("flashcards").getByRole("button", { name: /Recto/ }).click();
  await expect(answer.getByTestId("flashcards").getByRole("button", { name: /Verso/ })).toBeVisible();
  expect(await refusals(page)).toEqual([]);
});

test("a form, a calculator (our own parser, no eval), a timeline and a comparison in an answer: drawn, the form sent, nothing refused", async () => {
  const before = await page.getByRole("main").locator("article").count();
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Les quatre [[form]] [[calculator]] [[timeline]] [[compare]]");
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  // This answer, by its place: the form's own answer comes after it.
  const answer = page.getByRole("main").locator("article").nth(before);
  await expect(answer.getByTestId("calculator-result").nth(1)).toHaveText("447,12", { timeout: 30_000 });
  await expect(answer.getByTestId("timeline").locator("time")).toHaveCount(4);
  // A table, or cards when the workspace beside the chat leaves a narrow column.
  await expect(answer.getByTestId("compare")).toBeVisible();
  const form = answer.getByTestId("answer-form");
  await form.getByLabel("Client *").fill("Atelier CSP");
  await form.getByLabel("Budget (€) *").fill("1200");
  await form.getByRole("button", { name: "Envoyer le brief" }).click();
  await expect(form.getByText("Formulaire envoyé")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  expect(await refusals(page)).toEqual([]);
});

test("a document: a passage changed from the workspace, two versions compared (jsdiff on demand): nothing refused", async () => {
  const before = await page.getByRole("main").locator("article").count();
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Une facture [[invoice]]");
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  const panel = page.getByTestId("artifact-panel");
  await expect(panel.getByTestId("artifact-page")).toContainText("Facture n° 2026-042", { timeout: 30_000 });
  await panel.getByTestId("artifact-page").locator("p", { hasText: "Client :" }).evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
  });
  await panel.getByTestId("edit-passage").click();
  await panel.getByRole("textbox", { name: "Que faut-il changer dans ce passage ?" }).fill("Plus formel");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main").locator("article")).toHaveCount(before + 2, { timeout: 30_000 });
  await expect(panel.getByRole("combobox", { name: "Versions" })).toHaveValue("2", { timeout: 30_000 });
  await panel.getByRole("button", { name: "Comparer" }).click();
  await expect(panel.getByTestId("version-compare").locator("ins").first()).toBeVisible({ timeout: 10_000 });
  expect(await refusals(page)).toEqual([]);
});

test("the workflow editor (canvas, copilot, test run): nothing refused", async () => {
  await page.goto("/workflows");
  await page.getByTestId("template-meeting_minutes").click();
  await page.getByRole("button", { name: "Créer" }).click();
  await expect(page.getByTestId("workflow-editor")).toBeVisible();
  await expect(page.getByTestId("node-ai.summarize")).toBeVisible();
  await page.getByRole("textbox", { name: "Demandez une modification…" }).fill("Explique-moi ce workflow");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("copilot").getByText(/\[TEST\] Ce workflow a/)).toBeVisible({ timeout: 20_000 });
  expect(await refusals(page)).toEqual([]);
});

test("our console (two-step sign-in, Workspace and Studio): nothing refused", async ({ browser }) => {
  const admin = await (await openContext(browser)).newPage();
  await watch(admin);
  await signInHere(admin, "platform@demo.local", "/platform", { twoStep: true });
  await expect(admin.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await admin.goto("/studio");
  await expect(admin.getByRole("heading", { level: 1 }).first()).toBeVisible();
  expect(await refusals(admin)).toEqual([]);
});

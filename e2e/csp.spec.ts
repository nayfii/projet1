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
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(page.getByRole("main").locator("article").last()).toContainText("[TEST]", { timeout: 30_000 });
  await page.reload();
  await expect(page.getByRole("main").locator("article").last()).toContainText("[TEST]");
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

import { readFileSync } from "node:fs";
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { shot, signIn, skipAvatarStep } from "./helpers";

/**
 * Diagrams, formulas and code in answers (docs/CHAT_PARITY.md 15.1: CP-09, CP-07, CP-06). Mermaid, KaTeX and
 * highlight.js are loaded on demand, once the answer is written; a diagram has an accessible name, its code one click
 * away, an SVG download, and follows the theme; formulas carry MathML and a "$" alone stays text; an invalid diagram
 * stays code. Simulated provider (AI_FAKE_PROVIDER=true): "[[diagram]]", "[[diagrams]]", "[[diagram-invalid]]",
 * "[[math]]", "[[code]]".
 */
const run = Date.now().toString(36);
const owner = `blocks-owner-${run}@demo.local`;

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
const answers = () => page.locator("main article");
const composer = () => page.getByRole("textbox", { name: "Écrivez votre message…" });

async function send(text: string) {
  const before = await answers().count();
  await composer().fill(text);
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(answers()).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  return answers().last();
}

/** The JavaScript files the page loaded so far (to prove a library came only when needed). */
const scripts = () => page.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name).filter((n) => n.endsWith(".js")));

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR", colorScheme: "dark", permissions: ["clipboard-read", "clipboard-write"] });
  page = await context.newPage();
});
test.afterAll(async () => context.close());

test("a flowchart is drawn once the answer is written: an SVG with its name, its code one click away, an SVG download", async () => {
  await signIn(page, owner);
  await page.getByLabel("Votre nom").fill("Lina Morel");
  await page.getByLabel("Nom de l'entreprise").fill(`Atelier Schémas ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Continuer" }).click();
  await page.goto("/chat");
  // Nothing of Mermaid in the chat as it opens.
  const opened = await scripts();

  const answer = await send("Fais le schéma du processus de commande [[diagram]]");
  const figure = answer.getByTestId("diagram");
  const svg = figure.getByRole("img", { name: "Diagramme (Logigramme) : Processus de commande" });
  await expect(svg).toBeVisible({ timeout: 20_000 });
  await expect(svg).toContainText("Commande reçue");
  await expect(svg).toContainText("Stock disponible ?");
  const loaded = (await scripts()).filter((s) => !opened.includes(s));
  expect(loaded.length).toBeGreaterThan(0);
  await shot(page, "151-diagram-dark");

  // Its code, the text it was drawn from, then the diagram again (keyboard).
  await figure.getByRole("button", { name: "Voir le code" }).focus();
  await page.keyboard.press("Enter");
  await expect(figure.locator("pre")).toContainText("flowchart LR");
  await expect(figure.getByRole("img")).toHaveCount(0);
  await figure.getByRole("button", { name: "Voir le diagramme" }).click();
  await expect(svg).toBeVisible();

  // Larger, in a dialog.
  await figure.getByRole("button", { name: "Agrandir" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("img", { name: /Processus de commande/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Downloaded as an SVG file, made in the browser.
  const [download] = await Promise.all([page.waitForEvent("download"), figure.getByRole("button", { name: "Télécharger (SVG)" }).click()]);
  expect(download.suggestedFilename()).toBe("processus-de-commande.svg");
  const file = readFileSync((await download.path())!, "utf8");
  expect(file.startsWith("<svg")).toBe(true);
  expect(file).toContain("Commande reçue");
  expect(file).not.toMatch(/<script|onerror=|onclick=/i);
});

test("the diagram follows the theme: drawn again in the light colours, without a placeholder in between", async () => {
  const figure = answers().last().getByTestId("diagram");
  const fill = () => figure.locator("svg .node rect, svg .node polygon").first().evaluate((el) => getComputedStyle(el).fill);
  const dark = await fill();
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "light");
  await expect.poll(fill, { timeout: 10_000 }).not.toBe(dark);
  await shot(page, "151-diagram-light");
  await expect(figure.getByRole("status")).toHaveCount(0);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(fill, { timeout: 10_000 }).toBe(dark);
});

test("a sequence diagram, a mind map, an org chart and a Gantt chart are drawn; an invalid diagram stays code", async () => {
  const answer = await send("Montre les échanges, les idées, l'organigramme et le planning [[diagrams]]");
  for (const name of ["Diagramme (Diagramme de séquence)", "Diagramme (Carte mentale)", "Diagramme (Logigramme) : Organigramme", "Diagramme (Diagramme de Gantt) : Planning du lancement"]) {
    await expect(answer.getByRole("img", { name, exact: true })).toBeVisible({ timeout: 20_000 });
  }
  await expect(answer.getByTestId("diagram")).toHaveCount(4);
  await shot(page, "151-diagrams");

  const invalid = await send("Un schéma cassé [[diagram-invalid]]");
  await expect(invalid.locator("pre")).toContainText("flowchart TD", { timeout: 20_000 });
  await expect(invalid.getByTestId("diagram")).toHaveCount(0);
  await expect(invalid.getByRole("status")).toHaveCount(0);
  // Mermaid left nothing in the page (its error drawing or its measuring element).
  expect(await page.locator("body > [id^='dcendr-diagram'], body > svg[id^='cendr-diagram']").count()).toBe(0);
});

test("formulas are drawn with MathML for screen readers; amounts in dollars stay text; copying keeps the LaTeX", async () => {
  const answer = await send("Donne la formule de la marge [[math]]");
  await expect(answer.locator(".katex").first()).toBeVisible({ timeout: 20_000 });
  await expect(answer.locator(".katex-display")).toHaveCount(2);
  await expect(answer.locator(".katex")).toHaveCount(3);
  await expect(answer.locator("math")).toHaveCount(3);
  await expect(answer.locator('annotation[encoding="application/x-tex"]').first()).toHaveText("m = \\frac{p - c}{p}");
  await expect(answer).toContainText("Le prix passe de 15 $ à 20 $ (et 3 $ de frais).");
  await shot(page, "151-formulas");
  await answer.getByRole("button", { name: "Copier", exact: true }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("\\( m = \\frac{p - c}{p} \\)");
  expect(copied).toContain("$$\n\\text{TTC} = \\text{HT} \\times (1 + t)\n$$");
});

test("code naming its language is highlighted once the answer is written; the copy is the code", async () => {
  const answer = await send("Montre le calcul en TypeScript [[code]]");
  const ts = answer.locator("pre").first();
  await expect(ts.locator("code.hljs .hljs-keyword").first()).toBeVisible({ timeout: 10_000 });
  await expect(answer.locator("pre").nth(1).locator(".hljs-keyword").first()).toHaveText("select");
  await shot(page, "151-code");
  await ts.hover();
  await ts.locator("..").getByRole("button", { name: "Copier le code" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("return lines.reduce((sum, l) => sum + l.qty * l.price, 0);");
});

test("after a reload, at phone width and with reduced motion: everything is there, nothing overflows the page", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  const main = page.getByRole("main");
  await expect(main.getByRole("img", { name: "Diagramme (Logigramme) : Processus de commande" })).toBeVisible({ timeout: 20_000 });
  await expect(main.locator(".katex-display").first()).toBeVisible();
  await expect(main.locator("code.hljs").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, "151-phone");
});

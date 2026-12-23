import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { shot, signIn, skipAvatarStep } from "./helpers";

/**
 * Forms, calculators, timelines and comparisons in answers (docs/CHAT_PARITY.md 15.3: CP-13, CP-14, CP-15). A form
 * filled with the keyboard only — its problems announced, the focus on the first one —, then posted as the person's
 * message (an IBAN masked by Hide for the AI, shown to the person) and the AI continues; after a reload the form says
 * it was sent. A calculator recomputed as one types, within the frame, a division by zero and an input that is not a
 * number shown in their lines. A timeline and a comparison: across and as a table on a wide column, one under the
 * other and as cards at phone width. Malformed blocks stay code. Simulated provider (AI_FAKE_PROVIDER=true):
 * "[[form]]", "[[calculator]]", "[[timeline]]", "[[compare]]", "[[blocks-invalid]]".
 */
const run = Date.now().toString(36);
const owner = `blocks-owner-${run}@demo.local`;
const IBAN = "FR76 3000 6000 0112 3456 7890 189";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
const answers = () => page.locator("main article");
const composer = () => page.getByRole("textbox", { name: "Écrivez votre message…" });

/** Sends a message; the answer it gets, by its place (what is answered later does not move it). */
async function send(text: string) {
  const before = await answers().count();
  await composer().fill(text);
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(answers()).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  return answers().nth(before);
}

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 900 } });
  page = await context.newPage();
});
test.afterAll(async () => context.close());

test("a form filled with the keyboard only: problems announced, posted as the person's message, masked for the AI, the AI continues", async () => {
  await signIn(page, owner);
  await page.getByLabel("Votre nom").fill("Inès Morel");
  await page.getByLabel("Nom de l'entreprise").fill(`Atelier Blocs ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Continuer" }).click();
  await page.goto("/chat");
  await expect(page.getByRole("switch", { name: "Masquage auto" })).toBeChecked();

  const answer = await send("Prépare le brief de la campagne [[form]]");
  const form = answer.getByTestId("answer-form");
  await expect(form.getByRole("heading", { name: "[TEST] Brief de campagne" })).toBeVisible({ timeout: 20_000 });
  const client = form.getByLabel("Client *");
  const budget = form.getByLabel("Budget (€) *");

  // Sent empty: the two required fields are said, and the keyboard goes to the first one.
  await form.getByRole("button", { name: "Envoyer le brief" }).focus();
  await page.keyboard.press("Enter");
  const status = form.getByRole("status");
  await expect(status).toHaveAttribute("aria-live", "polite");
  await expect(status).toHaveText("2 champs à corriger");
  await expect(client).toBeFocused();
  await expect(client).toHaveAttribute("aria-invalid", "true");
  await expect(client).toHaveAccessibleDescription("Ce champ est obligatoire.");
  await shot(page, "153-form-problems");

  // Keyboard only from here: the client, a budget that is not a number, then the choices, a date, an IBAN, notes.
  await page.keyboard.type("Atelier Nord");
  await page.keyboard.press("Tab");
  await expect(budget).toBeFocused();
  await page.keyboard.type("douze cents");
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("Un champ à corriger");
  await expect(budget).toBeFocused();
  await expect(budget).toHaveAccessibleDescription("Saisissez un nombre (par exemple 1 200,50).");
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("1 200,50");
  await page.keyboard.press("Tab");
  await expect(form.getByRole("combobox", { name: "Canal" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option", { name: "LinkedIn" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(form.getByRole("combobox", { name: "Canal" })).toHaveText(/LinkedIn|E-mail|Salon/);
  const channel = (await form.getByRole("combobox", { name: "Canal" }).textContent())!.trim();
  await page.keyboard.press("Tab");
  await expect(form.getByLabel("Lancement")).toBeFocused();
  // Typed day by day as the browser's date field orders them (day/month or month/day: both make a real day here).
  await page.keyboard.type("01032026");
  await expect(form.getByLabel("Lancement")).toHaveValue(/^2026-0[13]-0[13]$/);
  const day = await form.getByLabel("Lancement").inputValue();
  // Tab goes through the date field's parts (day, month, year) before leaving it, as in any browser form.
  for (let i = 0; i < 3 && (await page.evaluate(() => (document.activeElement as HTMLInputElement).type === "date")); i++) await page.keyboard.press("Tab");
  await expect(form.getByLabel("IBAN de facturation")).toBeFocused();
  await page.keyboard.type(IBAN);
  await page.keyboard.press("Tab");
  await expect(form.getByLabel("Notes")).toBeFocused();
  await page.keyboard.type("Lancement au printemps");
  await page.keyboard.press("Tab");
  await expect(form.getByRole("button", { name: "Envoyer le brief" })).toBeFocused();
  const before = await answers().count();
  await page.keyboard.press("Enter");

  // Sent: the form says so (the keyboard on "Remplir à nouveau"); the person's message holds the values as text.
  await expect(form.getByText("Formulaire envoyé : vos réponses sont dans la conversation.")).toBeVisible({ timeout: 10_000 });
  await expect(form.getByRole("button", { name: "Remplir à nouveau" })).toBeFocused();
  const mine = page.getByTestId("my-message").last();
  const card = mine.getByTestId("result-card");
  await expect(card).toContainText("Formulaire · [TEST] Brief de campagne");
  await expect(card).toContainText("6 champs remplis sur 6");
  for (const line of ["Client : Atelier Nord", "Budget (€) : 1 200,50", `Canal : ${channel}`, `Lancement : ${day}`, `IBAN de facturation : ${IBAN}`, "Notes : Lancement au printemps"]) {
    await expect(card).toContainText(line);
  }
  // Hide masked the IBAN before any model: the AI received a placeholder.
  await expect(mine).toContainText(/protégés?/);
  await mine.getByRole("button", { name: "Voir ce que l'IA a reçu" }).click();
  await expect(mine).toContainText("IBAN de facturation : [IBAN_1]");

  // The AI continued from the form (alone with it: no mention needed).
  await expect(answers()).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  await expect(answers().nth(before)).toContainText('Results received: form "[TEST] Brief de campagne" (id brief-test): 6 champs remplis sur 6');
  await shot(page, "153-form-sent");

  // After a reload the form says it was sent, and can be filled in again.
  await page.reload();
  const again = page.getByRole("main").getByTestId("answer-form");
  await expect(again.getByText("Formulaire envoyé")).toBeVisible({ timeout: 20_000 });
  // The server draws the form: on a busy machine the button is there before the page answers to clicks.
  await expect(async () => {
    const button = again.getByRole("button", { name: "Remplir à nouveau" });
    if (await button.isVisible()) await button.click();
    await expect(again.getByLabel("Client *")).toBeFocused({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
});

test("a form drawn by the server's page keeps what is typed right after the conversation opens: it is not mounted again", async () => {
  await page.goto("/chat");
  await send("Un autre brief [[form]]");
  await page.waitForURL(/\/chat\/[0-9a-f-]{36}$/);
  const url = page.url();
  // Opened again in another tab, typed into the moment the server's page shows the form, before its code runs (the
  // browser's own typing, as a key would: in this page, while it opens). Fields that came in the server's HTML (seen
  // while the document is still read) are marked: a second mount would replace them (the server's elements removed,
  // a placeholder, then a new form without the marks).
  const early = await context.newPage();
  await early.addInitScript(() => {
    let typed = false;
    const watch = new MutationObserver(() => {
      const fields = document.querySelectorAll<HTMLInputElement>('[data-testid="answer-form"] input[aria-required="true"]');
      if (document.readyState === "loading") fields.forEach((field) => (field.dataset.e2eServer = "1"));
      const shown = document.querySelector<HTMLInputElement>('main [data-testid="answer-form"] input[aria-required="true"]');
      if (typed || !shown) return;
      typed = true;
      watch.disconnect();
      shown.focus();
      document.execCommand("insertText", false, "Atelier Sud");
      shown.dataset.e2eTyped = String(Math.round(performance.now()));
    });
    watch.observe(document, { childList: true, subtree: true });
  });
  await early.goto(url);
  const form = early.getByRole("main").getByTestId("answer-form");
  const client = form.getByLabel("Client *");
  await early.waitForLoadState("networkidle");
  await early.waitForTimeout(1500);
  await expect(client).toHaveAttribute("data-e2e-server", "1");
  await expect(client).toHaveAttribute("data-e2e-typed", /\d+/);
  await expect(client).toHaveValue("Atelier Sud");
  // And the text is the form's own value: sending finds only the budget missing.
  await form.getByRole("button", { name: "Envoyer le brief" }).click();
  await expect(form.getByRole("status")).toHaveText("Un champ à corriger");
  await expect(form.getByLabel("Budget (€) *")).toBeFocused();
  await expect(client).toHaveValue("Atelier Sud");
  console.log(`form typed into ${await client.getAttribute("data-e2e-typed")} ms after the page opened; kept after it was ready`);
  await early.close();
});

test("a calculator recomputes as one types, within the frame; division by zero and an input that is not a number are shown", async () => {
  const answer = await send("Calcule ma mensualité [[calculator]]");
  const calc = answer.getByTestId("calculator");
  const results = calc.getByTestId("calculator-result");
  await expect(results).toHaveCount(5, { timeout: 20_000 });
  await expect(results.nth(0)).toHaveText("0,002917");
  await expect(results.nth(1)).toHaveText("447,12");
  await expect(results.nth(2)).toHaveText("1 461,76");
  await expect(results.nth(3)).toHaveText("416,67");
  await expect(results.nth(4)).toHaveText("Formule invalide : « frais » n'est ni une entrée ni un résultat précédent");

  // One key typed: the results are new before the next frame is drawn.
  const capital = calc.getByLabel("Capital (€)");
  await capital.focus();
  await page.keyboard.press("End");
  const sameFrame = await page.evaluate(
    () =>
      new Promise<{ updated: boolean; ms: number }>((resolve) => {
        const output = document.querySelectorAll('[data-testid="calculator"] [data-testid="calculator-result"]')[1];
        const before = output.textContent;
        const started = performance.now();
        // The browser's own typing: "0" inserted at the caret, as a key would.
        document.execCommand("insertText", false, "0");
        requestAnimationFrame(() => resolve({ updated: output.textContent !== before, ms: performance.now() - started }));
      }),
  );
  expect(sameFrame.updated).toBe(true);
  await expect(results.nth(1)).toHaveText("4 471,2");
  console.log(`calculator: one key typed → results updated before the next frame (${sameFrame.ms.toFixed(1)} ms to that frame)`);

  // "Valeurs de départ" brings the starting values back.
  await calc.getByRole("button", { name: "Valeurs de départ" }).click();
  await expect(results.nth(1)).toHaveText("447,12");

  // A duration of 0: every division by it says so; what depends on it too.
  const months = calc.getByLabel("Durée (mois)");
  await months.fill("0");
  await expect(results.nth(1)).toHaveText("Division par zéro");
  await expect(results.nth(2)).toHaveText("Dépend d'un résultat en erreur");
  await expect(results.nth(3)).toHaveText("Division par zéro");
  // Not a number: said under the input, and in the results that use it.
  await capital.fill("vingt mille");
  await expect(capital).toHaveAttribute("aria-invalid", "true");
  await expect(capital).toHaveAccessibleDescription("Saisissez un nombre.");
  await expect(results.nth(3)).toHaveText("Une entrée n'est pas un nombre");
  await expect(results.nth(0)).toHaveText("0,002917");
  await capital.fill("20 000");
  await months.fill("48");
  await expect(results.nth(1)).toHaveText("447,12");
  await shot(page, "153-calculator");
});

test("a timeline and a comparison: across and as a table on a wide column; malformed blocks stay code", async () => {
  const answer = await send("Le planning et la comparaison [[timeline]] [[compare]]");
  const timeline = answer.getByTestId("timeline");
  await expect(timeline.locator("time")).toHaveCount(4, { timeout: 20_000 });
  await expect(timeline.locator('time[datetime="2026-01-15"]')).toHaveText("15 janv. 2026");
  await expect(timeline.locator('time[datetime="2026-02"]')).toHaveText("février 2026");
  await expect(timeline.locator("time").nth(2)).toHaveText("Mars 2026");
  await expect(timeline.locator("ol")).toHaveCSS("grid-auto-flow", "column");

  const compare = answer.getByTestId("compare");
  const table = compare.getByTestId("compare-table");
  await expect(table).toBeVisible();
  await expect(compare.getByTestId("compare-cards")).toBeHidden();
  await expect(table.getByRole("columnheader", { name: /Pipedrive/ })).toContainText("Recommandé");
  await expect(table.getByRole("cell", { name: "14 € (meilleur)" })).toBeVisible();
  await expect(table.getByRole("rowheader", { name: "Prix par mois" })).toBeVisible();
  await expect(compare).toContainText("[TEST] Pipedrive : le meilleur rapport qualité-prix pour une équipe de 8.");
  await shot(page, "153-timeline-compare");

  const broken = await send("Des blocs cassés [[blocks-invalid]]");
  await expect(broken.locator("pre")).toHaveCount(4, { timeout: 20_000 });
  for (const id of ["answer-form", "calculator", "timeline", "compare"]) await expect(broken.getByTestId(id)).toHaveCount(0);
});

test("dark, and at phone width with reduced motion: one under the other, cards, nothing overflows", async ({ browser }) => {
  // Dark on a wide screen first (captures), then the phone.
  const dark = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 900 }, colorScheme: "dark", storageState: await context.storageState() });
  const d = await dark.newPage();
  await d.goto(page.url());
  for (const id of ["answer-form", "calculator", "timeline", "compare"]) {
    const block = d.getByRole("main").getByTestId(id).last();
    await expect(block).toBeVisible({ timeout: 20_000 });
    // The page's first HTML is drawn again once the conversation's client code runs (every block, as before this
    // step): the capture is retried until it holds.
    if (process.env.E2E_SCREENSHOTS) await expect(async () => void (await block.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/153-dark-${id}.png`, timeout: 2_000 }))).toPass({ timeout: 15_000 });
  }
  await dark.close();

  const phone = await browser.newContext({ locale: "fr-FR", viewport: { width: 390, height: 844 }, colorScheme: "dark", reducedMotion: "reduce", storageState: await context.storageState() });
  const p = await phone.newPage();
  await p.goto(page.url());
  await p.waitForLoadState("networkidle");
  const main = p.getByRole("main");
  const timeline = main.getByTestId("timeline").last();
  await expect(timeline.locator("time")).toHaveCount(4, { timeout: 20_000 });
  await expect(timeline.locator("ol")).toHaveCSS("grid-auto-flow", "row");
  const compare = main.getByTestId("compare").last();
  await expect(compare.getByTestId("compare-cards")).toBeVisible();
  await expect(compare.getByTestId("compare-table")).toBeHidden();
  await expect(compare.getByTestId("compare-cards").locator("li")).toHaveCount(3);
  // Still with reduced motion: the views are there at once, at their place.
  await expect(compare).toHaveCSS("opacity", "1");
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await compare.scrollIntoViewIfNeeded();
  if (process.env.E2E_SCREENSHOTS) await p.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/153-phone-dark.png` });
  const calc = main.getByTestId("calculator").last();
  await calc.scrollIntoViewIfNeeded();
  await expect(calc.getByTestId("calculator-result").nth(1)).toHaveText("447,12");
  if (process.env.E2E_SCREENSHOTS) await p.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/153-phone-dark-calculator.png` });
  await phone.close();
});

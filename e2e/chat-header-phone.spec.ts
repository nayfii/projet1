import { expect, test, type Page } from "@playwright/test";
import { localQuery, sendMessage, shot, startCompany } from "./helpers";

/**
 * The chat's header on a phone (CLAUDE.md §13: the model picker at the top), with what makes it longest: a model whose
 * name is long (our console lets the team name a model with up to 80 characters), a conversation linked to a client
 * with a long name, Cendr learning from it, and the "⋯" menu. Nothing may run off the screen at 320, 360 and 390 px,
 * and every control stays reachable.
 */

test.describe.configure({ mode: "serial" });

const run = Date.now().toString(36);
const owner = `header-${run}@demo.local`;
const modelId = `e2e-long-${run}`;
// The longest kind of name a model gets: a brand, a family, a variant and a note (60 characters).
const longModel = "ChatGPT GPT-5.2 Thinking Pro raisonnement étendu (aperçu)";
const longClient = `Cabinet d'expertise comptable Martin-Lefèvre et associés ${run}`;

let page: Page;

test.beforeAll(async ({ browser }) => {
  await localQuery(
    `insert into public.ai_models (id, provider, api_model_id, label, tier, context_window, max_output_tokens, kind, sort_order)
     values ($1, 'openai', $1, $2, 'advanced', 128000, 4096, 'chat', 999)`,
    [modelId, longModel],
  );
  page = await (await browser.newContext({ locale: "fr-FR" })).newPage();
});

test.afterAll(async () => {
  await page?.context().close();
  // Kept for the conversation's history (its answers name it), but out of every new company's choice.
  await localQuery("update public.ai_models set is_enabled = false, default_allowed = false where id = $1", [modelId]);
});

test("setup: a conversation with the long-named model, linked to a client with a long name", async () => {
  await startCompany(page, owner, "Claire Martin", `Header ${run}`);
  await page.goto("/chat");
  await page.getByRole("button", { name: /choisir le modèle/i }).click();
  await page.getByRole("menuitem", { name: /Thinking Pro raisonnement étendu/ }).click();
  await sendMessage(page, "Prépare une note pour le client.");
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
  await page.getByRole("button", { name: "Rattacher à un client" }).click();
  await page.getByRole("menuitem", { name: "Nouveau client" }).click();
  const dialog = page.getByRole("dialog", { name: "Nouveau client" });
  await dialog.getByLabel("Nom du client").fill(longClient);
  await dialog.getByRole("button", { name: "Créer le client" }).click();
  await expect(page.getByRole("button", { name: longClient })).toBeVisible();
});

for (const width of [320, 360, 390]) {
  test(`on a ${width} px phone the header fits the screen, every control reachable`, async () => {
    await page.setViewportSize({ width, height: 760 });
    await page.reload();
    const picker = page.getByRole("button", { name: /choisir le modèle/i }).first();
    await expect(picker).toBeVisible();
    const header = page.locator("header").filter({ has: picker }).first();
    // Nothing wider than the screen: the page, and the header itself.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    expect(await header.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    // Every control of the header is inside the screen and big enough to touch (WCAG 2.5.8: 24 px).
    const controls = header.locator("button, a").filter({ visible: true });
    const boxes = await controls.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { name: el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "", left: r.left, right: r.right, width: r.width, height: r.height };
      }),
    );
    expect(boxes.length).toBeGreaterThanOrEqual(3);
    for (const b of boxes) {
      expect(b.left, b.name).toBeGreaterThanOrEqual(0);
      expect(b.right, b.name).toBeLessThanOrEqual(width);
      expect(Math.min(b.width, b.height), b.name).toBeGreaterThanOrEqual(24);
    }
    // However long the model's name, the picker keeps its logo, the start of the model's own name and its arrow: the
    // other controls give way first (the client's name, then the client's icon alone below 360 px).
    expect(await picker.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(112);
    await expect(picker.getByText(/GPT-5\.2/)).toBeVisible();
    // The client and the "⋯" menu stay usable.
    await expect(page.getByRole("button", { name: longClient })).toBeVisible();
    await expect(page.getByRole("button", { name: "Actions sur la conversation" })).toBeVisible();
    await shot(page, `header-phone-${width}`);
  });
}

test("with a short model name, the client's name keeps its room on a phone", async () => {
  await page.setViewportSize({ width: 390, height: 760 });
  await page.getByRole("button", { name: /choisir le modèle/i }).first().click();
  await page.getByRole("menuitem", { name: /^Auto/ }).click();
  await expect(page.getByRole("button", { name: /^Auto, choisir le modèle/ })).toBeVisible();
  const clientName = page.getByRole("button", { name: longClient }).locator("span").last();
  // "Auto" is short: the client's name shows a readable start ("Cabinet d'…"), not the icon alone.
  expect(await clientName.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(64);
});

import { execSync } from "node:child_process";
import pg from "pg";
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { followLinksHere, signInHere, skipAvatarStep, TEAM } from "./helpers";

/**
 * Heavy pages stay light (V1.1 phase 9): a long conversation opens on its latest messages and shows the
 * earlier ones on request (the page sends the newest 100, the rest is loaded on request: Mission 28 pass 2); our console's companies list draws 50 rows at a time while its search looks
 * through all; the main pages fit a phone's width (no sideways scrolling), our console's included.
 */
test.describe.configure({ mode: "serial" });
const run = Date.now().toString(36);
const email = `long-${run}@demo.local`;
let context: BrowserContext;
let page: Page;
let conversationId = "";

const db = async <T,>(sql: string, params: unknown[] = []) => {
  const status = JSON.parse(execSync("supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString()) as { DB_URL: string };
  const client = new pg.Client({ connectionString: status.DB_URL });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
};

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 860 } });
  await followLinksHere(context);
  page = await context.newPage();
});
test.afterAll(async () => context.close());

test("a long conversation opens on its latest messages; earlier ones come on request", async () => {
  await signInHere(page, email, "/onboarding");
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill(`Longue ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Passer" }).click();
  await page.goto("/chat");
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Premier message");
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}/, { timeout: 20_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  conversationId = page.url().split("/chat/")[1].split(/[?#]/)[0];
  const [conv] = await db<{ company_id: string; owner_id: string }>("select company_id, owner_id from public.conversations where id = $1", [conversationId]);
  // 118 more messages, numbered: 120 in all with the first question and its answer.
  await db(
    `insert into public.messages (conversation_id, company_id, seq, author_type, author_id, content, status, provider, model_id, model_label)
     select $1, $2, 10 + g, case when g % 2 = 0 then 'user' else 'assistant' end, case when g % 2 = 0 then $3::uuid else null end,
       'Message numéro ' || g, 'complete', case when g % 2 = 0 then null else 'openai'::public.ai_provider end,
       case when g % 2 = 0 then null else 'gpt-test' end, case when g % 2 = 0 then null else 'ChatGPT' end
     from generate_series(1, 118) g`,
    [conversationId, conv.company_id, conv.owner_id],
  );
  await page.reload();
  // Scoped to the page shown (the router may keep the previous page's copy hidden).
  const main = page.getByRole("main");
  // Answers are articles: half of the messages shown.
  const answers = main.locator("article");
  await expect(main.getByText("Message numéro 118", { exact: true })).toBeVisible();
  // The latest 20 messages: 10 answers (PERFORMANCE_BASELINE §4 item 5).
  await expect(answers).toHaveCount(10);
  // The person's messages (the title in the header may still read "Premier message").
  const firstQuestion = main.locator(".group\\/user").getByText("Premier message", { exact: true });
  await expect(firstQuestion).toHaveCount(0);
  // Clicked again if the first click came before the page was ready (a development server is slower).
  const showEarlier = async (label: string, count: number) =>
    expect(async () => {
      await main.getByRole("button", { name: label }).click({ timeout: 2_000 });
      await expect(answers).toHaveCount(count, { timeout: 1_000 });
    }).toPass();
  // The page sent the newest 100 messages: the earlier ones already there come first, 60 at a time.
  await showEarlier("Afficher les messages précédents (80)", 40);
  await showEarlier("Afficher les messages précédents (20)", 50);
  // Then the same button loads the 20 the page did not send; what the person reads does not move.
  const oldestShown = main.getByText("Message numéro 19", { exact: true });
  await oldestShown.scrollIntoViewIfNeeded();
  const before = (await oldestShown.boundingBox())!.y;
  await main.getByRole("button", { name: "Charger les messages précédents" }).click();
  await expect(answers).toHaveCount(60);
  expect(Math.abs((await oldestShown.boundingBox())!.y - before)).toBeLessThanOrEqual(1);
  await firstQuestion.scrollIntoViewIfNeeded();
  await expect(firstQuestion).toBeVisible();
  await expect(main.getByRole("button", { name: /Afficher les messages précédents|Charger les messages précédents/ })).toHaveCount(0);
  // A new message still shows at the bottom.
  await page.reload();
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Et maintenant ?");
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(main.getByText("Et maintenant ?", { exact: true })).toBeVisible();
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  await expect(answers).toHaveCount(11);
});

test("our console's companies list draws 50 rows at a time; the search looks through all", async ({ browser }) => {
  const [{ n }] = await db<{ n: string }>("select count(*)::text as n from public.companies");
  test.skip(Number(n) <= 50, "needs more than 50 companies in the local database");
  const adminContext = await browser.newContext({ locale: "fr-FR" });
  await followLinksHere(adminContext);
  const admin = await adminContext.newPage();
  await signInHere(admin, TEAM, "/platform/companies", { twoStep: true });
  await admin.goto("/platform/companies");
  const rows = admin.getByRole("row");
  await expect(rows).toHaveCount(51);
  // Other stories create companies at the same time: at least the ones counted before the page was opened.
  const shown = await admin.getByText(/^50 sur [\d\s]+ entreprises$/).innerText();
  expect(Number(shown.replace(/^50 sur|\D/g, ""))).toBeGreaterThanOrEqual(Number(n));
  await admin.getByRole("button", { name: "Afficher plus" }).click();
  await expect(rows).toHaveCount(101);
  // The oldest company is far down the list, but the search finds it.
  const [oldest] = await db<{ name: string }>("select name from public.companies order by created_at asc limit 1");
  await admin.getByPlaceholder("Rechercher une entreprise ou une adresse").fill(oldest.name);
  await expect(admin.getByRole("row", { name: new RegExp(oldest.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first()).toBeVisible();
  await admin.context().close();
});

test("on a phone, the main pages fit the screen's width (company administration and our console included)", async ({ browser }) => {
  const fits = async (mobile: Page, paths: string[]) => {
    for (const path of paths) {
      await mobile.goto(path);
      await expect(mobile.getByRole("main")).toBeVisible();
      // Against the layout width (a phone browser may zoom out to fit wider content, widening innerWidth).
      const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - Math.min(window.innerWidth, document.documentElement.clientWidth));
      expect(overflow, path).toBeLessThanOrEqual(1);
    }
  };
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "fr-FR" });
  await followLinksHere(phone);
  const mobile = await phone.newPage();
  await signInHere(mobile, email, "/");
  // The usage page has figures (the first test's answers): its tables scroll inside their cards.
  await fits(mobile, ["/", "/chat", `/chat/${conversationId}`, "/memory", "/memory/import", "/apps", "/workflows", "/integrations", "/clients", "/profile", "/admin", "/admin/usage", "/admin/agents"]);
  await phone.close();

  // Our console at 390 px (FUNCTIONAL_AUDIT problem 6: these two scrolled sideways).
  const ours = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "fr-FR" });
  await followLinksHere(ours);
  const admin = await ours.newPage();
  await signInHere(admin, TEAM, "/platform", { twoStep: true });
  await fits(admin, ["/platform/health", "/platform/plugins"]);
  await ours.close();
});

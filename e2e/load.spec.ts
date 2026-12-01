import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { latestLinkFor } from "./mail";
import { localQuery, openEmailLink, openSetup, startCompany } from "./helpers";

/**
 * Scenario M (Mission 29, FEATURE_MATRIX SCN-M): fluidity under load. Several signed-in members of ONE company open
 * the chat, start a conversation, send a second message and open their conversation again — all at the same time —
 * against the local production build. Measured in each browser (navigation timing, first word and complete answer
 * seen on screen) and on our server (`usage_events.first_token_ms`, `latency_ms`), alone first, then together.
 * p50/p95 go to docs/PERFORMANCE_BASELINE.md §7.23; the raw numbers to $LOAD_OUT/load-<run>.json (default: the system's
 * temporary folder, cendr-e2e/; not test-results/, which Playwright empties at the start of each run).
 *
 * On demand only (LOAD_TEST=1): it adds a company and LOAD_USERS members (default 8) and takes about a minute.
 * LOAD_ROUNDS (default 3) rounds at full concurrency. Simulated provider (AI_FAKE_PROVIDER=true: one word every 8 ms),
 * so this measures our platform under concurrent use, not a provider's speed. Everything runs on one machine (the
 * browsers, the server and the database share its CPUs): numbers are for comparing runs on the same machine class.
 */
test.skip(!process.env.LOAD_TEST, "load measure, run on demand (LOAD_TEST=1)");

const USERS = Math.max(2, Number(process.env.LOAD_USERS ?? 8));
const ROUNDS = Math.max(1, Number(process.env.LOAD_ROUNDS ?? 3));
const run = Date.now().toString(36);
const owner = `load-owner-${run}@demo.local`;
const members = Array.from({ length: USERS }, (_, i) => `load-${i + 1}-${run}@demo.local`);

test.describe.configure({ mode: "serial" });

const contexts: BrowserContext[] = [];
const pages: Page[] = [];
let companyId = "";
const startedAt = new Date();

type Sample = Record<string, number>;
const samples: Record<string, Sample[]> = { alone: [], together: [] };

test.afterAll(async () => {
  await Promise.all(contexts.map((c) => c.close()));
});

async function newPage(browser: Browser) {
  const context = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 860 } });
  contexts.push(context);
  return context.newPage();
}

/** Times a page load in the browser itself: first byte and first paint after navigation start, then the box is there. */
async function timedOpen(page: Page, url: string, ready: () => Promise<void>) {
  await page.goto(url);
  await ready();
  return page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0;
    return { ttfb: nav.responseStart, fcp, ready: performance.now() };
  });
}

/** Sends a message; returns when its first word and its end were drawn, measured in the page from the click. */
async function timedSend(page: Page, text: string) {
  await page.evaluate(() => {
    type Load = { start: number; first: number; done: number };
    const w = window as unknown as { __load: Load };
    w.__load = { start: 0, first: 0, done: 0 };
    const before = document.querySelectorAll("main article").length;
    document.addEventListener(
      "click",
      (e) => {
        const button = (e.target as HTMLElement).closest("button");
        if (button && (button.getAttribute("aria-label") === "Envoyer" || button.textContent?.trim() === "Envoyer") && !w.__load.start) w.__load.start = performance.now();
      },
      { capture: true },
    );
    const observer = new MutationObserver(() => {
      const list = document.querySelectorAll("main article");
      if (list.length <= before) return;
      const last = list[list.length - 1];
      const content = last.textContent ?? "";
      if (!w.__load.first && content.includes("[TEST]")) w.__load.first = performance.now();
      if (w.__load.first && last.getAttribute("aria-busy") !== "true" && content.includes("Your last message had")) {
        w.__load.done = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(document.querySelector("main")!, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill(text);
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __load: { done: number } }).__load.done), { timeout: 60_000, intervals: [100] }).toBeGreaterThan(0);
  const t = await page.evaluate(() => (window as unknown as { __load: { start: number; first: number; done: number } }).__load);
  return { firstWord: t.first - t.start, complete: t.done - t.start };
}

/** One person's journey: open the chat, start a conversation, a second message, open the conversation again. */
async function journey(page: Page, label: string): Promise<Sample> {
  const chat = await timedOpen(page, "/chat", () => expect(page.getByRole("textbox", { name: "Écrivez votre message…" })).toBeVisible());
  const first = await timedSend(page, `Bonjour, prépare le point de la semaine (${label}).`);
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
  const url = page.url();
  const second = await timedSend(page, "Ajoute trois priorités pour l'équipe.");
  const reopen = await timedOpen(page, url, () => expect(page.getByRole("main").locator("article")).toHaveCount(2));
  return {
    chatTtfb: chat.ttfb,
    chatFcp: chat.fcp,
    chatReady: chat.ready,
    newConversationFirstWord: first.firstWord,
    newConversationComplete: first.complete,
    nextMessageFirstWord: second.firstWord,
    nextMessageComplete: second.complete,
    conversationTtfb: reopen.ttfb,
    conversationFcp: reopen.fcp,
    conversationReady: reopen.ready,
  };
}

function percentile(values: number[], p: number) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

function summary(list: Sample[]) {
  const keys = Object.keys(list[0] ?? {});
  return Object.fromEntries(keys.map((k) => [k, { n: list.length, p50: Math.round(percentile(list.map((s) => s[k]), 50)), p95: Math.round(percentile(list.map((s) => s[k]), 95)) }]));
}

test("setup: one company, its Owner and the members, each signed in in their own browser", async ({ browser }) => {
  test.setTimeout(USERS * 20_000 + 60_000);
  const ownerPage = await newPage(browser);
  await startCompany(ownerPage, owner, "Claire Martin", `Charge ${run}`);
  await ownerPage.getByRole("button", { name: "Continuer" }).click();
  await openSetup(ownerPage, "invite");
  await ownerPage.getByLabel("Adresses e-mail").fill(members.join(", "));
  await ownerPage.getByRole("button", { name: "Envoyer les invitations" }).click();
  await expect(ownerPage.getByText("E-mail envoyé")).toHaveCount(USERS, { timeout: 30_000 });
  [{ company_id: companyId }] = await localQuery<{ company_id: string }>(
    "select m.company_id from public.company_members m join auth.users u on u.id = m.user_id where u.email = $1",
    [owner],
  );
  for (const [i, email] of members.entries()) {
    const page = await newPage(browser);
    await openEmailLink(page, await latestLinkFor(email, new Date(0)));
    await page.getByRole("button", { name: "Accepter l'invitation" }).click();
    await page.getByLabel("Votre nom").fill(`Membre ${i + 1}`);
    await page.getByRole("button", { name: "Continuer" }).click();
    await expect(page.getByRole("heading", { name: "Que puis-je faire pour vous ?" })).toBeVisible();
    pages.push(page);
  }
});

test("alone: one member's journey, as the reference", async () => {
  for (let round = 0; round < ROUNDS; round++) samples.alone.push(await journey(pages[0], `seul ${round + 1}`));
});

test(`together: ${USERS} members at the same time, ${ROUNDS} rounds`, async () => {
  test.setTimeout(ROUNDS * 120_000);
  for (let round = 0; round < ROUNDS; round++) {
    const results = await Promise.all(pages.map((p, i) => journey(p, `membre ${i + 1}, tour ${round + 1}`)));
    samples.together.push(...results);
  }
});

test("server side and summary: first token and whole answer per request, alone and together", async () => {
  // Our server's own timings for every answer of this run (the engine's usage rows).
  // `request_to_first_word`: from the request's arrival to the first word sent back (the engine's stage clock);
  // `request_total`: to the end of the turn; `model_first_token`: from the model call to its first word.
  const rows = await localQuery<{ request_to_first_word: number | null; request_total: number | null; model_first_token: number | null; status: string }>(
    `select (stages->>'first_token')::int as request_to_first_word, (stages->>'total')::int as request_total, first_token_ms as model_first_token, status
       from public.usage_events where company_id = $1 and feature = 'chat' and created_at >= $2 order by created_at`,
    [companyId, startedAt.toISOString()],
  );
  expect(rows.every((r) => r.status === "ok")).toBe(true);
  const aloneCount = ROUNDS * 2;
  const stat = (list: (number | null)[]) => {
    const values = list.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    return { n: values.length, p50: percentile(values, 50), p95: percentile(values, 95) };
  };
  const server = (list: typeof rows) => ({
    requestToFirstWord: stat(list.map((r) => r.request_to_first_word)),
    requestTotal: stat(list.map((r) => r.request_total)),
    modelFirstToken: stat(list.map((r) => r.model_first_token)),
  });
  const result = {
    run,
    at: new Date().toISOString(),
    base: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    users: USERS,
    rounds: ROUNDS,
    browser: { alone: summary(samples.alone), together: summary(samples.together) },
    server: { alone: server(rows.slice(0, aloneCount)), together: server(rows.slice(aloneCount)) },
    raw: samples,
  };
  const out = path.join(process.env.LOAD_OUT ?? path.join(tmpdir(), "cendr-e2e"), `load-${run}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ browser: result.browser, server: result.server }, null, 2));
  expect(samples.together).toHaveLength(USERS * ROUNDS);
});

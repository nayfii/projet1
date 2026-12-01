import { execSync } from "node:child_process";
import { readlinkSync } from "node:fs";
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { answersIn, chooseModel, localQuery, sendMessage, shot, startCompany } from "./helpers";

/**
 * Scenario I (Mission 29, FEATURE_MATRIX SCN-I): failure recovery, chaos-style, in a real browser. Each failure ends in
 * a clear, honest state for the person, and nothing is written twice:
 * - the provider cut off mid-answer (simulated provider: "[[fail-mid:<code>@<provider>]]" writes the first words, then
 *   fails): the words written stay, the error says which model stopped and offers another; the retry replaces it;
 * - the network cut while an answer is written (Playwright's offline mode): the person is told, the answer goes on on
 *   our server, and once back it is there in full, once;
 * - the page reloaded while an answer is written: the page picks the answer up and shows it complete, once;
 * - the render worker missing: a video job waits « En attente… » (after a reload too) and can be cancelled, its
 *   credits given back. Skipped when a render worker is polling this machine's queue (it would take the job).
 * Simulated provider (AI_FAKE_PROVIDER=true).
 */
const run = Date.now().toString(36);
const owner = `scn-i-${run}@demo.local`;

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let conversationUrl = "";

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 860 } });
  page = await context.newPage();
});
test.afterAll(async () => context.close());

const composer = () => page.getByRole("textbox", { name: "Écrivez votre message…" });
const conversationId = () => conversationUrl.split("/chat/")[1];

/** How many times the person's message and an answer to it are stored (what "nothing duplicated" means here). */
async function stored(marker: string) {
  const [row] = await localQuery<{ questions: string; answers: string }>(
    `select (select count(*) from public.messages where conversation_id = $1 and author_type = 'user' and content like $2)::text as questions,
            (select count(*) from public.messages a where a.conversation_id = $1 and a.author_type = 'assistant' and a.superseded_at is null
               and a.seq > (select min(seq) from public.messages q where q.conversation_id = $1 and q.author_type = 'user' and q.content like $2))::text as answers`,
    [conversationId(), `%${marker}%`],
  );
  return { questions: Number(row.questions), answers: Number(row.answers) };
}

/** A render worker serving this machine's queue (`node dist/index.js` started in a `worker` folder). */
function renderWorkerRunning(): boolean {
  try {
    const pids = execSync("pgrep -f 'node dist/index.js'", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim().split("\n").filter(Boolean);
    return pids.some((pid) => {
      try {
        return readlinkSync(`/proc/${pid}/cwd`).endsWith("/worker");
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

test("setup: an Owner with a fresh company and a first conversation", async () => {
  await startCompany(page, owner, "Claire Martin", `Atelier Pannes ${run}`);
  await page.goto("/chat");
  await sendMessage(page, "Bonjour, préparons la semaine.");
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
  conversationUrl = page.url();
});

test("the provider stops mid-answer: what was written stays, the error names the model, another one replaces it", async () => {
  await chooseModel(page, /^Sonnet 5\.5/);
  const marker = "panne-en-cours-de-reponse";
  await composer().fill(`Résume nos priorités ${marker} [[fail-mid:unavailable@anthropic]]`);
  await page.getByRole("button", { name: "Envoyer" }).click();
  const answer = answersIn(page).last();
  await expect(answer.getByRole("alert")).toContainText("Claude ne répond pas pour le moment", { timeout: 20_000 });
  // The first words, as the model wrote them before it stopped; not the rest.
  await expect(answer).toContainText("[TEST] Simulated answer from");
  await expect(answer).not.toContainText("Your last message had");
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0);
  await shot(page, "scn-i-provider-mid-answer");

  // The same after a reload: stored as it ended, not as "still writing".
  await page.reload();
  await expect(answersIn(page).last().getByRole("alert")).toContainText("Claude ne répond pas pour le moment");
  await expect(answersIn(page).last()).toContainText("[TEST] Simulated answer from");
  expect(await stored(marker)).toEqual({ questions: 1, answers: 1 });

  // The way out: another model answers the same question, in place of the failed answer.
  const count = await answersIn(page).count();
  await page.getByRole("button", { name: "Essayer avec…" }).click();
  await page.getByRole("menuitem", { name: /Gemini\s+Flash$/ }).click();
  await expect(answersIn(page).last()).toContainText("Your last message had", { timeout: 20_000 });
  await expect(answersIn(page).last()).toContainText("Simulated answer from gemini-flash-latest");
  await expect(answersIn(page)).toHaveCount(count);
  await expect(answersIn(page).last().getByRole("alert")).toHaveCount(0);
  expect(await stored(marker)).toEqual({ questions: 1, answers: 1 });
});

/**
 * Lets a test drop the connection under an answer being written: the chat's response then fails the way Chromium
 * fails a reset connection ("Failed to fetch" while reading). Playwright's offline mode alone never cuts a response
 * already flowing (only the requests after it), so both are used: the cut, then offline.
 */
async function allowStreamCut(p: Page) {
  await p.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await original(input, init);
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url, location.href).pathname !== "/api/chat" || !response.body) return response;
      const reader = response.body.getReader();
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          if ((window as unknown as { __cutChat?: boolean }).__cutChat) {
            void reader.cancel().catch(() => undefined);
            controller.error(new TypeError("Failed to fetch"));
            return;
          }
          const { value, done } = await reader.read();
          if (done) controller.close();
          else controller.enqueue(value);
        },
      });
      return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
    };
  });
}

test("the network drops while the answer is written: the person is told; back online, the answer is there in full, once", async () => {
  await allowStreamCut(page);
  await page.goto(conversationUrl);
  await chooseModel(page, /^Sonnet 5\.5/);
  const marker = "coupure-reseau";
  const count = await answersIn(page).count();
  await composer().fill(`[[slow]] Liste les étapes d'un devis ${marker}`);
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(answersIn(page)).toHaveCount(count + 1);
  await expect(answersIn(page).last()).toContainText("[TEST]");
  await context.setOffline(true);
  await page.evaluate(() => ((window as unknown as { __cutChat?: boolean }).__cutChat = true));

  // Told plainly; the question is not handed back to be sent a second time, and nothing else is sent meanwhile.
  const notice = page.getByTestId("answer-recovering");
  await expect(notice).toContainText("Connexion perdue. Votre message est bien enregistré et la réponse continue sur nos serveurs", { timeout: 15_000 });
  await expect(composer()).toHaveValue("");
  await composer().fill("Un autre message");
  await expect(page.getByRole("button", { name: "Envoyer" })).toBeDisabled();
  await composer().fill("");
  await shot(page, "scn-i-network-cut");
  // Our server kept writing: the answer is complete in the database while the person is offline.
  await expect
    .poll(async () => (await localQuery<{ status: string }>("select status from public.messages where conversation_id = $1 and author_type = 'assistant' order by seq desc limit 1", [conversationId()]))[0]?.status, { timeout: 20_000 })
    .toBe("complete");

  // Back online: the whole answer appears by itself, without a reload, and the notice goes.
  await context.setOffline(false);
  await expect(answersIn(page).last()).toContainText("Your last message had", { timeout: 15_000 });
  await expect(notice).toHaveCount(0);
  await expect(answersIn(page)).toHaveCount(count + 1);
  await expect(page.getByTestId("my-message").filter({ hasText: marker })).toHaveCount(1);
  expect(await stored(marker)).toEqual({ questions: 1, answers: 1 });

  // The same after a reload.
  await page.reload();
  await expect(answersIn(page)).toHaveCount(count + 1);
  await expect(answersIn(page).last()).toContainText("Your last message had");
  await expect(page.getByText("Réponse interrompue.")).toHaveCount(0);
  await expect(page.getByTestId("my-message").filter({ hasText: marker })).toHaveCount(1);
});

test("the page is reloaded while the answer is written: it picks the answer up and shows it complete, once", async () => {
  await page.goto(conversationUrl);
  const marker = "rechargement-pendant";
  const count = await answersIn(page).count();
  await composer().fill(`[[slow]] Donne trois idées de titre ${marker}`);
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(answersIn(page)).toHaveCount(count + 1);
  await expect(answersIn(page).last()).toContainText("[TEST]");
  await page.reload();
  await expect(answersIn(page)).toHaveCount(count + 1);
  // Opened while the answer is still being written: the page refreshes itself until it is complete.
  await expect(answersIn(page).last()).toContainText("Your last message had", { timeout: 20_000 });
  await expect(page.getByText("Réponse interrompue.")).toHaveCount(0);
  await expect(page.getByTestId("my-message").filter({ hasText: marker })).toHaveCount(1);
  await expect(composer()).toBeEnabled();
  expect(await stored(marker)).toEqual({ questions: 1, answers: 1 });
});

test("no render worker: the video waits « En attente… », after a reload too, and can be cancelled with its credits back", async () => {
  test.skip(renderWorkerRunning(), "A render worker is polling this machine's queue: it would take the job, so a missing worker cannot be simulated. Stop it to run this test.");
  await page.goto("/apps");
  await page.getByRole("link", { name: /Motion design/ }).first().click();
  await page.getByLabel("Brief (message, textes, public) *").fill("Annonce de l'ouverture de l'atelier de Lyon, pour nos clients.");
  await page.getByRole("combobox", { name: "Format" }).click();
  await page.getByRole("option", { name: "16:9 · paysage" }).click();
  await page.getByRole("combobox", { name: "Durée" }).click();
  await page.getByRole("option", { name: "6 secondes" }).click();
  await page.getByRole("button", { name: "Lancer", exact: true }).click();
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
  await expect(answersIn(page)).toHaveCount(1, { timeout: 60_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  const answer = answersIn(page).last();
  await answer.getByRole("button", { name: "Fabriquer la vidéo" }).click();
  const job = answer.getByTestId("render-job").first();
  await expect(job).toHaveAttribute("data-status", "queued");
  await expect(job).toContainText("En attente…");
  const [{ id: jobId, credits_reserved }] = await localQuery<{ id: string; credits_reserved: string }>(
    "select j.id, j.credits_reserved::text from public.render_jobs j where j.conversation_id = $1 order by j.created_at desc limit 1",
    [page.url().split("/chat/")[1]],
  );
  expect(Number(credits_reserved)).toBeGreaterThan(0);

  // Still waiting after a while and after a reload: no crash, no invented progress.
  await page.waitForTimeout(4_000);
  await page.reload();
  const again = answersIn(page).last().getByTestId("render-job").first();
  await expect(again).toHaveAttribute("data-status", "queued");
  await expect(again).toContainText("En attente…");
  await expect(page.getByRole("heading", { name: "Un problème est survenu" })).toHaveCount(0);
  await shot(page, "scn-i-render-queued");

  await again.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByText("Fabrication annulée. Les crédits réservés sont rendus.")).toBeVisible();
  await expect(again).toHaveAttribute("data-status", "cancelled");
  const [row] = await localQuery<{ status: string; credits_charged: string | null }>("select status, credits_charged::text from public.render_jobs where id = $1", [jobId]);
  expect(row).toEqual({ status: "cancelled", credits_charged: null });
});

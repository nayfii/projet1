import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { latestLinkFor } from "./mail";
import { answersIn, localQuery, openEmailLink, openSetup, sendMessage, shot, startCompany } from "./helpers";

/**
 * Scenario K (Mission 29, FEATURE_MATRIX SCN-K) as one story: a confidential conversation never feeds collective
 * memory (CLAUDE.md §11 "Client memory is fed automatically" and its safeguard "a conversation can be set to do not
 * feed the memory"). Claire starts a conversation about Atlas from its page and switches it to « Privé » before
 * writing confidential facts: no learning is queued, no entry in Atlas's memory, nothing in the company memory or
 * proposed for it, nothing for her colleague Bruno (brief, AI, search). A normal conversation on the same client
 * does feed Atlas's memory, and Bruno gets those facts.
 *
 * Simulated provider (AI_FAKE_PROVIDER=true): the learning is the simulated model's simple rules (the facts of a
 * budget, a date, a contact, a decision); what is proved is that the switch keeps a conversation out of every memory.
 */
const run = Date.now().toString(36);
const owner = `scn-k-${run}@demo.local`;
const bruno = `scn-k-bruno-${run}@demo.local`;
const CONFIDENTIAL = ["25 000", "Marc Leroy", "rachat"];

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let brunoContext: BrowserContext;
let bp: Page;
let atlasUrl = "";
let companyId = "";
let privateConversation = "";

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR" });
  page = await context.newPage();
  brunoContext = await browser.newContext({ locale: "fr-FR" });
  bp = await brunoContext.newPage();
});
test.afterAll(async () => {
  await context.close();
  await brunoContext.close();
});

/** Rows of this company's memories (every level) or proposals that hold one of the confidential facts. */
async function confidentialRows() {
  const pattern = CONFIDENTIAL.map((v) => `%${v}%`);
  const [entries] = await localQuery<{ n: string }>(
    "select count(*)::text as n from public.memory_entries e join public.memory_spaces s on s.id = e.space_id where s.company_id = $1 and (e.title ilike any($2) or e.content ilike any($2))",
    [companyId, pattern],
  );
  const [suggestions] = await localQuery<{ n: string }>("select count(*)::text as n from public.memory_suggestions where company_id = $1 and (title ilike any($2) or content ilike any($2))", [companyId, pattern]);
  const [personal] = await localQuery<{ n: string }>("select count(*)::text as n from public.personal_memory where company_id = $1 and content ilike any($2)", [companyId, pattern]);
  return { entries: Number(entries.n), suggestions: Number(suggestions.n), personal: Number(personal.n) };
}

test("Claire sets up her company, invites Bruno and adds the open client Atlas", async () => {
  await startCompany(page, owner, "Claire Martin", `Atelier Confidentiel ${run}`);
  await page.getByRole("button", { name: "Continuer" }).click();
  await openSetup(page, "invite");
  await page.getByLabel("Adresses e-mail").fill(bruno);
  await page.getByRole("button", { name: "Envoyer les invitations" }).click();
  await expect(page.getByText("E-mail envoyé")).toHaveCount(1);
  await page.getByRole("button", { name: "Continuer" }).click();
  await openSetup(page, "client");
  await page.getByLabel("Nom du client").fill("Atlas");
  await page.getByRole("button", { name: "Créer le client" }).click();
  await page.waitForURL((url) => url.pathname !== "/onboarding");
  await page.goto("/clients");
  await page.getByRole("main").getByRole("link", { name: /Atlas/ }).first().click();
  await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}$/);
  atlasUrl = page.url();
  [{ company_id: companyId }] = await localQuery<{ company_id: string }>("select company_id from public.clients where id = $1", [atlasUrl.split("/clients/")[1]]);

  await openEmailLink(bp, await latestLinkFor(bruno, new Date(0)));
  await bp.getByRole("button", { name: "Accepter l'invitation" }).click();
  await bp.getByLabel("Votre nom").fill("Bruno Petit");
  await bp.getByRole("button", { name: "Continuer" }).click();
  await expect(bp.getByRole("heading", { name: "Que puis-je faire pour vous ?" })).toBeVisible();
});

test("« Privé » switched on before the first message: the confidential facts feed no memory at all", async () => {
  await page.goto(atlasUrl);
  await page.getByRole("link", { name: "Nouvelle conversation avec Claude" }).click();
  const learning = page.getByTestId("learning-state");
  await expect(learning).toContainText("Apprend");
  await learning.click();
  await expect(learning).toContainText("Privé");

  const answer = await sendMessage(
    page,
    "Pour Atlas, en toute confidence : le budget réel est de 25 000 €, décision de rachat le 4 avril 2027. Contact discret : Marc Leroy, directeur financier. Nous avons décidé de ne rien annoncer.",
  );
  await expect(answer).toContainText("claude");
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
  privateConversation = page.url().split("/chat/")[1];
  // Kept as chosen, on the server too.
  await page.reload();
  await expect(page.getByTestId("learning-state")).toContainText("Privé");
  const [conv] = await localQuery<{ feed_memory: boolean }>("select feed_memory from public.conversations where id = $1", [privateConversation]);
  expect(conv.feed_memory).toBe(false);
  // Nothing learned under the answer, and no learning was even queued.
  await expect(answersIn(page).last().getByTestId("memory-learned")).toHaveCount(0);
  const [jobs] = await localQuery<{ n: string }>("select count(*)::text as n from public.memory_jobs where conversation_id = $1", [privateConversation]);
  expect(jobs.n).toBe("0");
  await shot(page, "scn-k-private");
});

test("a normal conversation on the same client feeds Atlas's memory (its facts only)", async () => {
  await page.goto(atlasUrl);
  await page.getByRole("link", { name: "Nouvelle conversation avec Claude" }).click();
  await expect(page.getByTestId("learning-state")).toContainText("Apprend");
  await sendMessage(page, "Pour Atlas : le budget est de 15 000 €, lancement le 12 mars 2027. Contact principal : Jean Dupont, directeur marketing. Nous avons décidé de commencer par LinkedIn.");
  const learned = answersIn(page).last().getByTestId("memory-learned");
  await expect(learned).toHaveText(/4 faits appris/, { timeout: 20_000 });
  await learned.click();
  await expect(page.getByTestId("memory-learned-panel")).toContainText("Ajouté à la mémoire de Atlas");
  await expect(page.getByTestId("memory-learned-panel")).toContainText("15 000");

  // By now any learning of the earlier answer would have run too: the confidential facts are nowhere, at any level
  // (Atlas, the company, teams, projects, proposals, personal notes).
  expect(await confidentialRows()).toEqual({ entries: 0, suggestions: 0, personal: 0 });
  const [company] = await localQuery<{ n: string }>(
    "select count(*)::text as n from public.memory_entries e join public.memory_spaces s on s.id = e.space_id where s.company_id = $1 and s.kind = 'company'",
    [companyId],
  );
  expect(company.n).toBe("0");
});

test("Bruno gets Atlas's normal facts, and nothing of the confidential conversation: brief, AI, search", async () => {
  await bp.goto(atlasUrl);
  const brief = bp.getByRole("main").getByTestId("client-brief");
  await expect(brief).toContainText("15 000 €");
  await expect(brief).toContainText("Jean Dupont");
  for (const value of CONFIDENTIAL) await expect(brief).not.toContainText(value);

  await bp.getByRole("link", { name: "Nouvelle conversation avec Gemini" }).click();
  const answer = await sendMessage(bp, "Quel est le budget d'Atlas, et qui est le contact ?");
  await expect(answer).toContainText("gemini");
  await answer.getByTestId("memory-used").click();
  const used = bp.getByTestId("memory-used-panel");
  await expect(used).toContainText("15 000");
  for (const value of CONFIDENTIAL) await expect(used).not.toContainText(value);
  for (const value of CONFIDENTIAL) await expect(answer).not.toContainText(value);

  // Claire's conversations are hers: her search finds the confidential one, Bruno's finds nothing of it.
  await page.getByRole("button", { name: /Rechercher/ }).click();
  await page.getByPlaceholder("Rechercher dans vos conversations…").fill("Marc Leroy");
  await expect(page.getByRole("button", { name: /en toute confidence|Marc Leroy/ }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await bp.getByRole("button", { name: /Rechercher/ }).click();
  await bp.getByPlaceholder("Rechercher dans vos conversations…").fill("Marc Leroy");
  await expect(bp.getByText("Aucune conversation ne correspond.")).toBeVisible();
  await expect(bp.getByRole("button", { name: /Marc Leroy|en toute confidence/ })).toHaveCount(0);
  await shot(bp, "scn-k-bruno");
});

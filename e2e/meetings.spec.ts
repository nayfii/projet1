import { execFileSync, execSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { signIn, skipAvatarStep } from "./helpers";
import { syntheticVoice } from "./voice";

/**
 * Cendr Meeting, step A (Mission 24, scenario F) in a real browser with Chromium's fake microphone and
 * the simulated AI provider (AI_FAKE_PROVIDER=true): record (start, pause, resume, end) through a
 * network cut, nothing lost; a tab closed offline mid-meeting, its parts sent on the next visit; the
 * transcript and report made in the background; link to a client; ask in the chat with Source Proof
 * back to the transcript passage; import a transcript and a video (the render worker's FFmpeg); delete;
 * a phone's width. Parts last 2.5 s here (`__cendrMeetingPartMs`) instead of about a minute.
 */
const voice = syntheticVoice();
test.describe.configure({ mode: "serial" });
test.use({
  launchOptions: {
    ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}),
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${voice}`],
  },
});

const run = Date.now().toString(36);
const email = `meet-${run}@demo.local`;
let context: BrowserContext;
let page: Page;
let companyId: string;

async function db<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  const status = JSON.parse(execSync("supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString()) as { DB_URL: string };
  const client = new pg.Client({ connectionString: status.DB_URL });
  await client.connect();
  try {
    return (await client.query(text, values)).rows as T[];
  } finally {
    await client.end();
  }
}
const meetingId = () => /\/meetings\/([0-9a-f-]{36})/.exec(page.url())![1];
const indicator = () => page.getByTestId("recording-indicator");
const status = () => page.getByTestId("meeting-status").first();
const more = () => page.getByTestId("meeting-more");

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR", permissions: ["microphone"], viewport: { width: 1280, height: 860 } });
  await context.addInitScript(() => {
    (window as unknown as { __cendrMeetingPartMs: number }).__cendrMeetingPartMs = 2500;
  });
  page = await context.newPage();
});
test.afterAll(async () => context.close());

test("an owner with a fresh company finds Réunions in the menu, empty", async () => {
  await signIn(page, email);
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill(`Réunions ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Passer" }).click();
  [{ id: companyId }] = await db<{ id: string }>("select c.id from public.companies c join public.company_members m on m.company_id = c.id join auth.users u on u.id = m.user_id where u.email = $1", [email]);
  await db("insert into public.clients (company_id, name, visibility) values ($1, 'Atlas', 'open')", [companyId]);
  await page.getByRole("link", { name: "Réunions" }).first().click();
  await expect(page).toHaveURL(/\/meetings$/);
  await expect(page.getByRole("heading", { name: "Réunions", level: 1 })).toBeVisible();
  await expect(page.getByText("Aucune réunion pour l'instant")).toBeVisible();
});

test("recording: start, a network cut (nothing lost), pause, resume, end", async () => {
  await page.getByTestId("meeting-record").click();
  await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/);
  await expect(indicator()).toHaveAttribute("data-phase", "idle");
  await expect(page.getByText("Prévenez les personnes présentes que la réunion est enregistrée.")).toBeVisible();
  await page.getByRole("button", { name: "Démarrer l'enregistrement" }).click();
  await expect(indicator()).toHaveAttribute("data-phase", "recording");
  await expect(indicator()).toHaveAttribute("aria-label", "Enregistrement en cours");
  await expect(indicator()).toHaveAttribute("role", "status");
  const id = meetingId();
  // Parts arrive while it records.
  await expect.poll(async () => Number((await db<{ n: string }>("select count(*) as n from public.meeting_parts where meeting_id = $1", [id]))[0].n), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);

  // The network drops: recording goes on, parts wait on this device.
  await context.setOffline(true);
  await expect(page.getByTestId("recorder-offline")).toBeVisible();
  await expect(page.getByTestId("recorder-pending")).toContainText("attend", { timeout: 15_000 });
  const whileOffline = Number((await db<{ n: string }>("select count(*) as n from public.meeting_parts where meeting_id = $1", [id]))[0].n);
  await page.waitForTimeout(6000);
  await context.setOffline(false);
  await expect(page.getByTestId("recorder-offline")).toBeHidden();
  await expect(page.getByTestId("recorder-pending")).toBeHidden({ timeout: 20_000 });
  expect(Number((await db<{ n: string }>("select count(*) as n from public.meeting_parts where meeting_id = $1", [id]))[0].n)).toBeGreaterThan(whileOffline + 1);

  await page.getByRole("button", { name: "Pause" }).click();
  await expect(indicator()).toHaveAttribute("data-phase", "paused");
  await page.getByRole("button", { name: "Reprendre" }).click();
  await expect(indicator()).toHaveAttribute("data-phase", "recording");
  await page.waitForTimeout(3000);
  await page.getByRole("button", { name: "Terminer" }).click();
  // The transcript and the report are made in the background; the page follows.
  await expect(status()).toHaveAttribute("data-status", "ready", { timeout: 60_000 });

  // Every part once, numbered without a gap, each transcribed: nothing lost on the way.
  const parts = await db<{ seq: number; transcribed: boolean }>("select seq, transcribed_at is not null as transcribed from public.meeting_parts where meeting_id = $1 order by seq", [id]);
  expect(parts.map((p) => p.seq)).toEqual(parts.map((_, i) => i));
  expect(parts.every((p) => p.transcribed)).toBe(true);
  await expect(page.getByTestId("meeting-report")).toContainText("Décisions");
  await expect(page.getByTestId("meeting-report")).toContainText("[TEST]");
  await expect(page.getByTestId("meeting-transcript")).toContainText("(partie 1)");
  await expect(page.getByText("Mode test : la transcription et le compte rendu ci-dessous sont simulés")).toBeVisible();
});

test("rename and link to a client, then ask in the chat: the answer cites the transcript and opens the passage", async () => {
  const id = meetingId();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Réunion du");
  await more().click();
  await page.getByRole("menuitem", { name: "Renommer" }).click();
  await page.getByLabel("Titre").fill("Revue mensuelle");
  await page.getByRole("dialog").getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Revue mensuelle");
  await more().click();
  await page.getByRole("menuitem", { name: "Lier à un client ou un projet" }).click();
  await page.getByRole("combobox", { name: "Lien" }).click();
  await page.getByRole("option", { name: "Client · Atlas" }).click();
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Client : Atlas").first()).toBeVisible();

  await page.getByTestId("meeting-ask").click();
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("meeting-banner")).toContainText("Revue");
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill("Qu'avons-nous décidé pendant cette réunion ?");
  await page.keyboard.press("Enter");
  const answer = page.locator("article").last();
  await expect(answer).toContainText("Knowledge passages received", { timeout: 30_000 });
  const source = page.getByRole("region", { name: "Sources" }).getByRole("button").first();
  await expect(source).toContainText("Transcription");
  await source.click();
  await page.getByRole("link", { name: "Ouvrir la réunion à ce passage" }).click();
  await expect(page).toHaveURL(new RegExp(`/meetings/${id}#segment-[0-9a-f-]{36}$`));
  const target = new URL(page.url()).hash;
  await expect(page.locator(target)).toBeVisible();
  // The conversation is listed under the meeting.
  await expect(page.getByText("Vos questions sur cette réunion")).toBeVisible();
});

test("a tab closed offline mid-meeting: its parts are sent on the next visit", async () => {
  await page.goto("/meetings");
  await page.getByTestId("meeting-record").click();
  await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/);
  const id = meetingId();
  await page.getByRole("button", { name: "Démarrer l'enregistrement" }).click();
  await expect(indicator()).toHaveAttribute("data-phase", "recording");
  await context.setOffline(true);
  await expect(page.getByTestId("recorder-pending")).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(3000);
  // The tab closes (no chance to say goodbye); nothing of this recording reached the server.
  await page.close({ runBeforeUnload: false });
  expect(Number((await db<{ n: string }>("select count(*) as n from public.meeting_parts where meeting_id = $1", [id]))[0].n)).toBe(0);
  await context.setOffline(false);
  page = await context.newPage();
  await page.goto(`/meetings/${id}`);
  await expect(page.getByText(/retrouvés? sur cet appareil/)).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => Number((await db<{ n: string }>("select count(*) as n from public.meeting_parts where meeting_id = $1", [id]))[0].n), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "Terminer" }).click();
  await expect(status()).toHaveAttribute("data-status", "ready", { timeout: 60_000 });
});

test("import an existing transcript (subtitles): transcribed passages with their times, then the report", async () => {
  await page.goto("/meetings");
  const vtt = "WEBVTT\n\n00:00:02.000 --> 00:00:05.000\nNous avons décidé de signer avec Atlas.\n\n00:01:10.000 --> 00:01:14.000\nQui prépare la suite ?\n";
  await page.getByTestId("meeting-import-input").setInputFiles({ name: "comite.vtt", mimeType: "text/vtt", buffer: Buffer.from(vtt) });
  await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  await expect(status()).toHaveAttribute("data-status", "ready", { timeout: 30_000 });
  await expect(page.getByTestId("meeting-transcript")).toContainText("1:10");
  await expect(page.getByTestId("meeting-report")).toContainText("signer avec Atlas");
});

test("import a video: its audio waits for the render worker's FFmpeg, then is transcribed", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "meeting-video-"));
  const video = path.join(dir, "reunion.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=10:duration=8", "-f", "lavfi", "-i", "sine=frequency=300:duration=8", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", video]);
  await page.goto("/meetings");
  await page.getByTestId("meeting-import-input").setInputFiles({ name: "reunion.mp4", mimeType: "video/mp4", buffer: readFileSync(video) });
  rmSync(dir, { recursive: true, force: true });
  await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(status()).toHaveAttribute("data-status", "media");
  await expect(page.getByText("Ce service n'est pas encore hébergé en production")).toBeVisible();
  // The worker (its own container in production) handles this meeting queue only here.
  const bundle = path.resolve("worker/dist/index.js");
  test.skip(!existsSync(bundle), "render worker not built (node worker/build.mjs)");
  const keys = JSON.parse(execSync("supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString()) as { API_URL: string; SECRET_KEY?: string; SERVICE_ROLE_KEY?: string };
  let worker: ChildProcess | null = spawn(process.execPath, [bundle], {
    env: { ...process.env, SUPABASE_URL: keys.API_URL, SUPABASE_SECRET_KEY: keys.SECRET_KEY ?? keys.SERVICE_ROLE_KEY, WORKER_QUEUES: "meetings", RENDER_POLL_MS: "500" },
    stdio: "ignore",
  });
  try {
    await expect(status()).toHaveAttribute("data-status", "ready", { timeout: 60_000 });
  } finally {
    worker?.kill("SIGTERM");
    worker = null;
  }
  await expect(page.getByTestId("meeting-transcript")).toContainText("[TEST]");
  await expect(page.getByText("Vidéo importée")).toBeVisible();
});

test("delete: the meeting, its audio and transcript go; the list says so", async () => {
  await page.goto("/meetings");
  await page.getByTestId("meetings-list").getByRole("link").filter({ hasText: "Revue" }).first().click();
  await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/);
  const id = meetingId();
  expect(Number((await db<{ n: string }>("select count(*) as n from storage.objects where bucket_id = 'meeting-media' and name like $1", [`${id}/%`]))[0].n)).toBeGreaterThan(0);
  await more().click();
  await page.getByRole("menuitem", { name: "Supprimer" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Supprimer" }).click();
  await expect(page).toHaveURL(/\/meetings$/);
  await expect(page.getByText("Réunion supprimée")).toBeVisible();
  expect(await db("select 1 from public.meetings where id = $1", [id])).toEqual([]);
  expect(await db("select 1 from public.meeting_segments where meeting_id = $1", [id])).toEqual([]);
  expect(await db("select 1 from storage.objects where bucket_id = 'meeting-media' and name like $1", [`${id}/%`])).toEqual([]);
  // The conversation about it stays; its quote is shown as removed.
  const [conversation] = await db<{ id: string }>("select c.id from public.conversations c join public.message_sources s on s.conversation_id = c.id where c.company_id = $1 and s.source_type = 'meeting_segment' limit 1", [companyId]);
  await page.goto(`/chat/${conversation.id}`);
  await expect(page.getByRole("region", { name: "Sources" }).getByText("Source supprimée").first()).toBeVisible();
});

test("on a phone: the list and a meeting fit the screen", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/meetings");
  await expect(page.getByTestId("meeting-record")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.getByTestId("meetings-list").getByRole("link").first().click();
  await expect(status()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

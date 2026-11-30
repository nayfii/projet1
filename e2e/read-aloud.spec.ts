import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { shot, signIn, skipAvatarStep } from "./helpers";

/**
 * "Lire à voix haute" (docs/CHAT_PARITY.md 17.1, CP-38), with the browser's speech stubbed (`speechSynthesis`): nothing is
 * prepared before the click; the answer is read by the device's own French voice, sentence by sentence, never by the
 * network voice listed with it; speed, pause, resume and stop; the keyboard goes back to the button; a device without
 * a voice of its own gets a clear message and nothing is spoken. Simulated provider (AI_FAKE_PROVIDER=true).
 */
const run = Date.now().toString(36);
const owner = `read-aloud-${run}@demo.local`;
const QUESTION = "Voici le résumé de la réunion et les décisions pour le client, avec les points que nous suivons dans la semaine.";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;

type Voice = { name: string; lang: string; localService: boolean; default: boolean; voiceURI: string };
type Speech = { spoken: { text: string; rate: number; voice: string | null; lang: string }[]; cancels: number; voiceReads: number };

/** A stub of the browser's speech: each sentence "lasts" `ms`, voices as given; what was asked is kept in `window.__speech`. */
function stubSpeech({ voices, ms }: { voices: Voice[]; ms: number }) {
  const state: Speech = { spoken: [], cancels: 0, voiceReads: 0 };
  let current: { u: { onend?: (() => void) | null; onerror?: ((e: { error: string }) => void) | null }; timer: number } | null = null;
  class Utterance {
    text: string;
    rate = 1;
    lang = "";
    voice: Voice | null = null;
    onend: (() => void) | null = null;
    onerror: ((e: { error: string }) => void) | null = null;
    constructor(text: string) {
      this.text = text;
    }
  }
  const synth = {
    getVoices: () => {
      state.voiceReads += 1;
      return voices;
    },
    speak: (u: Utterance) => {
      state.spoken.push({ text: u.text, rate: u.rate, voice: u.voice?.name ?? null, lang: u.lang });
      const timer = window.setTimeout(() => {
        current = null;
        u.onend?.();
      }, ms);
      current = { u, timer };
    },
    cancel: () => {
      state.cancels += 1;
      if (current) {
        window.clearTimeout(current.timer);
        const u = current.u;
        current = null;
        u.onerror?.({ error: "canceled" });
      }
    },
    pause: () => undefined,
    resume: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  Object.defineProperty(window, "SpeechSynthesisUtterance", { value: Utterance, configurable: true });
  (window as unknown as { __speech: Speech }).__speech = state;
}
const speech = (p: Page) => p.evaluate(() => (window as unknown as { __speech: Speech }).__speech);

const VOICES: Voice[] = [
  { name: "Voix en ligne", lang: "fr-FR", localService: false, default: true, voiceURI: "online-fr" },
  { name: "Thomas", lang: "fr-FR", localService: true, default: false, voiceURI: "thomas" },
  { name: "Samantha", lang: "en-US", localService: true, default: false, voiceURI: "samantha" },
];

async function newChatPage(browser: Browser, voices: Voice[], options: { ms?: number } = {}) {
  const ctx = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(stubSpeech, { voices, ms: options.ms ?? 350 });
  return ctx;
}

async function ask(p: Page, text: string) {
  const answers = p.locator("main article");
  const before = await answers.count();
  await p.getByRole("textbox", { name: "Écrivez votre message…" }).fill(text);
  await p.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(answers).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(p.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  return answers.nth(before);
}

test.beforeAll(async ({ browser }) => {
  context = await newChatPage(browser, VOICES);
  page = await context.newPage();
});
test.afterAll(async () => context.close());

test("reads the answer with the device's own voice, sentence by sentence; speed, pause, resume, stop", async () => {
  await signIn(page, owner);
  await page.getByLabel("Votre nom").fill("Lucie Martin");
  await page.getByLabel("Nom de l'entreprise").fill(`Atelier Voix ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Continuer" }).click();
  await page.goto("/chat");
  const answer = await ask(page, QUESTION);

  // Nothing was prepared before the click: no voice asked for, nothing spoken.
  expect(await speech(page)).toMatchObject({ spoken: [], voiceReads: 0 });
  const start = answer.getByRole("button", { name: "Lire à voix haute" });
  await start.click();
  const player = answer.getByTestId("read-aloud");
  await expect(player).toHaveAttribute("data-phase", "speaking");
  await expect(player.getByRole("button", { name: "Mettre en pause" })).toBeFocused();
  await expect(player.getByRole("status")).toHaveText("Lecture à voix haute");
  const first = (await speech(page)).spoken[0];
  // The device's French voice, never the network one listed first.
  expect(first).toMatchObject({ voice: "Thomas", lang: "fr-FR", rate: 1 });
  expect(first.text.startsWith("[TEST] Simulated answer from")).toBe(true);
  expect(first.text).not.toContain("**");
  await shot(page, "171-read-aloud");

  // Speed: the sentence starts again at 1.5×, and the choice is kept for the next readings.
  await player.getByRole("button", { name: "Vitesse de lecture : 1×" }).click();
  await page.getByRole("menuitemradio", { name: "1,5×" }).click();
  await expect.poll(async () => (await speech(page)).spoken.at(-1)?.rate).toBe(1.5);
  expect(await page.evaluate(() => localStorage.getItem("cendr.readAloud.rate"))).toBe("1.5");

  // Pause: nothing more is spoken; resume: the same sentence again.
  await player.getByRole("button", { name: "Mettre en pause" }).click();
  await expect(player).toHaveAttribute("data-phase", "paused");
  await expect(player.getByRole("status")).toHaveText("Lecture en pause");
  const paused = (await speech(page)).spoken.length;
  await page.waitForTimeout(900);
  expect((await speech(page)).spoken.length).toBe(paused);
  await player.getByRole("button", { name: "Reprendre la lecture" }).click();
  await expect(player).toHaveAttribute("data-phase", "speaking");
  const resumed = await speech(page);
  expect(resumed.spoken.length).toBe(paused + 1);
  expect(resumed.spoken.at(-1)!.text).toBe(resumed.spoken.at(-2)!.text);
  await expect.poll(async () => (await speech(page)).spoken.length, { timeout: 5_000 }).toBeGreaterThan(paused + 1);

  // Stop: the player goes, the keyboard is back on its button, nothing more is spoken.
  await player.getByRole("button", { name: "Arrêter la lecture" }).click();
  await expect(player).toHaveCount(0);
  await expect(start).toBeFocused();
  const stopped = (await speech(page)).spoken.length;
  await page.waitForTimeout(900);
  expect((await speech(page)).spoken.length).toBe(stopped);
});

test("reads to the end, then gives the keyboard back; one answer is read at a time", async () => {
  const short = await ask(page, "Merci pour le point et pour la suite : nous continuons demain avec le client dans la matinée.");
  const long = page.locator("main article").first();
  await long.getByRole("button", { name: "Lire à voix haute" }).click();
  await expect(long.getByTestId("read-aloud")).toBeVisible();
  // Starting another answer closes the first player.
  await short.getByRole("button", { name: "Lire à voix haute" }).click();
  await expect(long.getByTestId("read-aloud")).toHaveCount(0);
  const player = short.getByTestId("read-aloud");
  await expect(player).toBeVisible();
  // At 1.5× (kept from the first reading), every sentence, then the player closes by itself.
  await expect(player).toHaveCount(0, { timeout: 20_000 });
  await expect(short.getByRole("button", { name: "Lire à voix haute" })).toBeFocused();
  const spoken = (await speech(page)).spoken;
  expect(spoken.at(-1)!.rate).toBe(1.5);
  expect(spoken.every((s) => s.voice === "Thomas" || s.voice === null)).toBe(true);
});

test("a device without a voice of its own: a clear message, nothing spoken, never the network voice", async ({ browser }) => {
  const ctx = await newChatPage(browser, [VOICES[0]]);
  const other = await ctx.newPage();
  await signIn(other, owner);
  // The conversation of the first tests.
  await other.goto(new URL(page.url()).pathname);
  const answer = other.locator("main article").first();
  await answer.getByRole("button", { name: "Lire à voix haute" }).click();
  const notice = answer.getByTestId("read-aloud");
  await expect(notice.getByRole("alert")).toContainText("Aucune voix française n'est installée sur cet appareil");
  await expect(notice.getByRole("alert")).toContainText("une voix en ligne enverrait le texte");
  await expect(notice.getByRole("button", { name: "Fermer" })).toBeFocused();
  expect((await speech(other)).spoken).toEqual([]);
  await shot(other, "172-read-aloud-no-voice");
  await other.keyboard.press("Enter");
  await expect(notice).toHaveCount(0);
  await expect(answer.getByRole("button", { name: "Lire à voix haute" })).toBeFocused();
  await ctx.close();
});

import * as fs from "node:fs";
import * as os from "node:os";
import { execSync } from "node:child_process";
import pg from "pg";
import { test, expect, type Browser, type BrowserContext, type CDPSession, type Locator, type Page, type Request } from "@playwright/test";
import { latestLinkFor } from "./mail";
import { totpCode } from "../tests/helpers/totp";

/**
 * Performance baseline (Mission 04, docs/PERFORMANCE_BASELINE.md), run on demand: PERF_BASELINE=1.
 * Measures, in a real browser against a production build, on two profiles (desktop 1440×900; low-end =
 * the same window with the CPU slowed 4× and DevTools' "Fast 3G" network):
 * - cold loads of the main pages (HTTP cache cleared before each): TTFB, FCP, LCP, CLS, TBT, long tasks,
 *   JavaScript transferred and decoded, requests, page size;
 * - client-side navigation through the sidebar: click → main content visible, → network quiet, full reload or not;
 * - interaction latency (Event Timing entries ≥ 16 ms, and input → next rendered frame);
 * - a streamed answer with the simulated provider (AI_FAKE_PROVIDER=true): time to first token, rendering
 *   rate, frames, main thread (script / style / layout), DOM mutations; the same in a new chat and with 40
 *   messages on screen (desktop);
 * - frame budget during the sidebar fold, a page entrance, an AnimatedNumber change, the workflow canvas;
 * - LCP with and without the page entrance (prefers-reduced-motion), desktop;
 * - JavaScript heap after 10, 20 and 30 pages and after 5 streamed answers (leak hints).
 * Every measurement is repeated PERF_RUNS times (default 5); the results (raw samples and median/p90) go to
 * PERF_OUT (default node_modules/.cache/cendr-e2e/perf-baseline-<label>.json). PERF_PROFILES limits the
 * profiles; PERF_STATE_DIR saves the accounts and ids, PERF_REUSE_STATE reuses them (to redo one test with
 * -g); PERF_ONLY_PAGES limits the cold loads. Method and caveats: docs/PERFORMANCE_BASELINE.md §2.
 * It signs up its own owner and its own team account (invited in the database), so it never touches the
 * shared test accounts. Links in e-mails point at localhost:3000: against another port (E2E_BASE_URL), the
 * sign-in follows them on that port. No request routing is used (Playwright's routing turns the cache off).
 */
test.skip(!process.env.PERF_BASELINE, "performance baseline, run on demand (PERF_BASELINE=1)");
test.describe.configure({ mode: "serial" });

type Profile = "desktop" | "lowend";
const BASE = (process.env.E2E_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const MAIL_ORIGIN = "http://localhost:3000";
const RUNS = Number(process.env.PERF_RUNS ?? 5);
const PROFILES = (process.env.PERF_PROFILES ?? "desktop,lowend").split(",").map((p) => p.trim()) as Profile[];
const LABEL = process.env.PERF_BASELINE_LABEL ?? "baseline";
const OUT = process.env.PERF_OUT ?? `node_modules/.cache/cendr-e2e/perf-baseline-${LABEL}.json`;
const DB_URL = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const VIEWPORT = { width: 1440, height: 900 };
/** DevTools' "Fast 3G" preset (named "Slow 4G" in recent Chrome): 1.44 Mbit/s down, 675 kbit/s up, 562.5 ms. */
const FAST_3G = { offline: false, latency: 562.5, downloadThroughput: (1.6 * 1000 * 1000 * 0.9) / 8, uploadThroughput: (750 * 1000 * 0.9) / 8 };
const CPU_SLOWDOWN = 4;

const run = Date.now().toString(36);
const ownerEmail = `perfb-${run}@demo.local`;
const teamEmail = `perfb-team-${run}@demo.local`;
const results: Record<string, unknown> = {};
const ids = { conv30: "", conv600: "", convStream: "", wf50: "", wfTemplate: "", companySpace: "", companyId: "" };
let ownerState: Awaited<ReturnType<BrowserContext["storageState"]>>;
let teamState: Awaited<ReturnType<BrowserContext["storageState"]>>;
let reusedTeam: string | undefined;

/** What the init script (INIT) exposes in every page. */
interface PerfApi {
  fcp: number;
  lcp: number;
  lcpEl: string;
  cls: number;
  longTasks: [number, number][];
  /** Long animation frames (≥ 50 ms): start, duration, blocking duration, the two longest scripts. */
  loafs: [number, number, number, string][];
  events: [string, number, number, number][];
  inputs: [string, number, number][];
  marker: number;
  navResult: null | { click: number; visible: number; sawSkeleton: boolean };
  stream: null | { click: number; first: number; end: number; len: number; changes: number; lastChange: number };
  isReady(path: string | null, selectors: string[]): boolean;
  watchNav(path: string, selectors: string[]): void;
  watchStream(): void;
  startFrames(): void;
  /** Per frame: interval since the previous one, main thread busy until after its rendering (frame work and tasks queued behind it), delay before its rAF ran. */
  stopFrames(): { intervals: number[]; work: number[]; late: number[] };
  startMutations(): void;
  stopMutations(): number;
}
type W = Window & { __p: PerfApi };

/**
 * Installed before any page script. Web-vitals style observers (LCP, CLS by session window, long tasks,
 * Event Timing with durationThreshold 16), the time from each input to the end of the next rendered frame
 * (rAF, then a message posted after the frame's rendering), a frame sampler (interval between frames, and
 * the main thread's time from the frame's start to the end of its rendering), a DOM mutation counter, and
 * the watchers used for navigation and streaming.
 */
const INIT = `(() => {
  if (window.__p) return;
  const P = (window.__p = { fcp: 0, lcp: 0, lcpEl: "", cls: 0, longTasks: [], loafs: [], events: [], inputs: [], marker: Math.random(), navResult: null, stream: null });
  try { performance.setResourceTimingBufferSize(5000); } catch (e) {}
  const obs = (type, cb, extra) => { try { new PerformanceObserver((l) => l.getEntries().forEach(cb)).observe(Object.assign({ type: type, buffered: true }, extra || {})); } catch (e) {} };
  obs("paint", (e) => { if (e.name === "first-contentful-paint") P.fcp = e.startTime; });
  obs("largest-contentful-paint", (e) => { P.lcp = e.startTime; const el = e.element; P.lcpEl = el ? el.tagName.toLowerCase() + " " + (el.textContent || "").trim().slice(0, 40) : (e.url || ""); });
  let win = 0, first = 0, last = -1e9;
  obs("layout-shift", (e) => { if (e.hadRecentInput) return; if (e.startTime - last > 1000 || e.startTime - first > 5000) { win = 0; first = e.startTime; } win += e.value; last = e.startTime; if (win > P.cls) P.cls = win; });
  obs("longtask", (e) => P.longTasks.push([e.startTime, e.duration]));
  obs("event", (e) => P.events.push([e.name, e.startTime, e.duration, e.interactionId || 0]), { durationThreshold: 16 });
  P.loafs = [];
  obs("long-animation-frame", (e) => P.loafs.push([e.startTime, e.duration, e.blockingDuration || 0, (e.scripts || []).slice().sort((a, b) => b.duration - a.duration).slice(0, 2).map((x) => (x.invoker || x.invokerType || "?").slice(0, 60) + " @" + String(x.sourceURL || "").split("/").pop() + " " + Math.round(x.duration) + "ms" + (x.forcedStyleAndLayoutDuration ? " (forced style+layout " + Math.round(x.forcedStyleAndLayoutDuration) + "ms)" : "")).join(" ; ") + (e.styleAndLayoutStart ? " · frame style+layout " + Math.round(e.startTime + e.duration - e.styleAndLayoutStart) + "ms" : "")]));
  const afterFrame = (cb) => requestAnimationFrame(() => { const ch = new MessageChannel(); ch.port1.onmessage = () => cb(performance.now()); ch.port2.postMessage(0); });
  ["pointerdown", "click", "keydown", "input"].forEach((type) => addEventListener(type, (ev) => { const t0 = ev.timeStamp; afterFrame((t) => P.inputs.push([type, t0, t - t0])); }, { capture: true, passive: true }));
  let frames = null;
  P.startFrames = () => {
    const f = (frames = { on: true, last: 0, intervals: [], work: [], late: [] });
    const tick = (ts) => { if (!f.on) return; f.late.push(performance.now() - ts); if (f.last) f.intervals.push(ts - f.last); f.last = ts; const ch = new MessageChannel(); ch.port1.onmessage = () => { if (f.on) f.work.push(performance.now() - ts); }; ch.port2.postMessage(0); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  };
  P.stopFrames = () => { if (!frames) return { intervals: [], work: [], late: [] }; frames.on = false; return { intervals: frames.intervals, work: frames.work, late: frames.late }; };
  let mo = null, count = 0;
  P.startMutations = () => { count = 0; mo = new MutationObserver((r) => { count += r.length; }); mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true }); };
  P.stopMutations = () => { if (mo) { count += mo.takeRecords().length; mo.disconnect(); mo = null; } return count; };
  const visible = (el) => el.getClientRects().length > 0 && (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true }));
  P.isReady = (path, selectors) => {
    if (path && location.pathname !== path) return false;
    for (const sel of selectors) if (!Array.from(document.querySelectorAll(sel)).some(visible)) return false;
    return !Array.from(document.querySelectorAll('[aria-busy="true"]')).some((x) => x.tagName !== "ARTICLE" && visible(x));
  };
  P.watchNav = (path, selectors) => {
    const r = { click: 0, visible: 0, sawSkeleton: false };
    P.navResult = null;
    addEventListener("click", (e) => { r.click = e.timeStamp; }, { capture: true, once: true });
    const check = () => {
      if (r.click) {
        if (Array.from(document.querySelectorAll('[aria-busy="true"]')).some((x) => x.tagName !== "ARTICLE" && visible(x))) r.sawSkeleton = true;
        if (P.isReady(path, selectors)) { r.visible = performance.now() - r.click; P.navResult = r; return; }
      }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  };
  P.watchStream = () => {
    const n0 = document.querySelectorAll("main article").length;
    const s = (P.stream = { click: 0, first: 0, end: 0, len: 0, changes: 0, lastChange: 0 });
    addEventListener("click", (e) => { if (!s.click) s.click = e.timeStamp; }, { capture: true, once: true });
    const loop = () => {
      const arts = document.querySelectorAll("main article");
      const a = arts.length > n0 ? arts[arts.length - 1] : null;
      if (a) {
        const md = a.querySelector(".markdown");
        const len = md ? (md.textContent || "").length : 0;
        const now = performance.now();
        if (len > 0 && !s.first) s.first = now;
        if (len !== s.len) { s.changes++; s.len = len; s.lastChange = now; }
        if (s.first && a.getAttribute("aria-busy") !== "true") { s.end = now; return; }
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  };
})();`;

// ─── Helpers ────────────────────────────────────────────────────────────────

const db = async <T,>(sql: string, params: unknown[] = []) => {
  const client = new pg.Client({ connectionString: DB_URL });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
};

/** Median, p90 (nearest rank: with 5 runs, the slowest), min, max. */
function summary(xs: number[]) {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  const q = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))] : NaN);
  const r = (x: number) => Math.round(x * 100) / 100;
  return { n: s.length, median: r(q(0.5)), p90: r(q(0.9)), min: r(s[0] ?? NaN), max: r(s[s.length - 1] ?? NaN) };
}

/** Summaries of every numeric field of a list of samples. */
function summarize(samples: Record<string, unknown>[]) {
  const keys = Object.keys(samples[0] ?? {}).filter((k) => typeof samples[0][k] === "number");
  return Object.fromEntries(keys.map((k) => [k, summary(samples.map((s) => s[k] as number))]));
}

/** A frame sample: % of frames that missed a 60 Hz vsync, % whose main-thread time exceeded a 120 / 60 Hz frame. */
function frameStats(f: { intervals: number[]; work: number[]; late?: number[] }, busy?: Record<string, number>) {
  const pct = (xs: number[], limit: number) => (xs.length ? Math.round((xs.filter((x) => x > limit).length / xs.length) * 1000) / 10 : NaN);
  const s = summary(f.work);
  const late = summary(f.late ?? []);
  return {
    ...(busy ?? {}),
    startLateP90: late.p90,
    startLateOver8Pct: pct(f.late ?? [], 8.33),
    frames: f.intervals.length,
    missedVsyncPct: pct(f.intervals, 25),
    longestIntervalMs: Math.round(Math.max(0, ...f.intervals) * 10) / 10,
    workOver8Pct: pct(f.work, 8.33),
    workOver16Pct: pct(f.work, 16.7),
    workP50: s.median,
    workP90: s.p90,
    workMax: s.max,
  };
}

function meta(step: string) {
  const [l1, l5, l15] = os.loadavg();
  ((results.loadavg ??= []) as unknown[]).push({ step, at: new Date().toISOString(), l1: +l1.toFixed(2), l5: +l5.toFixed(2), l15: +l15.toFixed(2) });
}

function save() {
  fs.mkdirSync(OUT.replace(/\/[^/]+$/, ""), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
}

async function newContext(browser: Browser, state?: Awaited<ReturnType<BrowserContext["storageState"]>>) {
  const context = await browser.newContext({ baseURL: BASE, locale: "fr-FR", viewport: VIEWPORT, storageState: state });
  await context.addInitScript({ content: INIT });
  return context;
}

/** A page with its CDP session; the low-end profile slows its CPU and network. */
async function newPage(context: BrowserContext, profile: Profile) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Performance.enable");
  if (profile === "lowend") {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
    await cdp.send("Network.emulateNetworkConditions", FAST_3G);
  }
  // Requests in flight, to know when the network is quiet (a request open for more than 5 s, 30 s on the
  // slow network, such as a stream, is set aside and its address noted); any request to the other server is counted.
  const inflight = new Map<Request, number>();
  const net = { last: Date.now(), strays: 0, longLived: new Set<string>() };
  page.on("request", (r) => {
    inflight.set(r, Date.now());
    net.last = Date.now();
    if (BASE !== MAIL_ORIGIN && r.url().startsWith(MAIL_ORIGIN)) net.strays++;
  });
  const done = (r: Request) => {
    inflight.delete(r);
    net.last = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  const quiet = async (ms = 500, max = 30_000) => {
    const start = Date.now();
    while (Date.now() - start < max) {
      const now = Date.now();
      const open = [...inflight].filter(([r, at]) => {
        if (now - at <= (profile === "lowend" ? 30_000 : 5000)) return true;
        net.longLived.add(r.url().replace(/[?#].*$/, ""));
        return false;
      });
      if (open.length === 0 && now - net.last >= ms) return true;
      await page.waitForTimeout(50);
    }
    return false;
  };
  return { page, cdp, quiet, net };
}
type Tab = Awaited<ReturnType<typeof newPage>>;

const P = (page: Page) => page.evaluate(() => (window as unknown as W).__p.marker);

async function heap(cdp: CDPSession) {
  await cdp.send("HeapProfiler.enable");
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");
  const usage = (await cdp.send("Runtime.getHeapUsage")) as { usedSize: number; totalSize: number };
  const dom = (await cdp.send("Memory.getDOMCounters")) as { documents: number; nodes: number; jsEventListeners: number };
  return { usedMb: Math.round((usage.usedSize / 1024 / 1024) * 10) / 10, ...dom };
}

/** The renderer's main-thread time (CDP Performance metrics, seconds → ms): tasks, script, layout, style. */
async function mainThread(cdp: CDPSession) {
  const { metrics } = (await cdp.send("Performance.getMetrics")) as { metrics: { name: string; value: number }[] };
  const get = (name: string) => (metrics.find((m) => m.name === name)?.value ?? 0) * 1000;
  return { at: Date.now(), task: get("TaskDuration"), script: get("ScriptDuration"), layout: get("LayoutDuration"), style: get("RecalcStyleDuration") };
}
function busyBetween(a: Awaited<ReturnType<typeof mainThread>>, b: Awaited<ReturnType<typeof mainThread>>) {
  const wall = Math.max(1, b.at - a.at);
  return {
    mainThreadBusyPct: Math.round(((b.task - a.task) / wall) * 1000) / 10,
    scriptMs: Math.round(b.script - a.script),
    layoutMs: Math.round(b.layout - a.layout),
    styleMs: Math.round(b.style - a.style),
  };
}

/** Sign-in with a magic link (read in the local mailbox), then two-step sign-in for our team. */
async function signInAs(page: Page, email: string) {
  const before = new Date(Date.now() - 1000);
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByRole("button", { name: "Recevoir mon lien" }).click();
  await expect(page.getByRole("heading", { name: "Vérifiez votre boîte mail" })).toBeVisible();
  // The link (and the app's redirects after it) name localhost:3000: each hop is followed here, on BASE,
  // with the context's own cookies, then the page lands where the last redirect points.
  let url = (await latestLinkFor(email, before)).replace(MAIL_ORIGIN, BASE);
  for (let hop = 0; hop < 6; hop++) {
    const res = await page.context().request.get(url, { maxRedirects: 0 });
    const location = res.headers()["location"];
    if (res.status() < 300 || res.status() >= 400 || !location) break;
    url = new URL(location, url).toString().replace(MAIL_ORIGIN, BASE);
  }
  await page.goto(url);
  await page.waitForLoadState("domcontentloaded");
  if (new URL(page.url()).pathname.startsWith("/auth/two-step")) {
    await expect(page.getByTestId("two-step-secret")).toBeVisible({ timeout: 30_000 });
    const secret = (await page.getByTestId("two-step-secret").textContent())!.trim();
    await page.getByLabel("Code à 6 chiffres").fill(totpCode(secret));
    await page.getByRole("button", { name: "Activer la double authentification" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/two-step"));
  }
}

/** The menu's link to `href` (the sidebar first; the first visible one). */
const visibleLink = (page: Page, href: string) =>
  page.locator(`aside a[href="${href}"]`).filter({ visible: true }).or(page.locator(`header a[href="${href}"], nav a[href="${href}"]`).filter({ visible: true })).first();

// ─── Pages ──────────────────────────────────────────────────────────────────

type Target = { name: string; path: string; ready: string[]; as: "anon" | "owner" | "team" };
const targets = (): Target[] => [
  { name: "Sign-in", path: "/login", ready: ['input[type="email"]'], as: "anon" },
  { name: "Member home", path: "/", ready: ["main h1"], as: "owner" },
  { name: "New chat", path: "/chat", ready: ["main textarea"], as: "owner" },
  { name: "Conversation (30 messages)", path: `/chat/${ids.conv30}`, ready: ["main textarea", "main article"], as: "owner" },
  { name: "Conversation (600 messages)", path: `/chat/${ids.conv600}`, ready: ["main textarea", "main article"], as: "owner" },
  { name: "Conscience", path: "/memory", ready: ["main h1"], as: "owner" },
  { name: "Clients", path: "/clients", ready: ["main h1"], as: "owner" },
  { name: "Applis", path: "/apps", ready: ["main h1"], as: "owner" },
  { name: "Plugins", path: "/integrations", ready: ["main h1"], as: "owner" },
  { name: "Workflows home", path: "/workflows", ready: ["main [data-testid^='template-']"], as: "owner" },
  { name: "Workflow editor (template)", path: `/workflows/${ids.wfTemplate}`, ready: ["[data-testid='node-trigger.manual']"], as: "owner" },
  { name: "Workflow editor (50 steps)", path: `/workflows/${ids.wf50}`, ready: ["[data-testid='node-trigger.manual']"], as: "owner" },
  { name: "Admin overview", path: "/admin", ready: ["main h1"], as: "owner" },
  { name: "Admin usage", path: "/admin/usage", ready: ["main h1"], as: "owner" },
  { name: "Console home", path: "/platform", ready: ["main h1"], as: "team" },
  { name: "Console companies", path: "/platform/companies", ready: ["main tr td"], as: "team" },
  { name: "Studio overview", path: "/studio", ready: ["main h1"], as: "team" },
];

/** A conversation started in the app (first message and its simulated answer); returns its id. */
async function startConversation(page: Page, text: string) {
  await page.goto("/chat");
  await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill(text);
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(page.locator('article[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  return page.url().split("/chat/")[1].split(/[?#]/)[0];
}

/** `count` more messages: questions and answers like real work (lists, a table, code), as in e2e/perf.spec.ts. */
function seedMessages(conversation: string, companyId: string, ownerId: string, count: number) {
  const i = 7;
  const answer = `## Point ${i}\n\nVoici une synthèse du sujet **${i}** avec les éléments utiles :\n\n- premier élément à retenir pour le dossier ${i}\n- deuxième élément, avec un [lien](https://example.com/${i})\n- troisième élément\n\n| Poste | Montant |\n|---|---|\n| Licence | ${i * 10} € |\n| Support | ${i * 3} € |\n\n\`\`\`ts\nconst total = ${i * 13};\n\`\`\`\n\nEn résumé, la proposition ${i} reste cohérente avec le budget.`;
  return db(
    `insert into public.messages (conversation_id, company_id, seq, author_type, author_id, content, status, provider, model_id, model_label, created_at)
     select $1, $2, 10 + g, case when g % 2 = 0 then 'user' else 'assistant' end, case when g % 2 = 0 then $3::uuid else null end,
       case when g % 2 = 0 then 'Peux-tu détailler le point ' || g || ' ?' else $4 end, 'complete',
       case when g % 2 = 0 then null else 'openai'::public.ai_provider end, case when g % 2 = 0 then null else 'gpt-test' end, case when g % 2 = 0 then null else 'ChatGPT' end,
       now() - interval '1 day' + g * interval '1 minute'
     from generate_series(1, $5::int) g`,
    [conversation, companyId, ownerId, answer, count],
  );
}

/** One cold load: HTTP cache cleared, then the page until its content is there and the network is quiet. */
async function coldLoad(tab: Tab, target: Target, profile: Profile) {
  const { page, cdp } = tab;
  await cdp.send("Network.clearBrowserCache");
  await page.goto(target.path, { waitUntil: "commit", timeout: 120_000 });
  const ready = await (
    await page.waitForFunction(
      ([path, sel]) => {
        const p = (window as unknown as W).__p;
        return p && p.isReady(path, sel) ? performance.now() : 0;
      },
      [target.path.split("?")[0], target.ready] as const,
      { polling: "raf", timeout: 120_000 },
    )
  ).jsonValue();
  await tab.quiet(500, profile === "lowend" ? 60_000 : 20_000);
  await page.waitForTimeout(1000);
  const m = await page.evaluate(() => {
    const p = (window as unknown as W).__p;
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const res = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const js = res.filter((r) => /\.js$/.test(new URL(r.name).pathname));
    const css = res.filter((r) => /\.css$/.test(new URL(r.name).pathname));
    const tasks = p.longTasks;
    return {
      ttfbMs: nav.responseStart,
      fcpMs: p.fcp,
      lcpMs: p.lcp,
      lcpEl: p.lcpEl,
      cls: Math.round(p.cls * 10000) / 10000,
      tbtMs: tasks.filter(([s]) => s >= p.fcp).reduce((sum, [, d]) => sum + Math.max(0, d - 50), 0),
      longTasksMs: tasks.reduce((sum, [, d]) => sum + d, 0),
      longestTaskMs: Math.max(0, ...tasks.map(([, d]) => d)),
      domContentLoadedMs: nav.domContentLoadedEventEnd,
      loadMs: nav.loadEventEnd,
      htmlKb: nav.transferSize / 1024,
      htmlDecodedKb: nav.decodedBodySize / 1024,
      jsTransferKb: js.reduce((s, r) => s + r.transferSize, 0) / 1024,
      jsDecodedKb: js.reduce((s, r) => s + r.decodedBodySize, 0) / 1024,
      jsFiles: js.length,
      cssDecodedKb: css.reduce((s, r) => s + r.decodedBodySize, 0) / 1024,
      requests: res.length + 1,
      supabaseRequests: res.filter((r) => r.name.includes(":54321")).length,
      domNodes: document.getElementsByTagName("*").length,
      longFrames: p.loafs.length,
      longFramesBlockingMs: p.loafs.reduce((sum, l) => sum + l[2], 0),
      longFrameScripts: p.loafs.map((l) => `${Math.round(l[1])}ms: ${l[3]}`).slice(0, 6),
      jsList: js.map((r) => `${new URL(r.name).pathname.split("/").pop()}:${Math.round(r.decodedBodySize / 1024)}`),
    };
  });
  return { readyMs: ready, ...m };
}

/** One client-side navigation by a sidebar link: click → content visible, → network quiet; full reload or not. */
async function navigate(tab: Tab, link: Locator, path: string, ready: string[], profile: Profile) {
  const { page } = tab;
  const marker = await P(page);
  await page.evaluate(([p, s]) => (window as unknown as W).__p.watchNav(p, s), [path, ready] as const);
  const navCountBefore = await page.evaluate(() => performance.getEntriesByType("navigation").length + ":" + performance.timeOrigin);
  await link.click({ timeout: 30_000 });
  const r = (await (
    await page.waitForFunction(
      ([m, p, s]) => {
        const api = (window as unknown as W).__p;
        if (!api) return null;
        if (api.marker !== m) return api.isReady(p, s) ? { click: 0, visible: performance.now(), sawSkeleton: false, reload: true } : null;
        return api.navResult ? { ...api.navResult, reload: false } : null;
      },
      [marker, path, ready] as const,
      { polling: "raf", timeout: 120_000 },
    )
  ).jsonValue()) as { click: number; visible: number; sawSkeleton: boolean; reload: boolean };
  await tab.quiet(500, profile === "lowend" ? 60_000 : 20_000);
  const after = await page.evaluate(
    ([click, p]) => {
      const res = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter((x) => x.startTime >= click);
      // The page's server payload (React Server Components): when its first byte came, when it ended.
      const rsc = res.filter((x) => x.name.includes("_rsc=") && x.initiatorType === "fetch").sort((a, b) => b.responseEnd - b.startTime - (a.responseEnd - a.startTime))[0];
      // The new page's own payload (its address), its size on the wire and once unzipped.
      const own = res.find((x) => x.name.includes("_rsc=") && x.initiatorType === "fetch" && new URL(x.name).pathname === p);
      return {
        rscFirstByteMs: rsc ? rsc.responseStart - click : NaN,
        rscEndMs: rsc ? rsc.responseEnd - click : NaN,
        rscKb: own ? own.transferSize / 1024 : NaN,
        rscDecodedKb: own ? own.decodedBodySize / 1024 : NaN,
        lastResponseEnd: Math.max(0, ...res.map((x) => x.responseEnd)),
        requests: res.length,
        jsKb: res.filter((x) => /\.js$/.test(new URL(x.name).pathname)).reduce((s, x) => s + x.transferSize, 0) / 1024,
        nav: performance.getEntriesByType("navigation").length + ":" + performance.timeOrigin,
      };
    },
    [r.click, path] as const,
  );
  if (process.env.PERF_DEBUG) console.log("nav", path, Math.round(r.visible), Math.round(after.lastResponseEnd - r.click), r.reload, [...tab.net.longLived].join(" "));
  return {
    visibleMs: r.visible,
    rscFirstByteMs: after.rscFirstByteMs,
    rscEndMs: after.rscEndMs,
    rscKb: after.rscKb,
    rscDecodedKb: after.rscDecodedKb,
    networkQuietMs: r.reload ? NaN : Math.max(r.visible, after.lastResponseEnd - r.click),
    requests: after.requests,
    jsKb: after.jsKb,
    fullReload: r.reload || after.nav !== navCountBefore ? 1 : 0,
    skeletonShown: r.sawSkeleton ? 1 : 0,
  };
}

/** Five answers streamed in the open conversation: first token, rendering, frames, main thread, DOM mutations, heap. */
async function streamAnswers(tab: Tab) {
  const { page, cdp } = tab;
  const heapBefore = await heap(cdp);
  const prompt =
    "Peux-tu me préparer une synthèse détaillée du projet de refonte du site, avec le calendrier, les risques principaux, les décisions déjà prises et les prochaines étapes pour l'équipe commerciale et l'équipe technique ? Reste concret et propose un plan d'action sur trois mois. [[email]]";
  const samples: Record<string, unknown>[] = [];
  for (let i = 0; i < RUNS; i++) {
    await page.getByRole("textbox", { name: "Écrivez votre message…" }).fill(prompt);
    const mark = await page.evaluate(() => {
      const p = (window as unknown as W).__p;
      p.watchStream();
      p.startMutations();
      p.startFrames();
      return { t: p.longTasks.length, l: p.loafs.length };
    });
    const before = await mainThread(cdp);
    await page.getByRole("button", { name: "Envoyer" }).click();
    await page.waitForFunction(() => ((window as unknown as W).__p.stream?.end ?? 0) > 0, undefined, { polling: 100, timeout: 120_000 });
    // Main thread over the answer (click → last token on screen, about; the CDP calls add a few ms).
    const busy = busyBetween(before, await mainThread(cdp));
    await page.waitForTimeout(300);
    samples.push({
      ...busy,
      ...(await page.evaluate((m) => {
        const p = (window as unknown as W).__p;
        const s = p.stream!;
        const frames = p.stopFrames();
        const mutations = p.stopMutations();
        const tasks = p.longTasks.slice(m.t).filter(([start, d]) => start + d >= s.click && start <= s.end + 300);
        const loafs = p.loafs.slice(m.l).filter(([start, d]) => start + d >= s.click && start <= s.end + 300);
        const streamMs = Math.max(1, s.lastChange - s.first);
        const pct = (xs: number[], limit: number) => (xs.length ? (xs.filter((x) => x > limit).length / xs.length) * 100 : 0);
        return {
          firstTokenMs: s.first - s.click,
          streamMs,
          chars: s.len,
          charsPerSecond: (s.len / streamMs) * 1000,
          visibleUpdates: s.changes,
          updatesPerSecond: (s.changes / streamMs) * 1000,
          frames: frames.intervals.length,
          missedVsyncPct: pct(frames.intervals, 25),
          workOver8Pct: pct(frames.work, 8.33),
          workOver16Pct: pct(frames.work, 16.7),
          workMaxMs: Math.max(0, ...frames.work),
          startLateOver8Pct: pct(frames.late, 8.33),
          longTasks: tasks.length,
          longTasksMs: tasks.reduce((sum, [, d]) => sum + d, 0),
          longestTaskMs: Math.max(0, ...tasks.map(([, d]) => d)),
          domMutations: mutations,
          longFrames: loafs.length,
          longFramesBlockingMs: loafs.reduce((sum, l) => sum + l[2], 0),
          longFrameScripts: loafs.map((l) => `${Math.round(l[1])}ms: ${l[3]}`).join(" | "),
        };
      }, mark)),
    });
    await page.waitForTimeout(500);
  }
  const heapAfter = await heap(cdp);
  return { samples, heapBefore, heapAfter };
}

// ─── Setup ──────────────────────────────────────────────────────────────────

test.beforeAll(() => {
  const cpus = os.cpus();
  results.conditions = {
    label: LABEL,
    date: new Date().toISOString(),
    commit: (() => {
      try {
        return execSync("git rev-parse --short HEAD").toString().trim();
      } catch {
        return "unknown";
      }
    })(),
    // The build measured (the server serves .next, which may be older than HEAD): its id and time.
    build: (() => {
      try {
        return { id: fs.readFileSync(".next/BUILD_ID", "utf8").trim(), at: fs.statSync(".next/BUILD_ID").mtime.toISOString() };
      } catch {
        return null;
      }
    })(),
    base: BASE,
    runs: RUNS,
    profiles: PROFILES,
    cpuCount: cpus.length,
    cpuModel: cpus[0]?.model,
    memoryGb: Math.round(os.totalmem() / 1024 ** 3),
    viewport: VIEWPORT,
    lowend: { cpuSlowdown: CPU_SLOWDOWN, network: FAST_3G },
  };
});
test.afterAll(async () => {
  save();
  // Our team's access was only for this run.
  await db("delete from public.platform_admins where user_id in (select id from auth.users where email = $1)", [reusedTeam ?? teamEmail]).catch(() => undefined);
});

test("data: an owner with conversations of 30 and 600 messages, clients, workflows; a team account", async ({ browser }) => {
  test.setTimeout(240_000);
  meta("setup:start");
  // PERF_REUSE_STATE=<dir>: the accounts and data of an earlier run with PERF_STATE_DIR=<dir> (to debug one part).
  if (process.env.PERF_REUSE_STATE) {
    const dir = process.env.PERF_REUSE_STATE;
    ownerState = JSON.parse(fs.readFileSync(`${dir}/owner.json`, "utf8"));
    teamState = JSON.parse(fs.readFileSync(`${dir}/team.json`, "utf8"));
    const saved = JSON.parse(fs.readFileSync(`${dir}/ids.json`, "utf8")) as typeof ids & { team: string };
    Object.assign(ids, saved);
    reusedTeam = saved.team;
    // The run that made it took our team's access back at its end: given again for this run.
    await db("insert into public.platform_admins (user_id) select id from auth.users where email = $1 on conflict do nothing", [saved.team]);
    // Fresh conversations of 30 messages (the earlier run's streaming may have added answers to its own).
    const reuse = await newContext(browser, ownerState);
    const page = await reuse.newPage();
    const [owner] = await db<{ owner_id: string }>("select owner_id from public.conversations where id = $1", [ids.conv600]);
    ids.conv30 = await startConversation(page, "Préparons le lancement");
    ids.convStream = await startConversation(page, "Faisons le point");
    await seedMessages(ids.conv30, ids.companyId, owner.owner_id, 28);
    await seedMessages(ids.convStream, ids.companyId, owner.owner_id, 28);
    await reuse.close();
    return;
  }
  await db("update public.platform_settings set open_signup = true where id and not open_signup");
  const signContext = await browser.newContext({ baseURL: BASE, locale: "fr-FR", viewport: VIEWPORT });
  const page = await signContext.newPage();
  if (process.env.PERF_DEBUG) {
    // The sign-in's browser messages, failed requests and error responses (to debug the setup).
    page.on("console", (m) => console.log("[console]", m.type(), m.text().slice(0, 300)));
    page.on("requestfailed", (r) => console.log("[failed]", r.url().slice(0, 200), r.failure()?.errorText));
    page.on("response", (r) => void (r.status() >= 400 && console.log("[http]", r.status(), r.url().slice(0, 200))));
  }
  await signInAs(page, ownerEmail);
  await page.goto("/onboarding");
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill(`Perf baseline ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await expect(page.getByRole("heading", { name: "Créez votre avatar" })).toBeVisible();
  await page.getByRole("button", { name: "Plus tard" }).click();
  const skip = page.getByRole("button", { name: "Passer" }).or(page.getByRole("button", { name: "Continuer" })).first();
  await skip.click();
  await page.waitForURL((url) => url.pathname === "/" || url.pathname === "/chat");

  // Conversations started for real, then filled in the database: 600 and 30 messages, and one of 30 kept
  // for the streaming test (so the answers it adds never change the conversation of 30 measured elsewhere).
  ids.conv600 = await startConversation(page, "Bonjour");
  ids.conv30 = await startConversation(page, "Préparons le lancement");
  ids.convStream = await startConversation(page, "Faisons le point");
  const [conv] = await db<{ company_id: string; owner_id: string }>("select company_id, owner_id from public.conversations where id = $1", [ids.conv600]);
  ids.companyId = conv.company_id;
  const seed = (conversation: string, count: number) => seedMessages(conversation, conv.company_id, conv.owner_id, count);
  await seed(ids.conv600, 598);
  await seed(ids.conv30, 28);
  await seed(ids.convStream, 28);
  // Eight open clients, twenty company memory entries.
  await db(
    `insert into public.clients (company_id, name, sector, created_by)
     select $1, 'Client ' || g || ' — ' || (array['Boulangerie Martin','Atelier Lumen','Cabinet Roy','Garage Petit','Studio Nova','Ferme Dubois','Hôtel Azur','Librairie Sel'])[g], 'Services', $2
     from generate_series(1, 8) g`,
    [conv.company_id, conv.owner_id],
  );
  const [space] = await db<{ id: string }>("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [conv.company_id]);
  ids.companySpace = space.id;
  await db(
    `insert into public.memory_entries (space_id, company_id, title, content, author_id)
     select $1, $2, 'Procédure ' || g, 'Règle interne numéro ' || g || ' : les devis sont envoyés sous 48 heures, relus par un associé.', $3
     from generate_series(1, 20) g`,
    [space.id, conv.company_id, conv.owner_id],
  );
  // A workflow at the limit (50 steps in a chain) and one from a template, created in the app.
  const nodes = [{ id: "n0", type: "trigger.manual", position: { x: 0, y: 0 }, config: {} }];
  const edges: { id: string; source: string; target: string; handle: string }[] = [];
  for (let i = 1; i < 50; i++) {
    nodes.push({ id: `n${i}`, type: i % 3 === 0 ? "ai.summarize" : "logic.set", position: { x: (i % 6) * 260, y: Math.floor(i / 6) * 140 }, config: i % 3 === 0 ? { input: "{{trigger.text}}" } : { name: `v${i}`, value: "x" } });
    edges.push({ id: `e${i}`, source: `n${i - 1}`, target: `n${i}`, handle: "out" });
  }
  const [wf] = await db<{ id: string }>("insert into public.workflows (company_id, owner_id, name, draft) values ($1, $2, 'Grand workflow', $3) returning id", [
    conv.company_id,
    conv.owner_id,
    JSON.stringify({ nodes, edges }),
  ]);
  ids.wf50 = wf.id;
  await page.goto("/workflows");
  await page.getByTestId("template-meeting_minutes").click();
  await page.getByRole("button", { name: "Créer" }).click();
  await expect(page.getByTestId("workflow-editor")).toBeVisible({ timeout: 30_000 });
  ids.wfTemplate = page.url().split("/workflows/")[1].split(/[?#]/)[0];
  ownerState = await signContext.storageState();
  await signContext.clearCookies();

  // Our team: an invitation recorded in the database, granted at the first sign-in (two-step set up then).
  await db("insert into public.platform_admin_invites (email) values ($1) on conflict do nothing", [teamEmail]);
  await signInAs(page, teamEmail);
  await page.goto("/platform");
  await expect(page.getByRole("main").locator("h1")).toBeVisible();
  teamState = await signContext.storageState();
  await signContext.close();
  if (process.env.PERF_STATE_DIR) {
    fs.mkdirSync(process.env.PERF_STATE_DIR, { recursive: true });
    fs.writeFileSync(`${process.env.PERF_STATE_DIR}/owner.json`, JSON.stringify(ownerState));
    fs.writeFileSync(`${process.env.PERF_STATE_DIR}/team.json`, JSON.stringify(teamState));
    fs.writeFileSync(`${process.env.PERF_STATE_DIR}/ids.json`, JSON.stringify({ ...ids, team: teamEmail }));
  }
  const [{ n }] = await db<{ n: string }>("select count(*)::text as n from public.companies");
  results.data = { ...ids, companies: Number(n), owner: ownerEmail, team: teamEmail };
  meta("setup:end");
  save();
});

// ─── Measurements, per profile ──────────────────────────────────────────────

for (const profile of PROFILES) {
  test(`cold loads — ${profile}`, async ({ browser }) => {
    test.setTimeout(profile === "lowend" ? 3_600_000 : 1_200_000);
    meta(`cold:${profile}:start`);
    const contexts = { anon: await newContext(browser), owner: await newContext(browser, ownerState), team: await newContext(browser, teamState) };
    const tabs = { anon: await newPage(contexts.anon, profile), owner: await newPage(contexts.owner, profile), team: await newPage(contexts.team, profile) };
    // A first load per account, not measured (the browser's own start-up, the session's first check).
    for (const k of ["anon", "owner", "team"] as const) await tabs[k].page.goto(k === "anon" ? "/login" : k === "owner" ? "/" : "/platform");
    const out: Record<string, unknown> = {};
    // PERF_ONLY_PAGES="Name,Name": only those pages (to measure one again).
    const only = process.env.PERF_ONLY_PAGES?.split(",").map((x) => x.trim());
    for (const target of targets().filter((t) => !only || only.includes(t.name))) {
      const samples: Record<string, unknown>[] = [];
      for (let i = 0; i < RUNS; i++) samples.push(await coldLoad(tabs[target.as], target, profile));
      out[target.name] = {
        path: target.path,
        lcpElement: samples.map((s) => s.lcpEl),
        jsList: samples[0].jsList,
        longFrameScripts: samples.map((s) => s.longFrameScripts),
        samples: samples.map(({ jsList, longFrameScripts, ...rest }) => (void jsList, void longFrameScripts, rest)),
        summary: summarize(samples),
      };
      console.log(profile, target.name, JSON.stringify(summarize(samples).lcpMs), JSON.stringify(summarize(samples).tbtMs));
      results[`cold:${profile}`] = out;
      save();
    }
    out.strayRequestsToOtherServer = tabs.anon.net.strays + tabs.owner.net.strays + tabs.team.net.strays;
    out.longLivedRequests = [...tabs.anon.net.longLived, ...tabs.owner.net.longLived, ...tabs.team.net.longLived];
    for (const c of Object.values(contexts)) await c.close();
    meta(`cold:${profile}:end`);
    save();
  });

  test(`client-side navigation — ${profile}`, async ({ browser }) => {
    test.setTimeout(profile === "lowend" ? 3_600_000 : 1_200_000);
    meta(`nav:${profile}:start`);
    const owner = await newContext(browser, ownerState);
    const team = await newContext(browser, teamState);
    const tab = await newPage(owner, profile);
    const tteam = await newPage(team, profile);
    // Member app: Home → … → Home, then the same tour again at once (pages seen < 30 s ago are kept by the
    // router, next.config.ts staleTimes), then the admin console. Our console: home → companies → Studio →
    // back (switch) → home, twice.
    const tour = [
      { name: "Home → Conscience", href: "/memory", ready: ["main h1"] },
      { name: "→ Applis", href: "/apps", ready: ["main h1"] },
      { name: "→ Plugins", href: "/integrations", ready: ["main h1"] },
      { name: "→ Workflows", href: "/workflows", ready: ["main [data-testid^='template-']"] },
      { name: "→ Clients", href: "/clients", ready: ["main h1"] },
      { name: "→ New chat", href: "/chat", ready: ["main textarea"] },
      { name: "→ Conversation (30)", href: `/chat/${ids.conv30}`, ready: ["main textarea", "main article"] },
      { name: "→ Conversation (600)", href: `/chat/${ids.conv600}`, ready: ["main textarea", "main article"] },
      { name: "→ Home", href: "/", ready: ["main h1"] },
    ];
    const admin = [
      { name: "Home → Admin overview", href: "/admin", ready: ["main h1"] },
      { name: "→ Admin usage", href: "/admin/usage", ready: ["main h1"] },
    ];
    const consoleTour = [
      { name: "Console home → Companies", href: "/platform/companies", ready: ["main tr td"] },
      { name: "→ Studio overview", href: "/studio", ready: ["main h1"] },
      // The "Workspace | Studio" switch opens the last page seen in our console (here, the companies list).
      { name: "→ Workspace (switch)", href: "/platform/companies", ready: ["main tr td"], title: "Aller dans Workspace (notre console)" },
      { name: "→ Console home", href: "/platform", ready: ["main h1"] },
    ];
    const first: Record<string, Record<string, unknown>[]> = {};
    const revisit: Record<string, Record<string, unknown>[]> = {};
    const push = (into: typeof first, name: string, s: Record<string, unknown>) => (into[name] ??= []).push(s);
    const startAt = async (t: Tab, path: string) => {
      // A full load: the router's cache starts empty.
      await t.page.goto(path);
      await t.page.waitForFunction(() => (window as unknown as W).__p?.isReady(null, ["main h1"]), undefined, { polling: "raf", timeout: 120_000 });
      await t.quiet(500, 60_000);
    };
    for (let i = 0; i < RUNS; i++) {
      await startAt(tab, "/");
      for (const step of tour) push(first, step.name, await navigate(tab, visibleLink(tab.page, step.href), step.href, step.ready, profile));
      for (const step of tour) push(revisit, step.name, await navigate(tab, visibleLink(tab.page, step.href), step.href, step.ready, profile));
      for (const step of admin) push(first, step.name, await navigate(tab, visibleLink(tab.page, step.href), step.href, step.ready, profile));
      await startAt(tteam, "/platform");
      const consoleLink = (step: { href: string; title?: string }) =>
        step.title ? tteam.page.locator(`aside a[title="${step.title}"]`).filter({ visible: true }).first() : visibleLink(tteam.page, step.href);
      for (const step of consoleTour) push(first, step.name, await navigate(tteam, consoleLink(step), step.href, step.ready, profile));
      for (const step of consoleTour) push(revisit, step.name, await navigate(tteam, consoleLink(step), step.href, step.ready, profile));
    }
    results[`nav:${profile}`] = {
      longLivedRequests: [...tab.net.longLived, ...tteam.net.longLived],
      first: Object.fromEntries(Object.entries(first).map(([k, v]) => [k, { samples: v, summary: summarize(v) }])),
      revisit: Object.fromEntries(Object.entries(revisit).map(([k, v]) => [k, { samples: v, summary: summarize(v) }])),
    };
    await owner.close();
    await team.close();
    meta(`nav:${profile}:end`);
    save();
  });

  test(`interactions — ${profile}`, async ({ browser }) => {
    test.setTimeout(profile === "lowend" ? 1_800_000 : 600_000);
    meta(`ix:${profile}:start`);
    const owner = await newContext(browser, ownerState);
    const tab = await newPage(owner, profile);
    const { page } = tab;
    const out: Record<string, unknown> = {};
    const measure = async (name: string, act: () => Promise<void>, undo?: () => Promise<void>) => {
      const samples: Record<string, unknown>[] = [];
      for (let i = 0; i < RUNS; i++) {
        const mark = await page.evaluate(() => {
          const p = (window as unknown as W).__p;
          return { e: p.events.length, i: p.inputs.length, l: p.loafs.length };
        });
        await act();
        await page.waitForTimeout(400);
        samples.push(
          await page.evaluate((m) => {
            const p = (window as unknown as W).__p;
            const ev = p.events.slice(m.e).filter((e) => e[3] > 0);
            const inp = p.inputs.slice(m.i);
            return {
              inpProxyMs: Math.max(0, ...ev.map((e) => e[2])),
              eventsOver16: ev.length,
              nextFrameMs: Math.max(0, ...inp.map((x) => x[2])),
              longFrames: p.loafs.length - m.l,
              longFrameScripts: p.loafs.slice(m.l).map((l) => `${Math.round(l[1])}ms: ${l[3]}`).join(" | "),
            };
          }, mark),
        );
        if (undo) {
          await undo();
          await page.waitForTimeout(300);
        }
      }
      out[name] = { samples, summary: summarize(samples) };
    };
    const open = async (page: Page, trigger: Locator, role: "menu" | "dialog") => {
      await trigger.click();
      await expect(page.getByRole(role).first()).toBeVisible();
    };
    const close = async (page: Page, role: "menu" | "dialog") => {
      await page.keyboard.press("Escape");
      await expect(page.getByRole(role)).toHaveCount(0);
    };

    await page.goto(`/chat/${ids.conv30}`);
    await page.waitForFunction(() => (window as unknown as W).__p?.isReady(null, ["main textarea", "main article"]), undefined, { polling: "raf", timeout: 120_000 });
    await tab.quiet(500, 60_000);
    await page.waitForTimeout(1000);
    await measure(
      "Model picker (open)",
      () => open(page, page.locator('main button[aria-label$="choisir le modèle"]').filter({ visible: true }).first(), "menu"),
      () => close(page, "menu"),
    );
    await measure("“+” menu (open)", () => open(page, page.getByRole("button", { name: "Ajouter des fichiers et plus" }), "menu"), () => close(page, "menu"));
    await measure("Hide modes menu (open)", () => open(page, page.getByRole("button", { name: "Ce que Hide protège" }), "menu"), () => close(page, "menu"));
    await measure(
      "Search dialog (open)",
      () => open(page, page.locator("aside button", { hasText: "Rechercher" }).filter({ visible: true }).first(), "dialog"),
      () => close(page, "dialog"),
    );
    await measure(
      "Sidebar fold",
      async () => {
        await page.getByRole("button", { name: "Réduire le menu" }).click();
        await page.waitForTimeout(400);
      },
      async () => {
        await page.getByRole("button", { name: "Agrandir le menu" }).click();
        await page.waitForTimeout(400);
      },
    );

    // Typing 100 characters in the message box, at a fast typist's pace (40 ms between keys).
    const text = "Bonjour, pouvez-vous préparer un point rapide sur le budget du trimestre et les prochaines étapes ?".padEnd(100, ".");
    const typing: Record<string, unknown>[] = [];
    const box = page.getByRole("textbox", { name: "Écrivez votre message…" });
    for (let i = 0; i < RUNS; i++) {
      await box.click();
      const mark = await page.evaluate(() => {
        const p = (window as unknown as W).__p;
        p.startMutations();
        p.startFrames();
        return { e: p.events.length, i: p.inputs.length, t: p.longTasks.length };
      });
      await page.keyboard.type(text, { delay: 40 });
      await page.waitForTimeout(300);
      typing.push(
        await page.evaluate((m) => {
          const p = (window as unknown as W).__p;
          const mutations = p.stopMutations();
          const frames = p.stopFrames();
          const keys = p.inputs.slice(m.i).filter((x) => x[0] === "keydown").map((x) => x[2]);
          const ev = p.events.slice(m.e).filter((e) => e[3] > 0);
          const sorted = [...keys].sort((a, b) => a - b);
          return {
            keyNextFrameMedianMs: sorted[Math.floor(sorted.length / 2)] ?? 0,
            keyNextFrameP90Ms: sorted[Math.ceil(sorted.length * 0.9) - 1] ?? 0,
            keyNextFrameMaxMs: sorted[sorted.length - 1] ?? 0,
            inpProxyMs: Math.max(0, ...ev.map((e) => e[2])),
            eventsOver16: ev.length,
            domMutations: mutations,
            mutationsPerKey: mutations / Math.max(1, keys.length),
            longTasksMs: p.longTasks.slice(m.t).reduce((s, [, d]) => s + d, 0),
            framesWorkOver8Pct: frames.work.length ? (frames.work.filter((w) => w > 8.33).length / frames.work.length) * 100 : 0,
          };
        }, mark),
      );
      await box.fill("");
      await page.waitForTimeout(300);
    }
    out["Typing 100 characters (message box)"] = { samples: typing, summary: summarize(typing) };

    // Switching a tab in Conscience (company memory: entries ↔ documents).
    await page.goto(`/memory/${ids.companySpace}`);
    await page.waitForFunction(() => (window as unknown as W).__p?.isReady(null, ['[role="tab"]']), undefined, { polling: "raf", timeout: 120_000 });
    await tab.quiet(500, 60_000);
    await measure(
      "Conscience tab switch",
      async () => {
        await page.getByRole("tab", { name: /Documents/ }).click();
        await expect(page.getByRole("tab", { name: /Documents/ })).toHaveAttribute("aria-selected", "true");
      },
      async () => {
        await page.getByRole("tab", { name: /Entrées/ }).click();
        await expect(page.getByRole("tab", { name: /Entrées/ })).toHaveAttribute("aria-selected", "true");
      },
    );

    // Toggling the theme (Settings → Appearance), and the time until the server has saved it.
    await page.goto("/profile");
    await page.waitForFunction(() => (window as unknown as W).__p?.isReady(null, ['[role="radio"]']), undefined, { polling: "raf", timeout: 120_000 });
    await tab.quiet(500, 60_000);
    const themeQuiet: number[] = [];
    await measure(
      "Theme toggle (Sombre)",
      async () => {
        const t0 = Date.now();
        await page.getByRole("radio", { name: "Sombre", exact: true }).click();
        await expect(page.locator("html")).toHaveAttribute("data-scheme", "dark");
        await tab.quiet(300, 60_000);
        themeQuiet.push(Date.now() - t0 - 300);
      },
      async () => {
        await page.getByRole("radio", { name: "Clair", exact: true }).click();
        await expect(page.locator("html")).toHaveAttribute("data-scheme", "light");
        await tab.quiet(300, 60_000);
      },
    );
    (out["Theme toggle (Sombre)"] as Record<string, unknown>).serverSavedMs = summary(themeQuiet);
    await page.getByRole("radio", { name: "Système", exact: true }).click();
    await tab.quiet(300, 60_000);
    results[`ix:${profile}`] = out;
    await owner.close();
    meta(`ix:${profile}:end`);
    save();
  });

  test(`streaming an answer — ${profile}`, async ({ browser }) => {
    test.setTimeout(profile === "lowend" ? 1_800_000 : 600_000);
    meta(`stream:${profile}:start`);
    const owner = await newContext(browser, ownerState);
    const tab = await newPage(owner, profile);
    const { page } = tab;
    await page.goto(`/chat/${ids.convStream}`);
    await page.waitForFunction(() => (window as unknown as W).__p?.isReady(null, ["main textarea", "main article"]), undefined, { polling: "raf", timeout: 120_000 });
    await tab.quiet(500, 60_000);
    await page.waitForTimeout(1000);
    const { samples, heapBefore, heapAfter } = await streamAnswers(tab);
    results[`stream:${profile}`] = { samples, summary: summarize(samples), heapBefore, heapAfter };
    await owner.close();
    meta(`stream:${profile}:end`);
    save();
  });

  test(`frame budget during animations — ${profile}`, async ({ browser }) => {
    test.setTimeout(profile === "lowend" ? 1_800_000 : 600_000);
    meta(`frames:${profile}:start`);
    const owner = await newContext(browser, ownerState);
    const team = await newContext(browser, teamState);
    const tab = await newPage(owner, profile);
    const tteam = await newPage(team, profile);
    const out: Record<string, unknown> = {};
    const sample = async (page: Page, name: string, act: () => Promise<void>) => {
      const samples: Record<string, unknown>[] = [];
      for (let i = 0; i < RUNS; i++) {
        const cdp = page === tab.page ? tab.cdp : tteam.cdp;
        const before = await mainThread(cdp);
        await page.evaluate(() => (window as unknown as W).__p.startFrames());
        await act();
        const frames = await page.evaluate(() => (window as unknown as W).__p.stopFrames());
        samples.push(frameStats(frames, busyBetween(before, await mainThread(cdp))));
      }
      out[name] = { samples, summary: summarize(samples) };
    };
    const { page } = tab;
    await page.goto(`/chat/${ids.conv30}`);
    await page.waitForFunction(() => (window as unknown as W).__p?.isReady(null, ["main textarea", "main article"]), undefined, { polling: "raf", timeout: 120_000 });
    await tab.quiet(500, 60_000);
    await page.waitForTimeout(1000);
    await sample(page, "Idle conversation (1 s, reference)", () => page.waitForTimeout(1000));
    let folded = false;
    await sample(page, "Sidebar fold / unfold (600 ms each)", async () => {
      await page.getByRole("button", { name: folded ? "Agrandir le menu" : "Réduire le menu" }).click();
      folded = !folded;
      await page.waitForTimeout(600);
    });
    if (folded) await page.getByRole("button", { name: "Agrandir le menu" }).click();

    // A page's entrance (member home: motion-stagger), reached from the sidebar.
    await page.goto("/memory");
    await page.waitForFunction(() => (window as unknown as W).__p?.isReady(null, ["main h1"]), undefined, { polling: "raf", timeout: 120_000 });
    await tab.quiet(500, 60_000);
    await sample(page, "Page entrance: Conscience → Home (click to content + 600 ms)", async () => {
      await visibleLink(page, "/").click();
      await page.waitForFunction(() => (window as unknown as W).__p.isReady("/", ["main h1", "main .motion-stagger"]), undefined, { polling: "raf", timeout: 120_000 });
      await page.waitForTimeout(600);
      await page.evaluate(() => (window as unknown as W).__p.stopFrames());
      await visibleLink(page, "/memory").click();
      await page.waitForFunction(() => (window as unknown as W).__p.isReady("/memory", ["main h1"]), undefined, { polling: "raf", timeout: 120_000 });
      await tab.quiet(300, 60_000);
      // The frames of the way back are not counted: sampling restarts for the next run.
    });

    // The workflow canvas with 50 steps: a pan (drag) and zooms (wheel).
    await page.goto(`/workflows/${ids.wf50}`);
    await page.waitForFunction(() => (window as unknown as W).__p?.isReady(null, ["[data-testid='node-trigger.manual']"]), undefined, { polling: "raf", timeout: 120_000 });
    await tab.quiet(500, 60_000);
    await page.waitForTimeout(800);
    const pane = await page.locator(".react-flow__pane").first().boundingBox();
    await sample(page, "Workflow canvas, 50 steps: pan 320 px + 12 wheel zooms", async () => {
      const x = pane!.x + pane!.width * 0.6;
      const y = pane!.y + pane!.height * 0.5;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 320, y - 80, { steps: 40 });
      await page.mouse.up();
      for (let i = 0; i < 12; i++) {
        await page.mouse.wheel(0, i < 6 ? -120 : 120);
        await page.waitForTimeout(35);
      }
      await page.waitForTimeout(300);
    });

    // AnimatedNumber rolling to a new value (our console → Motion, the live reference).
    await tteam.page.goto("/platform/motion");
    await tteam.page.waitForFunction(() => (window as unknown as W).__p?.isReady(null, ["main h1"]), undefined, { polling: "raf", timeout: 120_000 });
    await tteam.quiet(500, 60_000);
    const more = tteam.page.getByRole("button", { name: "Plus · Nombre" });
    await more.scrollIntoViewIfNeeded();
    await tteam.page.waitForTimeout(500);
    await sample(tteam.page, "AnimatedNumber change (click + 900 ms)", async () => {
      await more.click();
      await tteam.page.waitForTimeout(900);
    });
    results[`frames:${profile}`] = out;
    await owner.close();
    await team.close();
    meta(`frames:${profile}:end`);
    save();
  });
}

test("streaming: the same answer in a new chat, and in the conversation of 600 messages (desktop)", async ({ browser }) => {
  test.setTimeout(600_000);
  meta("stream-scaling:start");
  const owner = await newContext(browser, ownerState);
  const out: Record<string, unknown> = {};
  for (const [name, path, ready] of [
    ["Conversation of 600 messages (40 shown)", `/chat/${ids.conv600}`, ["main textarea", "main article"]],
    ["New chat (no history)", "/chat", ["main textarea"]],
  ] as const) {
    const tab = await newPage(owner, "desktop");
    await tab.page.goto(path);
    await tab.page.waitForFunction((sel) => (window as unknown as W).__p?.isReady(null, [...sel]), ready, { polling: "raf", timeout: 120_000 });
    await tab.quiet(500, 60_000);
    await tab.page.waitForTimeout(1000);
    const { samples, heapBefore, heapAfter } = await streamAnswers(tab);
    out[name] = { samples, summary: summarize(samples), heapBefore, heapAfter };
    await tab.page.close();
  }
  results["stream-scaling:desktop"] = out;
  await owner.close();
  meta("stream-scaling:end");
  save();
});

test("LCP and the page entrance: the same cold loads with reduced motion (desktop)", async ({ browser }) => {
  test.setTimeout(600_000);
  meta("lcp-motion:start");
  // With prefers-reduced-motion the entrances (opacity 0 → 1, docs/MOTION.md) do not play: the gap to the
  // normal loads is what the entrance costs the Largest Contentful Paint.
  const out: Record<string, unknown> = {};
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    const owner = await browser.newContext({ baseURL: BASE, locale: "fr-FR", viewport: VIEWPORT, storageState: ownerState, reducedMotion });
    await owner.addInitScript({ content: INIT });
    const tab = await newPage(owner, "desktop");
    await tab.page.goto("/");
    for (const target of targets().filter((t) => ["Member home", "Conscience", "Applis", "Clients", "Admin overview"].includes(t.name))) {
      const samples: Record<string, unknown>[] = [];
      for (let i = 0; i < RUNS; i++) {
        const { jsList, longFrameScripts, ...rest } = await coldLoad(tab, target, "desktop");
        void jsList;
        void longFrameScripts;
        samples.push(rest);
      }
      out[`${target.name} — ${reducedMotion}`] = { lcpElement: samples.map((x) => x.lcpEl), summary: summarize(samples) };
    }
    await owner.close();
  }
  results["lcp-motion:desktop"] = out;
  meta("lcp-motion:end");
  save();
});

test("memory: heap after 10 and 20 pages opened from the sidebar (desktop)", async ({ browser }) => {
  test.setTimeout(600_000);
  meta("memory:start");
  const owner = await newContext(browser, ownerState);
  const tab = await newPage(owner, "desktop");
  const { page, cdp } = tab;
  const steps = [
    { href: "/memory", ready: ["main h1"] },
    { href: "/apps", ready: ["main h1"] },
    { href: "/integrations", ready: ["main h1"] },
    { href: "/workflows", ready: ["main [data-testid^='template-']"] },
    { href: "/clients", ready: ["main h1"] },
    { href: "/chat", ready: ["main textarea"] },
    { href: `/chat/${ids.conv30}`, ready: ["main textarea", "main article"] },
    { href: `/chat/${ids.conv600}`, ready: ["main textarea", "main article"] },
    { href: "/", ready: ["main h1"] },
    { href: "/memory", ready: ["main h1"] },
  ];
  await page.goto("/");
  await page.waitForFunction(() => (window as unknown as W).__p?.isReady(null, ["main h1"]), undefined, { polling: "raf", timeout: 120_000 });
  await tab.quiet(500, 60_000);
  const points: Record<string, unknown>[] = [{ after: "home loaded", ...(await heap(cdp)) }];
  for (let round = 1; round <= 3; round++) {
    for (const s of steps) await navigate(tab, visibleLink(page, s.href), s.href, s.ready, "desktop");
    await page.waitForTimeout(1000);
    points.push({ after: `${round * 10} pages`, ...(await heap(cdp)) });
  }
  results.memory = points;
  await owner.close();
  meta("memory:end");
  save();
});

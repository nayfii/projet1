import { readFileSync } from "node:fs";
import { test, type Page } from "@playwright/test";
import { signIn, skipAvatarStep } from "./helpers";
import { db, seedBusyDay } from "./home-seed";

/**
 * The home page's measure (Mission 26, docs/PERFORMANCE_BASELINE.md §7.13), run on demand: HOME_PERF=1.
 * A fresh owner with a busy day (clients, meetings and their actions, a workflow waiting and one failed, a
 * connection expired, a confirmation card, tasks and deadlines in memory, documents that failed, conversations),
 * seeded in the database, then:
 * - the server: GET / with the owner's cookies, time to first byte and to the last byte (every streamed
 *   section done), HOME_PERF_RUNS times after 3 warm-ups;
 * - the browser: cold loads (cache off): TTFB, FCP, LCP (and its element), CLS, JavaScript and HTML transferred.
 * The 1-minute load average is printed beside each block (the machine is shared).
 */
test.skip(!process.env.HOME_PERF, "home page measure, run on demand (HOME_PERF=1)");
test.describe.configure({ mode: "serial" });

const RUNS = Number(process.env.HOME_PERF_RUNS ?? 15);
const BASE = (process.env.E2E_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const run = Date.now().toString(36);
const email = `homeperf-${run}@demo.local`;
let page: Page;

const load = () => readFileSync("/proc/loadavg", "utf8").split(" ")[0];
const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)];
  return { n: s.length, median: Math.round(at(0.5) * 10) / 10, p90: Math.round(at(0.9) * 10) / 10, min: Math.round(s[0] * 10) / 10 };
};

test("measure the home page (server and cold loads)", async ({ browser }) => {
  test.setTimeout(20 * 60_000);
  const context = await browser.newContext({ locale: "fr-FR", viewport: { width: 1440, height: 900 } });
  page = await context.newPage();
  await signIn(page, email);
  await page.getByLabel("Votre nom").fill("Claire Martin");
  await page.getByLabel("Nom de l'entreprise").fill(`Accueil ${run}`);
  await page.getByRole("button", { name: "Créer l'espace" }).click();
  await skipAvatarStep(page);
  await page.getByRole("button", { name: "Passer" }).click();
  const [{ user_id: ownerId, company_id: companyId }] = await db<{ user_id: string; company_id: string }>(
    "select m.user_id, m.company_id from public.company_members m join auth.users u on u.id = m.user_id where u.email = $1",
    [email],
  );
  await seedBusyDay(ownerId, companyId);

  // The server alone: the owner's cookies, no browser.
  const cookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const fetchHome = async () => {
    const t0 = performance.now();
    const response = await fetch(`${BASE}/`, { headers: { cookie, "accept-encoding": "gzip" }, redirect: "manual" });
    const reader = response.body!.getReader();
    let first = 0;
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (!first) first = performance.now() - t0;
      if (done) break;
      bytes += value.byteLength;
    }
    if (response.status !== 200) throw new Error(`GET / answered ${response.status}`);
    return { ttfb: first, total: performance.now() - t0, kb: bytes / 1024 };
  };
  for (let i = 0; i < 3; i++) await fetchHome();
  const loadServer = load();
  const server: { ttfb: number; total: number; kb: number }[] = [];
  for (let i = 0; i < RUNS; i++) server.push(await fetchHome());
  console.log(`HOME server (load ${loadServer}): ttfb ${JSON.stringify(stats(server.map((s) => s.ttfb)))} total ${JSON.stringify(stats(server.map((s) => s.total)))} body ${JSON.stringify(stats(server.map((s) => s.kb)))} KB (decoded)`);

  // Cold loads in the browser.
  await page.addInitScript(() => {
    const w = window as unknown as { __h: { lcp: number; lcpEl: string; cls: number; fcp: number } };
    w.__h = { lcp: 0, lcpEl: "", cls: 0, fcp: 0 };
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & { element?: Element })[]) {
        w.__h.lcp = e.startTime;
        w.__h.lcpEl = e.element ? `${e.element.tagName.toLowerCase()} ${(e.element.textContent ?? "").trim().slice(0, 40)}` : "";
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!e.hadRecentInput) w.__h.cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (e.name === "first-contentful-paint") w.__h.fcp = e.startTime;
    }).observe({ type: "paint", buffered: true });
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await page.goto("/");
  const loadBrowser = load();
  const cold: { ttfb: number; end: number; fcp: number; lcp: number; lcpEl: string; cls: number; jsKb: number; htmlKb: number }[] = [];
  for (let i = 0; i < Math.min(RUNS, 7); i++) {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    cold.push(
      await page.evaluate(() => {
        const h = (window as unknown as { __h: { lcp: number; lcpEl: string; cls: number; fcp: number } }).__h;
        const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
        const js = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter((r) => /\.js$/.test(new URL(r.name).pathname));
        return { ttfb: nav.responseStart, end: nav.responseEnd, fcp: h.fcp, lcp: h.lcp, lcpEl: h.lcpEl, cls: h.cls, jsKb: js.reduce((s, r) => s + r.transferSize, 0) / 1024, htmlKb: nav.transferSize / 1024 };
      }),
    );
  }
  const pick = (k: keyof (typeof cold)[number]) => stats(cold.map((c) => Number(c[k])));
  console.log(`HOME cold (load ${loadBrowser}): ttfb ${JSON.stringify(pick("ttfb"))} docEnd ${JSON.stringify(pick("end"))} fcp ${JSON.stringify(pick("fcp"))} lcp ${JSON.stringify(pick("lcp"))} cls ${JSON.stringify(pick("cls"))} js ${JSON.stringify(pick("jsKb"))} KB html ${JSON.stringify(pick("htmlKb"))} KB`);
  console.log(`HOME lcp elements: ${JSON.stringify([...new Set(cold.map((c) => c.lcpEl))])}`);
  await context.close();
});

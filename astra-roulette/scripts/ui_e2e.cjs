// End-to-end check of the UI in Chromium: capture stream -> crop -> JPEG -> loopback WebSocket ->
// engine -> dashboard, sandbox lock and result comparison, then every other tab.
//
// LIMIT: in this headless Linux container Chromium cannot open an OS screen-capture source
// ("NotReadableError: Could not start video source"), so getDisplayMedia is replaced by a canvas
// stream that plays the dataset frames at their native rate. Everything after the MediaStream is
// the real code path; the operating-system picker and capture itself are NOT exercised here.
//   node scripts/ui_e2e.cjs <INPUT.mp4> <OUTPUT.mp4> <shots-dir>
const { chromium } = require("playwright");
const { execSync } = require("child_process");
const fs = require("fs");

(async () => {
  const [inp, outp, shots] = process.argv.slice(2);
  fs.rmSync(`${shots}/frames`, { recursive: true, force: true });
  fs.mkdirSync(`${shots}/frames`, { recursive: true });
  for (const [i, f] of [inp, outp].entries())
    execSync(`ffmpeg -y -loglevel error -i ${f} -vf scale=1280:720 -q:v 4 ${shots}/frames/${i}_%04d.jpg`);
  const files = fs.readdirSync(`${shots}/frames`).sort();
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const page = await (await browser.newContext({ viewport: { width: 960, height: 1080 }, deviceScaleFactor: 2 })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route("**/e2e-frames/*", (r) => r.fulfill({ path: `${shots}/frames/${r.request().url().split("/").pop()}`, contentType: "image/jpeg" }));
  await page.addInitScript((names) => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = document.createElement("canvas");
      c.width = 1280; c.height = 720;
      const g = c.getContext("2d");
      const imgs = await Promise.all(names.map((n) => new Promise((ok) => { const im = new Image(); im.onload = () => ok(im); im.src = "/e2e-frames/" + n; })));
      g.drawImage(imgs[0], 0, 0);
      window.__play = () => {
        const t0 = performance.now();
        const tick = () => {
          const i = Math.floor((performance.now() - t0) / (1000 / 30));  // container rate of the dataset
          g.drawImage(imgs[Math.min(i, imgs.length - 1)], 0, 0);
          if (i < imgs.length + 60) requestAnimationFrame(tick); else window.__done = true;
        };
        tick();
      };
      return c.captureStream(30);
    };
  }, files);
  await page.goto("http://127.0.0.1:8765/");
  await page.waitForTimeout(800);
  await page.getByText("Choisir la source").click();
  await page.waitForTimeout(2500);
  await page.getByText("Start Live Analysis").click({ timeout: 8000 }).catch((e) => errors.push("start: " + e.message.split("\n")[0]));
  await page.waitForTimeout(600);
  await page.evaluate(() => window.__play());
  const seen = new Set();
  for (let i = 0; i < 80; i++) {
    await page.waitForTimeout(250);
    const badge = await page.locator(".badge.phase").first().innerText().catch(() => "");
    if (badge) seen.add(badge);
    if (i === 8) await page.screenshot({ path: `${shots}/3_live.png` });
    if (await page.evaluate(() => window.__done === true)) break;
  }
  await page.screenshot({ path: `${shots}/4_live_end.png`, fullPage: true });
  fs.writeFileSync(`${shots}/end.txt`, await page.locator("body").innerText());
  for (const tab of ["Sandbox", "Performance", "Training Center", "Astra Training", "Research"]) {
    await page.getByRole("button", { name: new RegExp("^" + tab, "i") }).first().click().catch((e) => errors.push(tab + ": " + e.message.split("\n")[0]));
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${shots}/5_${tab.replace(" ", "_")}.png`, fullPage: true });
  }
  const trials = await page.evaluate(() => fetch("/api/sandbox/trials?limit=3").then((r) => r.json()));
  console.log(JSON.stringify({ phases_seen: [...seen], errors, last_trial: trials.trials[0] ?? null }, null, 1));
  await browser.close();
})();

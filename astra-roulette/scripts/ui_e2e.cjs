// End-to-end check of the real capture path, on Linux under Xvfb:
//   window 1 = a video player (ffplay) showing a dataset spin, window 2 = the app in Chromium.
// The app captures window 1 through getDisplayMedia and runs the live analysis.
//   xvfb-run -s "-screen 0 1920x1080x24" node scripts/ui_e2e.cjs <INPUT.mp4> <OUTPUT.mp4> <shots-dir>
const { chromium } = require("playwright");
const { spawn, execSync } = require("child_process");
const fs = require("fs");

(async () => {
  const [inp, outp, shots] = process.argv.slice(2);
  fs.mkdirSync(shots, { recursive: true });
  const joined = `${shots}/spin.mp4`;
  fs.writeFileSync(`${shots}/list.txt`, `file '${inp}'\nfile '${outp}'\n`);
  execSync(`ffmpeg -y -loglevel error -f concat -safe 0 -i ${shots}/list.txt -c copy ${joined}`);
  const browser = await chromium.launch({
    headless: false,
    args: ["--window-position=1280,0", "--window-size=640,1080", "--auto-select-desktop-capture-source=RouletteSource",
      "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"],
  });
  const page = await (await browser.newContext({ viewport: null, deviceScaleFactor: 1 })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("http://127.0.0.1:8765/");
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${shots}/1_idle.png` });
  // a first player instance only so that the window exists when the source is chosen
  let player = spawn("ffplay", ["-loglevel", "error", "-window_title", "RouletteSource", "-noborder", "-left", "0", "-top", "0",
    "-x", "1280", "-y", "720", "-an", "-loop", "0", joined], { stdio: "ignore" });
  await page.waitForTimeout(2500);
  await page.getByText("Choisir la source").click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${shots}/2_source.png` });
  player.kill();
  player = spawn("ffplay", ["-loglevel", "error", "-window_title", "RouletteSource", "-noborder", "-left", "0", "-top", "0",
    "-x", "1280", "-y", "720", "-an", "-autoexit", joined], { stdio: "ignore" });
  await page.getByText("Start Live Analysis").click().catch((e) => errors.push("start: " + e.message));
  const seen = new Set();
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(500);
    const txt = await page.locator("body").innerText();
    const m = txt.match(/Phase[^\n]*\n?[^\n]*/i);
    if (m) seen.add(m[0].replace(/\s+/g, " ").slice(0, 60));
    if (i === 8 || i === 16 || i === 30) await page.screenshot({ path: `${shots}/3_live_${i}.png` });
    if (player.exitCode !== null && i > 20) break;
  }
  await page.screenshot({ path: `${shots}/4_end.png` });
  const body = await page.locator("body").innerText();
  fs.writeFileSync(`${shots}/end.txt`, body);
  for (const tab of ["Training", "Astra", "Research"]) {
    await page.getByRole("button", { name: new RegExp(tab, "i") }).first().click().catch((e) => errors.push(tab + ": " + e.message));
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${shots}/5_${tab}.png`, fullPage: true });
  }
  console.log(JSON.stringify({ phases_seen: [...seen], errors }, null, 1));
  await browser.close();
  player.kill();
})();

// Desktop shell: starts the local Python backend, then opens the UI in a window.
// Screen capture goes through Chromium's getDisplayMedia; on macOS this relies on
// ScreenCaptureKit and on the system "Screen Recording" permission, on Windows on
// Windows Graphics Capture. We never bypass the OS picker or permission prompts.
//
// STATUS: written but NOT yet run on macOS or Windows (built in a Linux container).
const { app, BrowserWindow, desktopCapturer, session, dialog } = require("electron");
const { spawn } = require("node:child_process");
const path = require("node:path");
const http = require("node:http");

const PORT = process.env.ASTRA_PORT || "8765";
const ROOT = path.resolve(__dirname, "..");
const PYTHON = process.env.ASTRA_PYTHON || path.join(ROOT, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
let backend = null;

function startBackend() {
  backend = spawn(PYTHON, ["-m", "uvicorn", "astra_roulette.server.app:app", "--host", "127.0.0.1", "--port", PORT], {
    cwd: ROOT, env: process.env, stdio: "inherit",
  });
  backend.on("exit", (code) => { if (code && !app.isQuitting) dialog.showErrorBox("ASTRA", `Le moteur local s'est arrêté (code ${code}).`); });
}

function waitForBackend(retries = 60) {
  return new Promise((resolve, reject) => {
    const attempt = (n) => {
      http.get(`http://127.0.0.1:${PORT}/api/status`, (res) => { res.resume(); resolve(); })
        .on("error", () => (n > 0 ? setTimeout(() => attempt(n - 1), 500) : reject(new Error("backend not reachable"))));
    };
    attempt(retries);
  });
}

async function createWindow() {
  // Source selection: prefer the operating system's own picker (screen / window);
  // fall back to a simple chooser listing screens and windows.
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    const sources = await desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: { width: 0, height: 0 } });
    const own = BrowserWindow.getAllWindows().map((w) => w.getMediaSourceId());
    const choices = sources.filter((s) => !own.includes(s.id)); // never capture our own window
    if (!choices.length) return callback({});
    const { response } = await dialog.showMessageBox({
      type: "question", title: "Source vidéo", message: "Quelle source analyser ?",
      buttons: [...choices.slice(0, 12).map((s) => s.name), "Annuler"], cancelId: Math.min(choices.length, 12),
    });
    if (response >= Math.min(choices.length, 12)) return callback({});
    callback({ video: choices[response] });
  }, { useSystemPicker: true });

  const win = new BrowserWindow({
    width: 960, height: 1000, minWidth: 520, backgroundColor: "#0b0d12", title: "ASTRA Live Roulette Intelligence",
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  await win.loadURL(`http://127.0.0.1:${PORT}/`);
}

app.whenReady().then(async () => {
  startBackend();
  try { await waitForBackend(); } catch (e) { dialog.showErrorBox("ASTRA", "Impossible de démarrer le moteur local. Vérifiez l'installation Python (voir README)."); app.quit(); return; }
  await createWindow();
});
app.on("before-quit", () => { app.isQuitting = true; if (backend) backend.kill(); });
app.on("window-all-closed", () => app.quit());

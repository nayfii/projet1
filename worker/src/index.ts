import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { lchown, lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { inspectComposition } from "../../src/modules/render/composition";
import { editPlanSchema, planDuration } from "../../src/modules/render/edit-plan";
import { readMp4Media } from "../../src/modules/render/mp4-info";
import { extractAudioArgs, MEDIA_MAX_PARTS, MEDIA_PART_MAX_BYTES, partFiles, probeDurationArgs } from "../../src/modules/meetings/media";
import type { ChildMessage, JobFile, RenderResult } from "./protocol";

/**
 * Render worker (docs/ARCHITECTURE.md §10). Claims jobs from the database queue, downloads the files a
 * job uses, renders it in a child process that has no credentials and no database access, uploads the
 * MP4s, then reports success or failure. Logs carry ids, codes and timings only — never content.
 */

const env = (name: string, fallback?: string) => {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
};

const WORKER_ID = `${hostname()}-${process.pid}`;
const POLL_MS = Number(process.env.RENDER_POLL_MS ?? 2000);
const JOB_TIMEOUT_MS = Number(process.env.RENDER_JOB_TIMEOUT_MS ?? 15 * 60 * 1000);
const HEARTBEAT_MS = 10_000;
const MAX_LINE = 64 * 1024;
// The render-outputs bucket's limit.
const MAX_OUTPUT_BYTES = 500 * 1024 * 1024;
const supabase = createClient(env("SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
const childScript = fileURLToPath(new URL("./render-child.js", import.meta.url));

// The child gets only what rendering needs: no keys, no database address.
const CHILD_ENV_KEYS = ["PATH", "LANG", "TZ", "PUPPETEER_CACHE_DIR", "PRODUCER_HEADLESS_SHELL_PATH", "HYPERFRAMES_BROWSER_PATH", "CAPTION_FONT_FILE", "FFMPEG_PATH", "FFPROBE_PATH"];
// In the container, the worker runs as root only to start each render as another, unprivileged user,
// who cannot read this process's environment (the renderer's browser runs without its own sandbox).
const CHILD_UID = process.env.RENDER_CHILD_UID ? Number(process.env.RENDER_CHILD_UID) : null;
const CHILD_GID = process.env.RENDER_CHILD_GID ? Number(process.env.RENDER_CHILD_GID) : CHILD_UID;
const CHILD_HOME = process.env.RENDER_CHILD_HOME ?? process.env.HOME ?? tmpdir();

const log = (event: string, data: Record<string, unknown> = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), worker: WORKER_ID, event, ...data }));

type ClaimedJob = {
  id: string;
  company_id: string;
  conversation_id: string;
  kind: "motion" | "video_edit";
  formats: string[];
  duration_seconds: number;
  input: Record<string, unknown>;
  attempts: number;
  assets: { attachment_id: string; name: string; bucket: string; storage_path: string; kind: string; mime_type: string }[];
};

let stopping = false;
let current: { job: ClaimedJob; kill: () => void } | null = null;

async function claim(): Promise<ClaimedJob | null> {
  const { data, error } = await supabase.rpc("render_claim_job", { p_worker: WORKER_ID });
  if (error) {
    log("claim_failed", { code: error.code });
    return null;
  }
  return (data as ClaimedJob | null) ?? null;
}

async function progress(job: ClaimedJob, value: number, stage: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("render_job_progress", { p_job: job.id, p_worker: WORKER_ID, p_progress: value, p_stage: stage });
  if (error) {
    log("progress_failed", { job: job.id, code: error.code });
    return true;
  }
  return data !== false;
}

async function fail(job: ClaimedJob, code: string, retry: boolean) {
  const { error } = await supabase.rpc("render_job_failed", { p_job: job.id, p_worker: WORKER_ID, p_error: code, p_retry: retry });
  if (error) log("fail_report_failed", { job: job.id, code: error.code });
}

/** Asset file names come from the composition; keep them as plain names inside the job folder. */
const safeName = (name: string) => path.basename(name).replace(/[^A-Za-z0-9._ -]/g, "_").slice(0, 120) || "file";

async function download(job: ClaimedJob, dir: string): Promise<JobFile["files"]> {
  const files: JobFile["files"] = [];
  for (const [i, asset] of job.assets.entries()) {
    const { data, error } = await supabase.storage.from(asset.bucket).download(asset.storage_path);
    if (error || !data) throw Object.assign(new Error("download"), { code: "asset_unavailable", retry: true });
    const local = job.kind === "motion" ? path.join("project", "assets", safeName(asset.name)) : path.join("clips", `${i}${path.extname(asset.storage_path)}`);
    await mkdir(path.dirname(path.join(dir, local)), { recursive: true });
    await writeFile(path.join(dir, local), Buffer.from(await data.arrayBuffer()));
    files.push({ name: asset.name, path: local, kind: asset.kind });
  }
  return files;
}

function runChild(job: ClaimedJob, dir: string): Promise<{ ok: true } | { ok: false; code: string; retry: boolean }> {
  return new Promise((resolve) => {
    const childEnv = { ...Object.fromEntries(CHILD_ENV_KEYS.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))), HOME: CHILD_HOME };
    const identity = CHILD_UID !== null ? { uid: CHILD_UID, gid: CHILD_GID! } : {};
    // Its own process group, so the browser and encoder it starts are stopped with it.
    const child = spawn(process.execPath, [childScript, dir], { env: childEnv, stdio: ["ignore", "pipe", "pipe"], cwd: dir, detached: true, ...identity });
    const killGroup = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    };
    let last = { value: 0, stage: "starting" };
    let settled = false;
    let reportedCode: string | null = null;
    const finish = (result: { ok: true } | { ok: false; code: string; retry: boolean }) => {
      if (settled) return;
      settled = true;
      clearInterval(beat);
      clearTimeout(timer);
      killGroup();
      current = null;
      resolve(result);
    };
    const kill = () => {
      child.kill("SIGKILL");
      killGroup();
    };
    current = { job, kill };
    // Heartbeat with the latest progress; stops the render when it was cancelled.
    const beat = setInterval(async () => {
      if (!(await progress(job, last.value, last.stage))) {
        kill();
        finish({ ok: false, code: "cancelled", retry: false });
      }
    }, HEARTBEAT_MS);
    const timer = setTimeout(() => {
      kill();
      finish({ ok: false, code: "render_timeout", retry: false });
    }, JOB_TIMEOUT_MS);
    let buffer = "";
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      // A line longer than this is not one of our messages: dropped rather than kept in memory.
      buffer = (lines.pop() ?? "").slice(-MAX_LINE);
      for (const line of lines) {
        let message: ChildMessage | null = null;
        try {
          message = JSON.parse(line) as ChildMessage;
        } catch {
          continue; // Library output: not ours, not logged (it may describe the composition).
        }
        if (message.type === "progress") last = { value: message.progress, stage: message.stage };
        if (message.type === "error") reportedCode = message.code;
      }
    });
    child.stderr.on("data", () => {
      // Discarded: renderer logs can quote the page being rendered.
    });
    child.on("exit", (code) => {
      if (code === 0) finish({ ok: true });
      else finish({ ok: false, code: reportedCode ?? "render_failed", retry: reportedCode === null });
    });
  });
}

/** Hands the job folder (and everything in it, links included, never their targets) to a user. */
async function giveTo(dir: string, uid: number, gid: number) {
  await lchown(dir, uid, gid);
  for (const entry of await readdir(dir, { recursive: true })) await lchown(path.join(dir, entry), uid, gid);
}

const invalidOutput = () => Object.assign(new Error("output"), { code: "invalid_output", retry: false });

/**
 * The render ran without our keys, but it may have been hijacked by the composition it rendered:
 * nothing it wrote is trusted. Each video is read only from the expected file in the job folder,
 * as a plain file (no link), within the size limit, and its length is measured here.
 */
async function readOutput(dir: string, format: string): Promise<{ body: Buffer; seconds: number; width: number; height: number }> {
  const file = path.join(dir, "out", `${format.replace(":", "x")}.mp4`);
  const info = await lstat(file).catch(() => null);
  if (!info?.isFile() || info.size > MAX_OUTPUT_BYTES || !(await realpath(file)).startsWith((await realpath(dir)) + path.sep)) throw invalidOutput();
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const body = await handle.readFile();
    const media = await readMp4Media(async (offset, length) => body.subarray(offset, offset + length), body.length);
    if (!media || !(media.duration > 0)) throw invalidOutput();
    return { body, seconds: Math.round(media.duration * 100) / 100, width: media.width, height: media.height };
  } finally {
    await handle.close();
  }
}

async function upload(job: ClaimedJob, dir: string): Promise<{ outputs: unknown[]; seconds: number }> {
  const result = JSON.parse(await readFile(path.join(dir, "result.json"), "utf8")) as RenderResult;
  const formats = [...new Set(result.outputs.map((o) => o.format))];
  if (formats.length === 0 || formats.some((f) => !job.formats.includes(f))) throw invalidOutput();
  const outputs = [];
  let seconds = 0;
  for (const format of formats) {
    const media = await readOutput(dir, format);
    const target = `${job.conversation_id}/${job.id}/${format.replace(":", "x")}.mp4`;
    const { error } = await supabase.storage.from("render-outputs").upload(target, media.body, { contentType: "video/mp4", upsert: true });
    if (error) throw Object.assign(new Error("upload"), { code: "upload_failed", retry: true });
    outputs.push({ format, path: target, bytes: media.body.length, width: media.width, height: media.height, seconds: media.seconds });
    seconds = Math.max(seconds, media.seconds);
  }
  return { outputs, seconds };
}

/** The length asked for (and paid for) must cover what the composition or plan really contains. */
function declaredLengthCovers(job: ClaimedJob): { ok: true } | { ok: false; code: string } {
  const reserved = Number(job.duration_seconds) + 0.5;
  if (job.kind === "motion") {
    const inspected = inspectComposition(String(job.input.composition ?? ""));
    if (!inspected.ok || inspected.info.duration > reserved || !job.formats.includes(inspected.info.format)) return { ok: false, code: "invalid_composition" };
    return { ok: true };
  }
  const plan = editPlanSchema.safeParse(job.input.plan);
  if (!plan.success || planDuration(plan.data) > reserved) return { ok: false, code: "invalid_plan" };
  return { ok: true };
}

async function handle(job: ClaimedJob) {
  const started = Date.now();
  log("job_started", { job: job.id, kind: job.kind, formats: job.formats, attempt: job.attempts });
  const dir = await mkdtemp(path.join(tmpdir(), "render-"));
  try {
    const covered = declaredLengthCovers(job);
    if (!covered.ok) {
      log("job_failed", { job: job.id, code: covered.code, retry: false, ms: Date.now() - started });
      await fail(job, covered.code, false);
      return;
    }
    const files = await download(job, dir);
    const jobFile: JobFile = { kind: job.kind, formats: job.formats, durationSeconds: Number(job.duration_seconds), input: job.input, files };
    await writeFile(path.join(dir, "job.json"), JSON.stringify(jobFile));
    if (CHILD_UID !== null) await giveTo(dir, CHILD_UID, CHILD_GID!);
    await progress(job, 1, "rendering");
    const result = await runChild(job, dir);
    if (!result.ok) {
      log("job_failed", { job: job.id, code: result.code, retry: result.retry, ms: Date.now() - started });
      await fail(job, result.code, result.retry);
      return;
    }
    // The render user may not change anything any more before the videos are read.
    if (CHILD_UID !== null) await giveTo(dir, process.getuid?.() ?? 0, process.getgid?.() ?? 0);
    await progress(job, 99, "uploading");
    const { outputs, seconds } = await upload(job, dir);
    const { error } = await supabase.rpc("render_job_succeeded", { p_job: job.id, p_worker: WORKER_ID, p_outputs: outputs, p_seconds: seconds });
    if (error) throw Object.assign(new Error("report"), { code: "report_failed", retry: true });
    log("job_succeeded", { job: job.id, seconds, outputs: outputs.length, ms: Date.now() - started });
  } catch (error) {
    const code = (error as { code?: string }).code ?? "worker_error";
    log("job_failed", { job: job.id, code, ms: Date.now() - started });
    await fail(job, code, (error as { retry?: boolean }).retry ?? true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ─── Cendr Meeting: the audio of an imported video or long recording ─────────
// (docs/MEETINGS.md "Import"). FFmpeg reads a file a person uploaded: it runs like the renderer, as an
// unprivileged user with no keys and no database address, and only the part files it is expected to
// write are read back (plain files in the job folder, within a size limit). The audio is then cut into
// parts our server transcribes one by one.

type MediaJob = { id: string; company_id: string; source_path: string; attempts: number };
const FFMPEG = process.env.FFMPEG_PATH ?? "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH ?? "ffprobe";
const MEDIA_TIMEOUT_MS = Number(process.env.MEETING_MEDIA_TIMEOUT_MS ?? 20 * 60 * 1000);

async function claimMedia(): Promise<MediaJob | null> {
  const { data, error } = await supabase.rpc("meeting_media_claim", { p_worker: WORKER_ID });
  if (error) {
    // A database without Cendr Meeting yet: nothing to do (the render queue still runs).
    if (error.code !== "PGRST202" && error.code !== "42883") log("media_claim_failed", { code: error.code });
    return null;
  }
  return ((data as MediaJob[] | null) ?? [])[0] ?? null;
}

/** One tool of the container, with only what it needs in its environment, its output kept small. */
function runTool(command: string, args: string[], cwd: string, timeoutMs: number): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    const env = { ...Object.fromEntries(CHILD_ENV_KEYS.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))), HOME: CHILD_HOME };
    const identity = CHILD_UID !== null ? { uid: CHILD_UID, gid: CHILD_GID! } : {};
    const child = spawn(command, args, { env, cwd, stdio: ["ignore", "pipe", "pipe"], ...identity });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < 64 * 1024) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", () => {
      // Discarded: FFmpeg's messages can quote the file's own metadata.
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ code: -1, stdout: "" });
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout });
    });
  });
}

async function mediaFailed(job: MediaJob, code: string, retry: boolean) {
  const { error } = await supabase.rpc("meeting_media_failed", { p_meeting: job.id, p_worker: WORKER_ID, p_error: code, p_retry: retry });
  if (error) log("media_fail_report_failed", { meeting: job.id, code: error.code });
}

async function handleMedia(job: MediaJob) {
  const started = Date.now();
  log("media_started", { meeting: job.id, attempt: job.attempts });
  const dir = await mkdtemp(path.join(tmpdir(), "meeting-"));
  try {
    const { data, error } = await supabase.storage.from("meeting-media").download(job.source_path);
    if (error || !data) throw Object.assign(new Error("download"), { code: "media_failed", retry: true });
    const input = path.join(dir, `source${path.extname(job.source_path).replace(/[^.a-z0-9]/gi, "").slice(0, 6)}`);
    await writeFile(input, Buffer.from(await data.arrayBuffer()));
    await mkdir(path.join(dir, "out"));
    if (CHILD_UID !== null) await giveTo(dir, CHILD_UID, CHILD_GID!);
    const extracted = await runTool(FFMPEG, extractAudioArgs(input, path.join(dir, "out")), dir, MEDIA_TIMEOUT_MS);
    if (CHILD_UID !== null) await giveTo(dir, process.getuid?.() ?? 0, process.getgid?.() ?? 0);
    const parts = partFiles(await readdir(path.join(dir, "out"))).slice(0, MEDIA_MAX_PARTS);
    // No audio track (or a file FFmpeg cannot read): not worth trying again.
    if (extracted.code !== 0 || parts.length === 0) throw Object.assign(new Error("ffmpeg"), { code: "media_unreadable", retry: false });
    const registered: { seq: number; path: string; size: number; duration_ms: number }[] = [];
    for (const part of parts) {
      const file = path.join(dir, "out", part.name);
      const info = await lstat(file).catch(() => null);
      if (!info?.isFile() || info.size === 0 || info.size > MEDIA_PART_MAX_BYTES || !(await realpath(file)).startsWith((await realpath(dir)) + path.sep)) {
        throw Object.assign(new Error("output"), { code: "media_failed", retry: false });
      }
      const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
      const body = await handle.readFile().finally(() => handle.close());
      const probed = await runTool(FFPROBE, probeDurationArgs(file), dir, 60_000);
      const seconds = Number.parseFloat(probed.stdout.trim());
      const target = `${job.id}/parts/${String(part.seq).padStart(5, "0")}.ogg`;
      const uploaded = await supabase.storage.from("meeting-media").upload(target, body, { contentType: "audio/ogg", upsert: true });
      if (uploaded.error) throw Object.assign(new Error("upload"), { code: "media_failed", retry: true });
      registered.push({ seq: part.seq, path: target, size: body.length, duration_ms: Number.isFinite(seconds) ? Math.round(seconds * 1000) : 0 });
    }
    const { error: doneError } = await supabase.rpc("meeting_media_done", { p_meeting: job.id, p_worker: WORKER_ID, p_parts: registered });
    if (doneError) throw Object.assign(new Error("report"), { code: "media_failed", retry: true });
    log("media_succeeded", { meeting: job.id, parts: registered.length, ms: Date.now() - started });
  } catch (error) {
    const code = (error as { code?: string }).code ?? "media_failed";
    log("media_failed", { meeting: job.id, code, ms: Date.now() - started });
    await mediaFailed(job, code, (error as { retry?: boolean }).retry ?? true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Which queues this worker serves (`WORKER_QUEUES=render,meetings`, both by default): a worker can be kept for one. */
const QUEUES = new Set((process.env.WORKER_QUEUES ?? "render,meetings").split(",").map((q) => q.trim()));

async function main() {
  log("worker_started", { pollMs: POLL_MS, queues: [...QUEUES] });
  while (!stopping) {
    const job = QUEUES.has("render") ? await claim() : null;
    if (job) {
      await handle(job);
      continue;
    }
    const media = QUEUES.has("meetings") ? await claimMedia() : null;
    if (media) await handleMedia(media);
    else await new Promise((r) => setTimeout(r, POLL_MS));
  }
  log("worker_stopped");
}

// Stopping (deploy, scale down): the running job goes back to the queue for another worker.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    if (current) {
      const { job, kill } = current;
      kill();
      await fail(job, "worker_stopped", true);
    }
    process.exit(0);
  });
}

void main();

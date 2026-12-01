import { cronAuthorization } from "@/lib/auth/secrets";
import { logEvent } from "@/lib/log";
import { tick } from "@/modules/workflows/server/engine";
import { recordHeartbeat } from "@/modules/platform/server/operations";
import { runMaintenance } from "@/modules/lifecycle/server/maintenance";
import { runMeetingJobs } from "@/modules/meetings/server/jobs";

export const maxDuration = 300;

/**
 * The workflows' clock (every 5 minutes from .github/workflows/workflows-tick.yml; daily from vercel.json): schedules that are due, new e-mails
 * for e-mail triggers, runs that waited long enough and runs an interrupted executor left behind.
 * The same clock runs the data lifecycle sweeps (Mission 07: documents whose reading was interrupted,
 * answers left "streaming", retention rules), at the same time and apart: neither can stop the other.
 * It also picks up meetings whose transcription or report an interrupted server left (Cendr Meeting).
 * Only our clock may call it: it sends `Authorization: Bearer <CRON_SECRET>`. Each run is recorded (counts only).
 */
export async function GET(request: Request) {
  // Compared in constant time (P4 of the pre-launch review).
  const cron = cronAuthorization(request);
  if (!cron.ok) {
    logEvent("warn", "cron.refused", { configured: cron.configured });
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  const started = performance.now();
  const lifecycle = runMaintenance().then(async (swept) => {
    await recordHeartbeat("lifecycle.sweep", { ...swept, ms: Math.round(performance.now() - started) }).catch(() => logEvent("error", "cron.heartbeat_failed"));
    logEvent("info", "cron.lifecycle", swept);
    return swept;
  });
  // Meetings waiting for their transcription or report (a few per call; each under its lease).
  const meetings = runMeetingJobs({ limit: 3 }).catch(() => ({ meetings: 0, parts: 0, reports: 0 }));
  const result = await tick();
  const ms = performance.now() - started;
  // Our console shows when the clock last ran (a clock that never runs leaves schedules waiting).
  await recordHeartbeat("workflows.tick", { ...result, ms: Math.round(ms) }).catch(() => logEvent("error", "cron.heartbeat_failed"));
  logEvent("info", "cron.tick", { ...result, ms });
  return Response.json({ ...result, lifecycle: await lifecycle, meetings: await meetings });
}

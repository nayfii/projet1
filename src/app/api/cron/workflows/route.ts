import { logEvent } from "@/lib/log";
import { tick } from "@/modules/workflows/server/engine";
import { recordHeartbeat } from "@/modules/platform/server/operations";
import { runMaintenance } from "@/modules/lifecycle/server/maintenance";

export const maxDuration = 300;

/**
 * The workflows' clock (every 5 minutes from .github/workflows/workflows-tick.yml; daily from vercel.json): schedules that are due, new e-mails
 * for e-mail triggers, runs that waited long enough and runs an interrupted executor left behind.
 * The same clock runs the data lifecycle sweeps (Mission 07: documents whose reading was interrupted,
 * answers left "streaming", retention rules), at the same time and apart: neither can stop the other.
 * Only our clock may call it: it sends `Authorization: Bearer <CRON_SECRET>`. Each run is recorded (counts only).
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    logEvent("warn", "cron.refused", { configured: Boolean(secret) });
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  const started = performance.now();
  const lifecycle = runMaintenance().then(async (swept) => {
    await recordHeartbeat("lifecycle.sweep", { ...swept, ms: Math.round(performance.now() - started) }).catch(() => logEvent("error", "cron.heartbeat_failed"));
    logEvent("info", "cron.lifecycle", swept);
    return swept;
  });
  const result = await tick();
  const ms = performance.now() - started;
  // Our console shows when the clock last ran (a clock that never runs leaves schedules waiting).
  await recordHeartbeat("workflows.tick", { ...result, ms: Math.round(ms) }).catch(() => logEvent("error", "cron.heartbeat_failed"));
  logEvent("info", "cron.tick", { ...result, ms });
  return Response.json({ ...result, lifecycle: await lifecycle });
}

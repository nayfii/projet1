import "server-only";
import { fakeProviderEnabled } from "@/lib/env";
import { logEvent } from "@/lib/log";
import { adaptedInstructions } from "@/modules/agents/definitions";
import { transcribeSpeech } from "@/modules/dictation/server/transcribe";
import { createEphemeralMasker } from "@/modules/hide/server/masker";
import { loadCompanyLists } from "@/modules/hide/server/store";
import { autoSpans } from "@/modules/hide/mask";
import { CALL_TIMEOUT_MS, callModel } from "@/modules/providers/server/call-model";
import { getCompanyModels } from "@/modules/providers/server/models";
import { asData, DATA_RULE } from "@/modules/providers/untrusted";
import { evaluateQuota } from "@/modules/usage/quota";
import { dictationRate, logBlockedRequest, recordUsage } from "@/modules/usage/server/record";
import { formatClock, minutesSystem, parseReport, partPassages, simulatedPartText, transcriptForReport, transcriptionCredits, type MeetingStatus } from "../rules";
import {
  claimParts,
  claimWork,
  creatorActive,
  downloadPart,
  failPart,
  hideCategories,
  markSimulated,
  minutesApp,
  modelRows,
  partOffsets,
  partsProgress,
  quotaRow,
  readMeeting,
  readTranscript,
  releaseMeeting,
  saveReport,
  savePartTranscript,
  setMeeting,
  type ClaimedMeeting,
  type MeetingRow,
  type PartRow,
} from "./job-data";

/**
 * Cendr Meeting's background work (docs/MEETINGS.md "Background work"): parts transcribed as they
 * arrive, the transcript finished, then the report written with the Meeting Minutes app's instructions.
 * Nothing here blocks a page: it runs after a request has answered (`after()`: a part sent, a meeting
 * ended or imported, a page following a meeting that waits) and on our clock (`/api/cron/workflows`),
 * which picks up whatever an interrupted server left (leases in the database: never twice at once).
 * A long recording is handled part by part, a pass at a time; each pass stops before its deadline and
 * the next one goes on. Every model call goes through the engine (`callMedia` for speech, `callModel`
 * for the report), charged to the meeting's creator as "meeting". Logs: ids, codes and counts only.
 */

/** One pass stops starting new work after this (a route's `after()` has 300 s; the clock's call too). */
export const PASS_MS = 200_000;
/** Parts transcribed side by side. */
const PARALLEL_PARTS = 3;
/** The report needs this much time left in the pass (else the next pass writes it). */
const REPORT_MS = 130_000;
const TRANSCRIBE_TIMEOUT_MS = 180_000;

export type MeetingPass = { meetings: number; parts: number; reports: number };

/** Runs the work waiting on one meeting (after its own requests) or on a few (the clock). Never throws. */
export async function runMeetingJobs(options: { meetingId?: string; limit?: number; deadline?: number } = {}): Promise<MeetingPass> {
  const deadline = options.deadline ?? Date.now() + PASS_MS;
  const total: MeetingPass = { meetings: 0, parts: 0, reports: 0 };
  try {
    const claimed = await claimWork({ limit: options.limit ?? 3, leaseSeconds: 300, meetingId: options.meetingId });
    for (const meeting of claimed) {
      if (Date.now() > deadline) {
        await releaseMeeting(meeting.id, false);
        continue;
      }
      const done = await advance(meeting, deadline).catch((error: unknown) => {
        logEvent("error", "meeting.pass_crashed", { meeting: meeting.id, error: error instanceof Error ? error.name : "unknown" });
        return { parts: 0, reports: 0, progressed: false };
      });
      await releaseMeeting(meeting.id, done.progressed);
      total.meetings++;
      total.parts += done.parts;
      total.reports += done.reports;
    }
  } catch (error) {
    logEvent("error", "meeting.jobs_crashed", { error: error instanceof Error ? error.name : "unknown" });
  }
  if (total.meetings) logEvent("info", "meeting.pass", total);
  return total;
}

async function advance(claimed: ClaimedMeeting, deadline: number): Promise<{ parts: number; reports: number; progressed: boolean }> {
  const meeting = await readMeeting(claimed.id);
  if (!meeting) return { parts: 0, reports: 0, progressed: false };
  let status: MeetingStatus = meeting.status;
  if (!(await creatorActive(meeting.company_id, meeting.created_by))) {
    if (status !== "recording") await setMeeting(meeting.id, status, { status: "failed", error_code: "owner_inactive" });
    return { parts: 0, reports: 0, progressed: false };
  }

  let parts = 0;
  let stop: string | null = null;
  if (status === "recording" || status === "transcribing") {
    const offsets = await partOffsets(meeting.id);
    const rate = await dictationRate();
    while (Date.now() < deadline - 20_000 && !stop) {
      const quota = await quotaRow(meeting.company_id, meeting.created_by);
      const state = quota
        ? evaluateQuota({ periodStart: quota.period_start, companyLimit: Number(quota.company_limit), companyUsed: Number(quota.company_used), userLimit: quota.user_limit === null ? null : Number(quota.user_limit), userUsed: Number(quota.user_used) })
        : null;
      if (!state || state.state === "blocked") {
        stop = "quota";
        if (state) await logBlockedRequest(meeting.company_id, meeting.created_by, state.scope === "user" ? "quota_user" : "quota_company");
        break;
      }
      const batch = await claimParts(meeting.id, PARALLEL_PARTS);
      if (!batch.length) break;
      const outcomes = await Promise.all(batch.map((part) => transcribePart(meeting, part, offsets.get(part.seq) ?? 0, rate)));
      parts += outcomes.filter((o) => o === "ok").length;
      // Without a key (or a provider that refuses every account call), the next parts would fail the same way.
      stop = outcomes.find((o) => o === "not_configured" || o === "provider_quota" || o === "auth_failed") ?? null;
    }
  }

  if (status === "transcribing") {
    const progress = await partsProgress(meeting.id);
    if (stop) {
      // No credits, no key, or a provider that refuses the account: every other part would stop the same way.
      if (await setMeeting(meeting.id, status, { status: "failed", error_code: stop })) status = "failed";
    } else if (progress.done + progress.failed >= progress.parts) {
      if (progress.failed > 0) {
        if (await setMeeting(meeting.id, status, { status: "failed", error_code: progress.reason ?? "transcription_failed" })) status = "failed";
      } else if (await setMeeting(meeting.id, status, { status: "summarizing" })) status = "summarizing";
    }
  }

  let reports = 0;
  if (status === "summarizing" && deadline - Date.now() > REPORT_MS) {
    const outcome = await writeReport(meeting);
    if (outcome === "ok") reports = 1;
    // A provider outage is tried again by the next passes, a few times; then the creator can retry.
    else if (outcome !== "retry" || meeting.job_attempts >= 5) {
      await setMeeting(meeting.id, "summarizing", { status: "failed", error_code: outcome === "retry" ? "report_failed" : outcome });
    }
  }
  return { parts, reports, progressed: parts > 0 || reports > 0 || status !== meeting.status };
}

type PartOutcome = "ok" | "retry" | "not_configured" | "provider_quota" | "auth_failed" | "missing";

/** One part → its passages. Charged per minute at our team's speech rate, to the meeting's creator. */
async function transcribePart(meeting: MeetingRow, part: PartRow, startMs: number, rate: { creditsPerMinute: number; costUsdPerMinute: number }): Promise<PartOutcome> {
  const last = part.attempts >= 3;
  const bytes = await downloadPart(part.storage_path);
  if (!bytes) {
    await failPart(part, "part_missing", last);
    return "missing";
  }
  const started = Date.now();
  const usage = {
    companyId: meeting.company_id,
    userId: meeting.created_by,
    feature: "meeting" as const,
    conversationId: null,
    messageId: null,
    provider: "openai" as const,
    autoRouted: false,
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    tokensEstimated: false,
  };
  const result = await transcribeSpeech(bytes, meeting.locale, null, {
    feature: "meeting",
    timeoutMs: TRANSCRIBE_TIMEOUT_MS,
    simulated: () => simulatedPartText(part.seq, meeting.locale),
  });
  if (result === "not_configured") {
    // No key: nothing was sent. The part waits for a retry once a key is set ("Réessayer").
    await failPart(part, "not_configured", true);
    return "not_configured";
  }
  if ("failed" in result) {
    const code = result.failed.code;
    await recordUsage({ ...usage, modelId: "transcription", apiModelId: "transcription", credits: 0, estimatedCostUsd: 0, status: "error", errorCode: code, latencyMs: Date.now() - started });
    const final = last || code === "provider_quota" || code === "auth_failed";
    await failPart(part, code === "provider_quota" ? "provider_quota" : code === "auth_failed" ? "auth_failed" : "transcription_failed", final);
    return code === "provider_quota" || code === "auth_failed" ? code : "retry";
  }
  const seconds = result.seconds ?? part.duration_ms / 1000;
  const passages = result.text.trim() ? partPassages(result.text.trim(), startMs, part.duration_ms) : [];
  if (!(await savePartTranscript(meeting, part, passages))) {
    await failPart(part, "save_failed", last);
    return "retry";
  }
  if (result.test) await markSimulated(meeting.id);
  await recordUsage({
    ...usage,
    modelId: result.model,
    apiModelId: result.model,
    credits: transcriptionCredits(seconds, rate.creditsPerMinute),
    estimatedCostUsd: result.test ? 0 : (Math.max(seconds, 1) / 60) * rate.costUsdPerMinute,
    status: "ok",
    errorCode: null,
    latencyMs: Date.now() - started,
  });
  return "ok";
}

type ReportOutcome = "ok" | "retry" | "meeting_empty" | "quota" | "no_model_available" | "report_unreadable";

/**
 * The report: the Meeting Minutes app's instructions (with the company's adaptations), the transcript
 * masked by Hide on our server (the company's categories; placeholders to the model, real values put
 * back in the report), delimited as data, one engine call (gate: the creator's credits, the company's
 * models, failover).
 */
async function writeReport(meeting: MeetingRow): Promise<ReportOutcome> {
  const [segments, app, categories, lists] = await Promise.all([
    readTranscript(meeting.id),
    minutesApp(meeting.company_id),
    hideCategories(meeting.company_id),
    loadCompanyLists(meeting.company_id, new Set()),
  ]);
  if (!segments.length) return "meeting_empty";
  const lines = segments.map((s) => (s.start !== null ? `[${formatClock(s.start)}] ${s.text}` : s.text));
  const { text: transcript, shortened } = transcriptForReport(lines);
  const header = `Meeting: ${meeting.title}\nDate: ${meeting.started_at.slice(0, 10)}`;
  const masker = createEphemeralMasker(lists);
  const [maskedHeader, maskedTranscript] = await masker.mask([
    { text: header, spans: autoSpans(masker.detect(header), categories) },
    { text: transcript, spans: autoSpans(masker.detect(transcript), categories) },
  ]);
  const user = `${maskedHeader.masked}\n\n${asData(maskedTranscript.masked, { source: "meeting" })}`;
  const system = `${minutesSystem(adaptedInstructions(app.instructions, app.settings), meeting.locale)}\n${DATA_RULE}`;
  const rows = await modelRows(meeting.company_id);
  const allowed = rows.allowedIds.filter((id) => !app.allowedModels.length || app.allowedModels.includes(id));
  const choice = app.defaultModel && (app.defaultModel === "auto" || allowed.includes(app.defaultModel)) ? app.defaultModel : null;
  const result = await callModel({
    gate: {
      models: getCompanyModels(meeting.company_id, app.allowedModels.length ? { ...rows, allowedIds: allowed.length ? allowed : rows.allowedIds } : rows),
      choice,
      route: { text: transcript.slice(0, 2000), imageCount: 0, attachmentChars: 0, historyTokens: Math.ceil(user.length / 3.5) },
      quota: quotaRow(meeting.company_id, meeting.created_by).then((row) =>
        row
          ? evaluateQuota({ periodStart: row.period_start, companyLimit: Number(row.company_limit), companyUsed: Number(row.company_used), userLimit: row.user_limit === null ? null : Number(row.user_limit), userUsed: Number(row.user_used) })
          : null,
      ),
      first: "quota",
    },
    system,
    messages: [{ role: "user", content: [{ type: "text", text: user }] }],
    maxOutputTokens: 3000,
    charge: { companyId: meeting.company_id, userId: meeting.created_by, feature: "meeting" },
    timeoutMs: CALL_TIMEOUT_MS.task,
  });
  if (result.status === "refused") {
    const refusal = result.refusal!.error;
    if (refusal === "quota_blocked" || refusal === "quota_unavailable") {
      if (refusal === "quota_blocked") await logBlockedRequest(meeting.company_id, meeting.created_by, result.refusal!.scope === "user" ? "quota_user" : "quota_company");
      return "quota";
    }
    return "no_model_available";
  }
  if (result.status !== "ok") return "retry";
  const report = parseReport(masker.restore(result.text));
  if (!report) return "report_unreadable";
  // Written by the simulated provider (tests): the meeting says so, like a simulated transcript.
  if (fakeProviderEnabled()) await markSimulated(meeting.id);
  const saved = await saveReport(meeting.id, shortened ? { ...report, shortened: true } : report, result.model?.label ?? "");
  return saved ? "ok" : "retry";
}

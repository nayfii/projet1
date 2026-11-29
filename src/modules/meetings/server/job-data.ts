import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { logEvent } from "@/lib/log";
import { builtinAgent } from "@/modules/agents/builtins";
import { AUTO_CATEGORIES, DEFAULT_AUTO_CATEGORIES, isAutoCategory, type AutoCategory } from "@/modules/hide/categories";
import type { CompanyModelRows } from "@/modules/providers/server/models";
import type { Json } from "@/lib/supabase/database.types";
import type { MeetingReport, MeetingStatus, Passage } from "../rules";

/**
 * AUDITED service-role module (docs/ARCHITECTURE.md §5, docs/MEETINGS.md "Background work"): the only
 * door between a meeting's background work and the database. Transcription and the report run with no
 * signed-in session (our clock, `after()` once the person's request has answered), so our server reads
 * with its own key — and only here. Everything it hands out is bound to ONE meeting (its own parts,
 * transcript and report) or to the meeting's company and creator (their credits, the company's model
 * rules, Hide lists and the Meeting Minutes app's adaptations). It reads no other content, and nothing
 * here decides who may read a meeting: that is the database's rule (`private.can_read_meeting`).
 * Logs carry ids, codes and counts only.
 */

const db = () => createAdminClient();
const BUCKET = "meeting-media";

export type ClaimedMeeting = { id: string; company_id: string; created_by: string; status: string };
export type MeetingRow = {
  id: string;
  company_id: string;
  created_by: string;
  title: string;
  status: MeetingStatus;
  locale: "fr" | "en";
  started_at: string;
  duration_ms: number;
  source: string;
  simulated: boolean;
  /** Passes in a row that did not move the work on (a report that keeps failing gives up after a few). */
  job_attempts: number;
  /** Its kind (sales, client…): the report's template; null for a general meeting. */
  meeting_type: string | null;
};
export type PartRow = { id: string; seq: number; duration_ms: number; storage_path: string; attempts: number; mime_type: string };

/** Meetings with work to do (parts to transcribe, a report to write), each under our lease. */
export async function claimWork(options: { limit: number; leaseSeconds: number; meetingId?: string }): Promise<ClaimedMeeting[]> {
  const { data, error } = await db().rpc("meeting_claim_work", {
    p_limit: options.limit,
    p_lease_seconds: options.leaseSeconds,
    ...(options.meetingId ? { p_meeting: options.meetingId } : {}),
  });
  if (error) {
    // A database without this function yet (a preview before the migration): nothing to do.
    if (error.code !== "PGRST202" && error.code !== "42883") logEvent("error", "meeting.claim_failed", { code: error.code });
    return [];
  }
  return data ?? [];
}

/** The meeting as its background work needs it (no transcript, no report). */
export async function readMeeting(meetingId: string): Promise<MeetingRow | null> {
  const { data } = await db()
    .from("meetings")
    .select("id, company_id, created_by, title, status, locale, started_at, duration_ms, source, simulated, job_attempts, meeting_type")
    .eq("id", meetingId)
    .maybeSingle();
  return (data as MeetingRow | null) ?? null;
}

/** Its creator is still an active member of an active company (they are charged; else the work stops). */
export async function creatorActive(companyId: string, userId: string): Promise<boolean> {
  const { data } = await db()
    .from("company_members")
    .select("status, companies!inner(status)")
    .eq("company_id", companyId)
    .eq("user_id", userId)
    .maybeSingle();
  const company = data?.companies as unknown as { status: string } | undefined;
  return data?.status === "active" && company?.status === "active";
}

/** A few of the meeting's parts to transcribe, never twice at once. */
export async function claimParts(meetingId: string, limit: number): Promise<PartRow[]> {
  const { data, error } = await db().rpc("meeting_claim_parts", { p_meeting: meetingId, p_limit: limit, p_lease_seconds: 240 });
  if (error) {
    logEvent("error", "meeting.parts_claim_failed", { code: error.code });
    return [];
  }
  return (data ?? []).map((p) => ({ id: p.id, seq: p.seq, duration_ms: p.duration_ms, storage_path: p.storage_path, attempts: p.attempts, mime_type: p.mime_type }));
}

/** Where each part starts in the meeting (the durations of the parts before it). */
export async function partOffsets(meetingId: string): Promise<Map<number, number>> {
  const { data } = await db().from("meeting_parts").select("seq, duration_ms").eq("meeting_id", meetingId).order("seq").limit(10_000);
  const offsets = new Map<number, number>();
  let at = 0;
  for (const p of data ?? []) {
    offsets.set(p.seq, at);
    at += p.duration_ms;
  }
  return offsets;
}

export async function downloadPart(path: string): Promise<Uint8Array | null> {
  const { data, error } = await db().storage.from(BUCKET).download(path);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

/**
 * A part's transcript: its passages replace any written by an earlier try, then it is marked done.
 * `timed`: the transcription gave each passage's time (speaker separation); otherwise times are estimated.
 */
export async function savePartTranscript(meeting: { id: string; company_id: string }, part: PartRow, passages: Passage[], timed = false): Promise<boolean> {
  const admin = db();
  const cleared = await admin.from("meeting_segments").delete().eq("meeting_id", meeting.id).eq("part_seq", part.seq);
  if (cleared.error) return false;
  if (passages.length) {
    const { error } = await admin.from("meeting_segments").insert(
      passages.map((p, idx) => ({
        meeting_id: meeting.id,
        company_id: meeting.company_id,
        part_seq: part.seq,
        idx,
        start_ms: p.start,
        end_ms: p.end,
        approximate: !timed,
        speaker: p.speaker ?? null,
        content: p.text.slice(0, 4000),
      })),
    );
    if (error) return false;
  }
  const { error } = await admin.from("meeting_parts").update({ transcribed_at: new Date().toISOString(), error_code: null, claimed_at: null }).eq("id", part.id);
  return !error;
}

/** The transcription separated speakers in this meeting (the page says where its "Personne 1…" come from). */
export async function markSpeakers(meetingId: string): Promise<void> {
  await db().from("meetings").update({ speaker_source: "transcription" }).eq("id", meetingId).is("speaker_source", null);
}

/**
 * A part's transcription failed: tried again once its lease ran out (a few minutes: the provider may be
 * back), or (`final`) never again until the creator retries.
 */
export async function failPart(part: PartRow, code: string, final: boolean): Promise<void> {
  await db()
    .from("meeting_parts")
    .update({ error_code: code.slice(0, 60), ...(final ? { attempts: 3, claimed_at: null } : {}) })
    .eq("id", part.id);
}

/** How far the transcription is: parts, those done, those given up (and the first reason). */
export async function partsProgress(meetingId: string): Promise<{ parts: number; done: number; failed: number; reason: string | null }> {
  const { data } = await db().from("meeting_parts").select("transcribed_at, attempts, error_code").eq("meeting_id", meetingId).limit(10_000);
  const rows = data ?? [];
  const failed = rows.filter((r) => !r.transcribed_at && r.attempts >= 3);
  return { parts: rows.length, done: rows.filter((r) => r.transcribed_at).length, failed: failed.length, reason: failed[0]?.error_code ?? null };
}

/** Moves the meeting on (or marks it failed). Only from the status it was read in, so a deletion or a retry meanwhile wins. */
export async function setMeeting(
  meetingId: string,
  from: MeetingStatus,
  patch: { status?: MeetingStatus; error_code?: string | null; simulated?: boolean },
): Promise<boolean> {
  const { data, error } = await db()
    .from("meetings")
    .update({ ...patch, ...(patch.status && patch.status !== from ? { job_attempts: 0 } : {}) })
    .eq("id", meetingId)
    .eq("status", from)
    .select("id");
  return !error && (data?.length ?? 0) > 0;
}

/** Marks the meeting's transcript as simulated (test mode), whatever its status. */
export async function markSimulated(meetingId: string): Promise<void> {
  await db().from("meetings").update({ simulated: true }).eq("id", meetingId).eq("simulated", false);
}

/** Ends our lease: the next pass may come at once. A pass that moved the work on does not count as a try. */
export async function releaseMeeting(meetingId: string, progressed: boolean): Promise<void> {
  await db()
    .from("meetings")
    .update({ job_locked_at: null, ...(progressed ? { job_attempts: 0 } : {}) })
    .eq("id", meetingId);
}

/** The transcript, in order, for the report (with each passage's speaker, as people corrected it). */
export async function readTranscript(meetingId: string): Promise<{ start: number | null; speaker: string | null; text: string }[]> {
  const out: { start: number | null; speaker: string | null; text: string }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await db()
      .from("meeting_segments")
      .select("start_ms, speaker, content")
      .eq("meeting_id", meetingId)
      .order("part_seq")
      .order("idx")
      .range(from, from + 999);
    for (const s of data ?? []) out.push({ start: s.start_ms, speaker: s.speaker, text: s.content });
    if (!data || data.length < 1000) break;
  }
  return out;
}

/**
 * The report is saved and the meeting is ready; its actions follow the report in the same transaction
 * (`meeting_save_report`: states and owners kept for actions still there). `first`: its first report.
 */
export async function saveReport(meetingId: string, report: MeetingReport, model: string): Promise<{ saved: boolean; first: boolean }> {
  const { data, error } = await db().rpc("meeting_save_report", { p_meeting: meetingId, p_report: report as unknown as Json, p_model: model.slice(0, 100) });
  const row = data?.[0];
  return { saved: !error && row?.saved === true, first: row?.first === true };
}

/**
 * What a workflow started by "Une réunion est terminée" receives: the report and the meeting's facts —
 * the same the creator reads on the page (workflows run with their author's rights: theirs).
 */
export async function meetingForWorkflow(meetingId: string): Promise<{ title: string; date: string; type: string | null; client: string | null; project: string | null; report: MeetingReport | null } | null> {
  const { data } = await db()
    .from("meetings")
    .select("title, started_at, meeting_type, report, client:clients(name), project:projects(name)")
    .eq("id", meetingId)
    .maybeSingle();
  if (!data) return null;
  return {
    title: data.title,
    date: data.started_at,
    type: data.meeting_type,
    client: (data.client as { name: string } | null)?.name ?? null,
    project: (data.project as { name: string } | null)?.name ?? null,
    report: (data.report as unknown as MeetingReport | null) ?? null,
  };
}

/** The creator's credits this period (company and personal limits), as the chat counts them. */
export async function quotaRow(companyId: string, userId: string) {
  const { data } = await db().rpc("workflow_quota_status", { p_company: companyId, p_user: userId });
  return data?.[0] ?? null;
}

/** The company's model rules (allowed models, Auto, default, failover): configuration only. */
export async function modelRows(companyId: string): Promise<CompanyModelRows> {
  const admin = db();
  const [allowed, settings] = await Promise.all([
    admin.from("company_allowed_models").select("model_id").eq("company_id", companyId),
    admin.from("company_ai_settings").select("auto_enabled, default_model_id, model_fallback_enabled").eq("company_id", companyId).maybeSingle(),
  ]);
  return { allowedIds: (allowed.data ?? []).map((r) => r.model_id), settings: settings.data ?? null };
}

/**
 * The Meeting Minutes app as the company runs it: its instructions (the synced built-in row, else the
 * code's), the company's adaptations, its models. Read so the report follows what the app would do.
 */
export async function minutesApp(companyId: string): Promise<{
  instructions: string;
  settings: { instructions_addition: string | null; tone: string | null } | null;
  allowedModels: string[];
  defaultModel: string | null;
  /** The app's instructions per kind of meeting (code) and the company's own per kind (its adaptations). */
  variants: Record<string, string>;
  companyVariants: Record<string, unknown>;
}> {
  const admin = db();
  const { data: agent } = await admin.from("agents").select("id, instructions, allowed_models, default_model").is("company_id", null).eq("builtin_key", "meeting_minutes").maybeSingle();
  const { data: settings } = agent
    ? await admin.from("company_agent_settings").select("instructions_addition, tone, default_model, variants").eq("company_id", companyId).eq("agent_id", agent.id).maybeSingle()
    : { data: null };
  const builtin = builtinAgent("meeting_minutes")!;
  return {
    instructions: agent?.instructions ?? builtin.instructions,
    settings: settings ? { instructions_addition: settings.instructions_addition, tone: settings.tone } : null,
    allowedModels: agent?.allowed_models ?? [],
    defaultModel: settings?.default_model ?? agent?.default_model ?? null,
    variants: builtin.variants ?? {},
    companyVariants: settings?.variants && typeof settings.variants === "object" && !Array.isArray(settings.variants) ? (settings.variants as Record<string, unknown>) : {},
  };
}

/** The categories Hide masks automatically in this company (its settings, else the defaults). */
export async function hideCategories(companyId: string): Promise<Set<AutoCategory>> {
  const { data } = await db().from("company_hide_settings").select("auto_categories").eq("company_id", companyId).maybeSingle();
  if (!data) return new Set(DEFAULT_AUTO_CATEGORIES);
  return new Set(data.auto_categories.filter(isAutoCategory).sort((a, b) => AUTO_CATEGORIES.indexOf(a) - AUTO_CATEGORIES.indexOf(b)));
}

/** Every file of a meeting (after `delete_meeting` succeeded): its recorded parts and its import. */
export async function purgeMeetingFiles(meetingId: string): Promise<number> {
  const storage = db().storage.from(BUCKET);
  let removed = 0;
  for (const folder of ["parts", "source"]) {
    for (;;) {
      const { data, error } = await storage.list(`${meetingId}/${folder}`, { limit: 1000 });
      if (error || !data?.length) break;
      const names = data.filter((o) => o.id).map((o) => `${meetingId}/${folder}/${o.name}`);
      if (!names.length) break;
      const gone = await storage.remove(names);
      if (gone.error) {
        // The meeting is already gone; the clock removes what is left (`sweepMeetingFiles`).
        logEvent("warn", "meeting.files_purge_failed", { count: names.length });
        return removed;
      }
      removed += names.length;
      if (data.length < 1000) break;
    }
  }
  return removed;
}

/**
 * The clock's part of Cendr Meeting (Mission 07's lifecycle): files left without a meeting are removed,
 * imports whose file never arrived are marked failed. Bounded batches; counts only.
 */
export async function sweepMeetings(): Promise<{ orphanFiles: number; abandoned: number }> {
  const admin = db();
  const [orphans, abandoned] = await Promise.all([
    admin.rpc("lifecycle_orphan_meeting_files", { p_limit: 200 }),
    admin.rpc("lifecycle_abandoned_meeting_uploads", { p_hours: 24, p_limit: 200 }),
  ]);
  let orphanFiles = 0;
  const names = (orphans.data ?? []).map((o) => o.name);
  if (names.length) {
    const gone = await admin.storage.from(BUCKET).remove(names);
    if (!gone.error) orphanFiles = names.length;
  }
  return { orphanFiles, abandoned: Number(abandoned.data ?? 0) };
}

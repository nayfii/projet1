import "server-only";
import { cache } from "react";
import type { MemberContext } from "@/lib/auth/guards";
import { createClient, type UserClient } from "@/lib/supabase/server";
import { fakeProviderEnabled, dictationModel } from "@/lib/env";
import { transcriptionModel } from "@/modules/providers/server/registry";
import type { MeetingReport, MeetingSource, MeetingStatus } from "../rules";

/**
 * Reads for the meetings pages, with the person's own session: the database decides what they may see
 * (`private.can_read_meeting`: their own, shared with them, or linked to a client or project they may
 * open). Nothing here uses our server's key.
 */

export type MeetingSummary = {
  id: string;
  title: string;
  source: MeetingSource;
  status: MeetingStatus;
  errorCode: string | null;
  startedAt: string;
  durationMs: number;
  mine: boolean;
  clientName: string | null;
  projectName: string | null;
  shared: boolean;
};

const LIST_COLUMNS = "id, title, source, status, error_code, started_at, duration_ms, created_by, client:clients(name), project:projects(name), shares:meeting_shares(user_id)";

type ListRow = {
  id: string;
  title: string;
  source: string;
  status: string;
  error_code: string | null;
  started_at: string;
  duration_ms: number;
  created_by: string;
  client: { name: string } | null;
  project: { name: string } | null;
  shares: { user_id: string }[];
};

function toSummary(r: ListRow, meId: string): MeetingSummary {
  return {
    id: r.id,
    title: r.title,
    source: r.source as MeetingSource,
    status: r.status as MeetingStatus,
    errorCode: r.error_code,
    startedAt: r.started_at,
    durationMs: r.duration_ms,
    mine: r.created_by === meId,
    clientName: r.client?.name ?? null,
    projectName: r.project?.name ?? null,
    shared: r.shares.length > 0,
  };
}

/** The meetings this person may read in their company, newest first (200 at most; older ones by search later). */
export async function listMeetings(ctx: MemberContext): Promise<MeetingSummary[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("meetings")
    .select(LIST_COLUMNS)
    .eq("company_id", ctx.active.companyId)
    .order("started_at", { ascending: false })
    .limit(200);
  return ((data ?? []) as unknown as ListRow[]).map((r) => toSummary(r, ctx.user.id));
}

export type MeetingSegment = { id: string; position: number; startMs: number | null; endMs: number | null; approximate: boolean; text: string };

export type MeetingDetail = MeetingSummary & {
  clientId: string | null;
  projectId: string | null;
  locale: "fr" | "en";
  endedAt: string | null;
  report: MeetingReport | null;
  reportModel: string | null;
  simulated: boolean;
  segments: MeetingSegment[];
  /** The creator only: parts received and transcribed (the others see the status). */
  parts: { received: number; transcribed: number; nextSeq: number; failed: number } | null;
  sharedWith: { userId: string; name: string }[];
  creatorName: string | null;
  /** The person's own conversations about this meeting, newest first. */
  conversations: { id: string; title: string | null }[];
};

/** One meeting with its transcript and report; null when the person may not read it (a real 404). */
export function getMeeting(ctx: MemberContext, id: string): Promise<MeetingDetail | null> {
  return readMeetingOnce(id, ctx.user.id, ctx.active.companyId);
}

/** Read once per request (the page and its title both need it). */
const readMeetingOnce = cache(async function readMeetingOnce(id: string, meId: string, companyId: string): Promise<MeetingDetail | null> {
  const ctx = { user: { id: meId }, active: { companyId } };
  const supabase = await createClient();
  const { data } = await supabase
    .from("meetings")
    .select(`${LIST_COLUMNS}, client_id, project_id, locale, ended_at, report, report_model, simulated, company_id, creator:profiles!meetings_created_by_fkey(full_name)`)
    .eq("id", id)
    .maybeSingle();
  if (!data || data.company_id !== ctx.active.companyId) return null;
  const row = data as unknown as ListRow & {
    client_id: string | null;
    project_id: string | null;
    locale: string;
    ended_at: string | null;
    report: MeetingReport | null;
    report_model: string | null;
    simulated: boolean;
    creator: { full_name: string | null } | null;
  };
  const mine = row.created_by === ctx.user.id;
  const [segments, parts, shares, conversations] = await Promise.all([
    readSegments(supabase, id),
    mine ? supabase.from("meeting_parts").select("seq, transcribed_at, attempts").eq("meeting_id", id).order("seq").limit(10_000) : Promise.resolve(null),
    supabase.from("meeting_shares").select("user_id, profile:profiles!meeting_shares_user_id_fkey(full_name)").eq("meeting_id", id),
    supabase
      .from("conversations")
      .select("id, title")
      .eq("meeting_id", id)
      .eq("owner_id", ctx.user.id)
      .order("created_at", { ascending: false })
      .limit(5),
  ]);
  const partRows = parts?.data ?? [];
  return {
    ...toSummary(row, ctx.user.id),
    clientId: row.client_id,
    projectId: row.project_id,
    locale: row.locale === "en" ? "en" : "fr",
    endedAt: row.ended_at,
    report: row.report,
    reportModel: row.report_model,
    simulated: row.simulated,
    segments,
    parts: mine
      ? {
          received: partRows.length,
          transcribed: partRows.filter((p) => p.transcribed_at).length,
          failed: partRows.filter((p) => !p.transcribed_at && p.attempts >= 3).length,
          nextSeq: partRows.length ? Math.max(...partRows.map((p) => p.seq)) + 1 : 0,
        }
      : null,
    sharedWith: (shares.data ?? []).map((s) => ({ userId: s.user_id, name: (s.profile as { full_name: string | null } | null)?.full_name ?? "?" })),
    creatorName: row.creator?.full_name ?? null,
    conversations: (conversations.data ?? []).map((c) => ({ id: c.id, title: c.title })),
  };
});

/** The meeting a conversation asks about, for the chat's banner (null: none, or not readable here). */
export async function meetingOfConversation(conversationId: string): Promise<{ id: string; title: string } | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("conversation_meeting", { p_conversation: conversationId });
  const row = error ? null : data?.[0];
  if (!row?.meeting_id) return null;
  const { data: meeting } = await supabase.from("meetings").select("id, title").eq("id", row.meeting_id).maybeSingle();
  return meeting ? { id: meeting.id, title: meeting.title } : null;
}

async function readSegments(supabase: UserClient, meetingId: string): Promise<MeetingSegment[]> {
  const out: MeetingSegment[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase
      .from("meeting_segments")
      .select("id, start_ms, end_ms, approximate, content")
      .eq("meeting_id", meetingId)
      .order("part_seq")
      .order("idx")
      .range(from, from + 999);
    for (const s of data ?? []) out.push({ id: s.id, position: out.length + 1, startMs: s.start_ms, endMs: s.end_ms, approximate: s.approximate, text: s.content });
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** The status a page follows while the work runs (small: no transcript). */
export async function getMeetingStatus(ctx: MemberContext, id: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("meetings")
    .select("id, company_id, status, error_code, duration_ms, created_by, job_locked_at, updated_at")
    .eq("id", id)
    .maybeSingle();
  if (!data || data.company_id !== ctx.active.companyId) return null;
  const mine = data.created_by === ctx.user.id;
  const parts = mine ? await supabase.from("meeting_parts").select("transcribed_at, attempts").eq("meeting_id", id).limit(10_000) : null;
  const rows = parts?.data ?? [];
  return {
    status: data.status as MeetingStatus,
    errorCode: data.error_code,
    durationMs: data.duration_ms,
    mine,
    /** Nobody is working on it right now (no lease, or an old one): the page may start the next pass. */
    idle: !data.job_locked_at || Date.now() - new Date(data.job_locked_at).getTime() > 5 * 60_000,
    parts: mine ? { received: rows.length, transcribed: rows.filter((p) => p.transcribed_at).length } : null,
  };
}

/**
 * Whether speech can be transcribed here: a real key, or test mode (simulated, said so). Without
 * either, the page says what is missing instead of pretending (recordings are still kept).
 */
export function transcriptionAvailability(): "real" | "simulated" | "missing" {
  if (fakeProviderEnabled()) return "simulated";
  return transcriptionModel(dictationModel()) ? "real" : "missing";
}

/** Clients and projects the person may link a meeting to (those they may open). */
export async function linkTargets(ctx: MemberContext) {
  const supabase = await createClient();
  const [clients, projects] = await Promise.all([
    supabase.from("clients").select("id, name, visibility").eq("company_id", ctx.active.companyId).is("archived_at", null).order("name").limit(500),
    supabase.from("projects").select("id, name").eq("company_id", ctx.active.companyId).is("archived_at", null).order("name").limit(200),
  ]);
  const { data: assigned } = await supabase.from("client_assignments").select("client_id").eq("user_id", ctx.user.id);
  const mine = new Set((assigned ?? []).map((a) => a.client_id));
  return {
    clients: (clients.data ?? [])
      .filter((c) => c.visibility === "open" || ctx.active.role === "owner" || mine.has(c.id))
      .map((c) => ({ id: c.id, name: c.name, restricted: c.visibility === "restricted" })),
    projects: (projects.data ?? []).map((p) => ({ id: p.id, name: p.name })),
  };
}

/** Colleagues the meeting may be shared with (active members of the company, not the person). */
export async function shareTargets(ctx: MemberContext) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("company_members")
    .select("user_id, status, profile:profiles!company_members_user_id_fkey(full_name, email)")
    .eq("company_id", ctx.active.companyId)
    .eq("status", "active")
    .limit(500);
  return (data ?? [])
    .filter((m) => m.user_id !== ctx.user.id)
    .map((m) => ({ userId: m.user_id, name: m.profile?.full_name?.trim() || m.profile?.email || "?" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

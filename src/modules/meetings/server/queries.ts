import "server-only";
import { cache } from "react";
import type { MemberContext } from "@/lib/auth/guards";
import { createClient, type UserClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { fakeProviderEnabled, meetingTranscriptionModel } from "@/lib/env";
import { isSpeakerModel } from "@/modules/dictation/server/transcribe";
import type { PluginActionView } from "@/modules/integrations/chat";
import { toActionView } from "@/modules/integrations/server/chat-tools";
import type { PluginActionRow } from "@/modules/integrations/server/store";
import { transcriptionModel } from "@/modules/providers/server/registry";
import { parseComparison, parseFollowUp, parseNextBrief, type Comparison, type FollowUpDraft, type NextBrief } from "../intelligence";
import { isMeetingType, type MeetingReport, type MeetingSource, type MeetingStatus, type MeetingType } from "../rules";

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
  /** Its kind (the report's template); null: a general meeting. */
  meetingType: MeetingType | null;
  /** A report exists (it can be compared with others). */
  hasReport: boolean;
};

const LIST_COLUMNS =
  "id, title, source, status, error_code, started_at, duration_ms, created_by, meeting_type, reported_at, client:clients(name), project:projects(name), shares:meeting_shares(user_id)";

type ListRow = {
  id: string;
  title: string;
  source: string;
  status: string;
  error_code: string | null;
  started_at: string;
  duration_ms: number;
  created_by: string;
  meeting_type: string | null;
  reported_at: string | null;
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
    meetingType: isMeetingType(r.meeting_type) ? r.meeting_type : null,
    hasReport: r.reported_at !== null,
  };
}

/** The rows of `public.meetings_list` (also read inside the home page's "Reprendre"): the list's columns, as `LIST_COLUMNS` reads one meeting. */
export function meetingSummariesFrom(rows: Json | null | undefined, meId: string): MeetingSummary[] {
  return ((rows ?? []) as unknown as ListRow[]).map((r) => toSummary(r, meId));
}

/**
 * The meetings this person may read in their company, newest first (200 at most; older ones by search later; the home
 * page asks for a few): `public.meetings_list`, security invoker.
 */
export async function listMeetings(ctx: MemberContext, limit = 200): Promise<MeetingSummary[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("meetings_list", { p_company: ctx.active.companyId, p_limit: Math.min(Math.max(limit, 1), 200) });
  return meetingSummariesFrom(data, ctx.user.id);
}

export type MeetingSegment = { id: string; position: number; startMs: number | null; endMs: number | null; approximate: boolean; speaker: string | null; text: string };

/** An action of the report with its owner and state (Mission 25); `canToggle`: this person may tick it. */
export type MeetingActionItem = {
  id: string;
  action: string;
  ownerLabel: string | null;
  due: string | null;
  ownerId: string | null;
  ownerName: string | null;
  done: boolean;
  canToggle: boolean;
};

/** What this person made from this meeting (theirs only): follow-up draft, next-meeting brief, comparison. */
export type MeetingOutputs = {
  followUp: (FollowUpDraft & { edited: boolean; simulated: boolean; updatedAt: string }) | null;
  nextBrief: (NextBrief & { simulated: boolean; updatedAt: string }) | null;
  comparison: (Comparison & { meetings: { id: string; title: string; date: string }[]; simulated: boolean; updatedAt: string }) | null;
};

export type MeetingDetail = MeetingSummary & {
  clientId: string | null;
  projectId: string | null;
  locale: "fr" | "en";
  endedAt: string | null;
  report: MeetingReport | null;
  reportModel: string | null;
  simulated: boolean;
  /** Where its speakers came from (the transcription, the imported file), or none. */
  speakerSource: "transcription" | "file" | null;
  segments: MeetingSegment[];
  actions: MeetingActionItem[];
  outputs: MeetingOutputs;
  /** Writes this person asked for from this meeting (its follow-up sent), newest first: their cards. */
  cards: PluginActionView[];
  /** The creator only: parts received and transcribed (the others see the status). */
  parts: { received: number; transcribed: number; nextSeq: number; failed: number } | null;
  sharedWith: { userId: string; name: string }[];
  creatorName: string | null;
  /** The person's own conversations about this meeting, newest first. */
  conversations: { id: string; title: string | null }[];
};

const PLUGIN_ACTION_COLUMNS =
  "id, company_id, conversation_id, message_id, meeting_id, requester_id, connection_id, provider, capability, input, spans, status, result, error, expires_at, created_at, connection:integration_connections(account_label)";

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
    .select(`${LIST_COLUMNS}, client_id, project_id, locale, ended_at, report, report_model, simulated, speaker_source, company_id, creator:profiles!meetings_created_by_fkey(full_name)`)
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
    speaker_source: string | null;
    creator: { full_name: string | null } | null;
  };
  const mine = row.created_by === ctx.user.id;
  const [segments, parts, shares, conversations, actions, outputs, cards] = await Promise.all([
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
    supabase
      .from("meeting_actions")
      .select("id, position, action, owner_label, due, owner_id, done_at, owner:profiles!meeting_actions_owner_id_fkey(full_name, email)")
      .eq("meeting_id", id)
      .order("position")
      .limit(100),
    readOutputs(supabase, id, ctx.user.id),
    supabase.from("chat_plugin_actions").select(PLUGIN_ACTION_COLUMNS).eq("meeting_id", id).order("created_at", { ascending: false }).limit(5),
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
    speakerSource: row.speaker_source === "transcription" || row.speaker_source === "file" ? row.speaker_source : null,
    segments,
    actions: (actions.data ?? []).map((a) => {
      const owner = a.owner as { full_name: string | null; email: string } | null;
      return {
        id: a.id,
        action: a.action,
        ownerLabel: a.owner_label,
        due: a.due,
        ownerId: a.owner_id,
        ownerName: owner ? owner.full_name?.trim() || owner.email : null,
        done: a.done_at !== null,
        canToggle: mine || a.owner_id === ctx.user.id,
      };
    }),
    outputs,
    cards: (cards.data ?? []).map((c) => {
      const card = c as unknown as PluginActionRow & { connection: { account_label: string | null } | null };
      return toActionView(card, card.connection?.account_label ?? null);
    }),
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
      .select("id, start_ms, end_ms, approximate, speaker, content")
      .eq("meeting_id", meetingId)
      .order("part_seq")
      .order("idx")
      .range(from, from + 999);
    for (const s of data ?? []) out.push({ id: s.id, position: out.length + 1, startMs: s.start_ms, endMs: s.end_ms, approximate: s.approximate, speaker: s.speaker, text: s.content });
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** This person's follow-up draft, next-meeting brief and comparison made from this meeting (RLS: theirs). */
async function readOutputs(supabase: UserClient, meetingId: string, meId: string): Promise<MeetingOutputs> {
  const { data } = await supabase
    .from("meeting_outputs")
    .select("kind, meeting_ids, content, simulated, edited, updated_at")
    .eq("meeting_id", meetingId)
    .eq("user_id", meId)
    .limit(3);
  const of = (kind: string) => (data ?? []).find((o) => o.kind === kind);
  const follow = of("follow_up");
  const brief = of("next_brief");
  const compare = of("comparison");
  const followUp = follow ? parseFollowUp(follow.content) : null;
  const nextBrief = brief ? parseNextBrief(brief.content) : null;
  const comparison = compare ? parseComparison(compare.content) : null;
  let compared: { id: string; title: string; date: string }[] = [];
  if (compare && comparison) {
    const { data: rows } = await supabase.from("meetings").select("id, title, started_at").in("id", compare.meeting_ids);
    compared = (rows ?? []).map((m) => ({ id: m.id, title: m.title, date: m.started_at })).sort((a, b) => a.date.localeCompare(b.date));
  }
  return {
    followUp: follow && followUp ? { ...followUp, edited: follow.edited, simulated: follow.simulated, updatedAt: follow.updated_at } : null,
    nextBrief: brief && nextBrief ? { ...nextBrief, simulated: brief.simulated, updatedAt: brief.updated_at } : null,
    comparison: compare && comparison ? { ...comparison, meetings: compared, simulated: compare.simulated, updatedAt: compare.updated_at } : null,
  };
}

/** Colleagues an action may be assigned to: active members who may read the meeting (its creator asks). */
export async function actionAssignees(meetingId: string): Promise<{ userId: string; name: string }[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("meeting_assignees", { p_meeting: meetingId });
  return (data ?? []).map((r) => ({ userId: r.user_id, name: r.name }));
}

export type MyMeetingAction = { id: string; action: string; due: string | null; meetingId: string; meetingTitle: string; meetingDate: string };

/** The rows of `public.meeting_actions_of_mine`, newest meetings first (also read inside the home page's "Aujourd'hui"). */
export function myMeetingActionsFrom(rows: Json | null | undefined): MyMeetingAction[] {
  type Row = { id: string; action: string; due: string | null; meeting: { id: string; title: string; started_at: string } };
  return ((rows ?? []) as unknown as Row[])
    .map((a) => ({ id: a.id, action: a.action, due: a.due, meetingId: a.meeting.id, meetingTitle: a.meeting.title, meetingDate: a.meeting.started_at }))
    .sort((a, b) => b.meetingDate.localeCompare(a.meetingDate));
}

/**
 * "Mes actions de réunions": the actions assigned to this person, not done yet, in meetings they may still
 * read (RLS), newest meetings first (`public.meeting_actions_of_mine`). Data only — the home page (Mission 26) lists
 * the same.
 */
export async function myMeetingActions(ctx: MemberContext, limit = 50): Promise<MyMeetingAction[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("meeting_actions_of_mine", { p_company: ctx.active.companyId, p_limit: limit });
  return myMeetingActionsFrom(data);
}

/** Logs that a colleague opened the meeting (access audit; the creator's own visits are not logged). */
export async function logMeetingView(meetingId: string): Promise<void> {
  const supabase = await createClient();
  await supabase.rpc("log_meeting_view", { p_meeting: meetingId });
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
  return transcriptionModel(meetingTranscriptionModel()) ? "real" : "missing";
}

/**
 * Whether recordings get "Personne 1 / Personne 2" from the transcription: its model separates speakers
 * (simulated in test mode). Otherwise passages are assigned by hand only.
 */
export function speakerSeparation(): "model" | "simulated" | "none" {
  if (fakeProviderEnabled()) return "simulated";
  return isSpeakerModel(meetingTranscriptionModel()) ? "model" : "none";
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

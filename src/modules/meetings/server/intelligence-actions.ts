"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { memberOrNull, type MemberContext } from "@/lib/auth/guards";
import { fakeProviderEnabled } from "@/lib/env";
import { toErrorCode, type ActionResult, type ErrorCode } from "@/lib/errors";
import { logEvent } from "@/lib/log";
import { createClient, type UserClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { adaptedBuiltin } from "@/modules/agents/server/queries";
import { autoSpans, neutralizePlaceholders } from "@/modules/hide/mask";
import { createEphemeralMasker, getHideSettings, loadDetectionLists } from "@/modules/hide/server/masker";
import type { PluginActionView } from "@/modules/integrations/chat";
import { proposeMeetingWrite } from "@/modules/integrations/server/meeting-writes";
import { runMemoryTask } from "@/modules/memory/server/ai-tasks";
import { rateLimitedResult, takeRateLimit } from "@/modules/usage/server/rate-limit";
import {
  COMPARE_MAX,
  compareSystem,
  editedFollowUp,
  followUpSystem,
  minutesMaterial,
  nextBriefSystem,
  parseComparison,
  parseFollowUp,
  parseNextBrief,
  type Comparison,
  type FollowUpDraft,
  type NextBrief,
} from "../intelligence";
import { cleanSpeaker, MEETING_TYPES, type MeetingReport } from "../rules";
import { runMeetingJobs } from "./jobs";

/**
 * Cendr Meeting, step B (Mission 25, docs/MEETINGS.md "Step B"): what a person does with a meeting once it
 * is transcribed. Every write is a database function that checks the caller (migration 20261129950001):
 * the creator corrects speakers, picks the kind of meeting and assigns actions; the creator or an action's
 * owner ticks it; whoever may read the meeting makes a follow-up, the next meeting's brief or a comparison
 * (their own, `meeting_outputs`). Each AI task reads the REPORTS (never the transcripts), masked by Hide on
 * our server (placeholders to the model, real values back), delimited as data, through the engine
 * (`runMemoryTask` → `callModel`: the company's models, the person's credits, charged as "meeting"), with a
 * per-person rate limit (`meeting_ai`). Nothing is ever sent: "Envoyer" makes a confirmation card.
 */

type AiError = ErrorCode | "quota_exceeded" | "no_model_available" | "provider_error" | "provider_restricted" | "no_report";
export type MeetingAiResult<T> = { ok: true; data: T } | { ok: false; error: AiError; fields?: Record<string, string> };

const id = z.uuid();

// ─── Speakers ─────────────────────────────────────────────────────────────────

/** A speaker for these passages (empty: nobody). The creator only (checked in SQL). */
export async function setSpeakerAction(input: { meetingId: string; segmentIds: string[]; speaker: string | null }): Promise<ActionResult<{ count: number }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ meetingId: id, segmentIds: z.array(id).min(1).max(500), speaker: z.string().max(200).nullable() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const limit = await takeRateLimit("meeting", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase);
  if (!limit.ok) return rateLimitedResult(limit.retryAfter);
  const { data, error } = await supabase.rpc("set_meeting_speaker", {
    p_meeting: parsed.data.meetingId,
    p_segments: parsed.data.segmentIds,
    p_speaker: cleanSpeaker(parsed.data.speaker) ?? "",
  });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath(`/meetings/${parsed.data.meetingId}`);
  return { ok: true, data: { count: data ?? 0 } };
}

/** Renames a speaker everywhere in the meeting at once (empty: nobody). The creator only. */
export async function renameSpeakerAction(input: { meetingId: string; from: string; to: string }): Promise<ActionResult<{ count: number }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ meetingId: id, from: z.string().trim().min(1).max(80), to: z.string().max(200) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const limit = await takeRateLimit("meeting", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase);
  if (!limit.ok) return rateLimitedResult(limit.retryAfter);
  const { data, error } = await supabase.rpc("rename_meeting_speaker", { p_meeting: parsed.data.meetingId, p_from: parsed.data.from, p_to: cleanSpeaker(parsed.data.to) ?? "" });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath(`/meetings/${parsed.data.meetingId}`);
  return { ok: true, data: { count: data ?? 0 } };
}

// ─── The kind of meeting (the report's template) ──────────────────────────────

/**
 * Picks the kind of meeting, before or after it. When its report is ready, the report is written again
 * with that kind's template, in the background, charged to the creator like any report.
 */
export async function setMeetingTypeAction(input: { meetingId: string; type: string | null }): Promise<ActionResult<{ status: string }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ meetingId: id, type: z.enum(MEETING_TYPES).nullable() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const limit = await takeRateLimit("meeting_ai", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase);
  if (!limit.ok) return rateLimitedResult(limit.retryAfter);
  const { data, error } = await supabase.rpc("set_meeting_type", { p_meeting: parsed.data.meetingId, p_type: parsed.data.type as string });
  if (error) return { ok: false, error: toErrorCode(error) };
  if (data === "summarizing") after(() => runMeetingJobs({ meetingId: parsed.data.meetingId }));
  revalidatePath(`/meetings/${parsed.data.meetingId}`);
  revalidatePath("/meetings");
  return { ok: true, data: { status: data ?? "" } };
}

// ─── Actions from the report ──────────────────────────────────────────────────

/** Done or not done: the meeting's creator, or the colleague the action is assigned to. */
export async function setActionDoneAction(input: { actionId: string; done: boolean }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ actionId: id, done: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("set_meeting_action_done", { p_action: parsed.data.actionId, p_done: parsed.data.done });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/meetings", "layout");
  // The home page lists the same actions ("Aujourd'hui", Mission 26).
  revalidatePath("/");
  return { ok: true };
}

/** Assigns an action to a colleague who may read the meeting (null: nobody). The creator only. */
export async function assignActionAction(input: { actionId: string; ownerId: string | null }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ actionId: id, ownerId: id.nullable() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("assign_meeting_action", { p_action: parsed.data.actionId, p_owner: parsed.data.ownerId as string });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/meetings", "layout");
  return { ok: true };
}

// ─── AI work from the reports ─────────────────────────────────────────────────

type ReadMeeting = { id: string; title: string; date: string; type: string | null; report: MeetingReport; actions: { action: string; owner: string | null; due: string | null; done: boolean }[] };

/** Meetings this person may read (RLS), in their company, with a report and its actions' state; null if any is missing. */
async function readReports(supabase: UserClient, ctx: MemberContext, ids: string[]): Promise<ReadMeeting[] | null> {
  const [{ data: rows }, { data: actions }] = await Promise.all([
    supabase.from("meetings").select("id, company_id, title, started_at, meeting_type, report").in("id", ids),
    supabase
      .from("meeting_actions")
      .select("meeting_id, position, action, owner_label, due, done_at, owner:profiles!meeting_actions_owner_id_fkey(full_name)")
      .in("meeting_id", ids)
      .order("position")
      .limit(500),
  ]);
  const found = (rows ?? []).filter((r) => r.company_id === ctx.active.companyId && r.report);
  if (found.length !== ids.length) return null;
  return found
    .map((r) => ({
      id: r.id,
      title: r.title,
      date: r.started_at,
      type: r.meeting_type,
      report: r.report as unknown as MeetingReport,
      actions: (actions ?? [])
        .filter((a) => a.meeting_id === r.id)
        .map((a) => ({ action: a.action, owner: (a.owner as { full_name: string | null } | null)?.full_name?.trim() || a.owner_label, due: a.due, done: a.done_at !== null })),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * One AI task over meetings' minutes: masked by Hide on our server (the company's lists and categories;
 * the same placeholder for the same value across meetings), delimited as data, then the real values put
 * back in what the model wrote.
 */
async function runOnMinutes(supabase: UserClient, ctx: MemberContext, system: string, material: string): Promise<{ ok: true; text: string } | { ok: false; error: AiError }> {
  const [lists, settings] = await Promise.all([loadDetectionLists(supabase, ctx), getHideSettings(supabase, ctx.active.companyId)]);
  const masker = createEphemeralMasker(lists);
  const text = neutralizePlaceholders(material);
  const [{ masked }] = await masker.mask([{ text, spans: autoSpans(masker.detect(text), new Set(settings.autoCategories)) }]);
  const result = await runMemoryTask(supabase, ctx, { system, user: masked, feature: "meeting", data: "meeting" });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, text: masker.restore(result.text) };
}

async function begin(): Promise<{ ctx: MemberContext; supabase: UserClient; locale: "fr" | "en" } | { error: MeetingAiResult<never> }> {
  const ctx = await memberOrNull();
  if (!ctx) return { error: { ok: false, error: "forbidden" } };
  const supabase = await createClient();
  const limit = await takeRateLimit("meeting_ai", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase);
  if (!limit.ok) return { error: rateLimitedResult(limit.retryAfter) };
  return { ctx, supabase, locale: (await getLocale()) === "en" ? "en" : "fr" };
}

async function save(supabase: UserClient, kind: "follow_up" | "next_brief" | "comparison", meetings: string[], content: object, edited = false): Promise<ErrorCode | null> {
  const { error } = await supabase.rpc("save_meeting_output", {
    p_kind: kind,
    p_meetings: meetings,
    p_content: content as unknown as Json,
    p_simulated: fakeProviderEnabled(),
    p_edited: edited,
  });
  return error ? toErrorCode(error) : null;
}

/** The follow-up e-mail, from the report: a draft the person copies or edits; never sent from here. */
export async function makeFollowUpAction(input: { meetingId: string }): Promise<MeetingAiResult<FollowUpDraft>> {
  const parsed = z.object({ meetingId: id }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const started = await begin();
  if ("error" in started) return started.error;
  const { ctx, supabase, locale } = started;
  const [meetings, mail] = await Promise.all([readReports(supabase, ctx, [parsed.data.meetingId]), adaptedBuiltin(supabase, ctx.active.companyId, "email_responder")]);
  if (!meetings) return { ok: false, error: "no_report" };
  const result = await runOnMinutes(supabase, ctx, followUpSystem(locale, mail?.tone ?? null), minutesMaterial(meetings[0]));
  if (!result.ok) return result;
  const draft = parseFollowUp(result.text);
  if (!draft) return { ok: false, error: "provider_error" };
  const failed = await save(supabase, "follow_up", [parsed.data.meetingId], draft);
  if (failed) return { ok: false, error: failed };
  logEvent("info", "meeting.follow_up", { meeting: parsed.data.meetingId });
  return { ok: true, data: draft };
}

/** The person's edits to their follow-up draft (no AI). */
export async function saveFollowUpAction(input: { meetingId: string; subject: string; body: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ meetingId: id, subject: z.string().max(250), body: z.string().max(20_000) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const draft = editedFollowUp(parsed.data);
  if (!draft) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { data: current } = await supabase.from("meeting_outputs").select("simulated").eq("meeting_id", parsed.data.meetingId).eq("user_id", ctx.user.id).eq("kind", "follow_up").maybeSingle();
  const { error } = await supabase.rpc("save_meeting_output", {
    p_kind: "follow_up",
    p_meetings: [parsed.data.meetingId],
    p_content: draft as unknown as Json,
    p_simulated: current?.simulated ?? false,
    p_edited: true,
  });
  if (error) return { ok: false, error: toErrorCode(error) };
  return { ok: true };
}

/** Prepares the next meeting: open questions, actions due, what to follow up (Meeting Prep's instructions where they fit). */
export async function makeNextBriefAction(input: { meetingId: string }): Promise<MeetingAiResult<NextBrief>> {
  const parsed = z.object({ meetingId: id }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const started = await begin();
  if ("error" in started) return started.error;
  const { ctx, supabase, locale } = started;
  const [meetings, prep] = await Promise.all([readReports(supabase, ctx, [parsed.data.meetingId]), adaptedBuiltin(supabase, ctx.active.companyId, "meeting_prep")]);
  if (!meetings) return { ok: false, error: "no_report" };
  const result = await runOnMinutes(supabase, ctx, nextBriefSystem(prep?.instructions ?? "", locale), minutesMaterial(meetings[0]));
  if (!result.ok) return result;
  const brief = parseNextBrief(result.text);
  if (!brief) return { ok: false, error: "provider_error" };
  const failed = await save(supabase, "next_brief", [parsed.data.meetingId], brief);
  if (failed) return { ok: false, error: failed };
  logEvent("info", "meeting.next_brief", { meeting: parsed.data.meetingId });
  return { ok: true, data: brief };
}

/** Compares this meeting with others the person may read: what changed in decisions, actions and open questions. */
export async function compareMeetingsAction(input: { meetingId: string; others: string[] }): Promise<MeetingAiResult<Comparison>> {
  const parsed = z.object({ meetingId: id, others: z.array(id).min(1).max(COMPARE_MAX - 1) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const ids = [parsed.data.meetingId, ...parsed.data.others.filter((o) => o !== parsed.data.meetingId)];
  if (new Set(ids).size !== ids.length || ids.length < 2) return { ok: false, error: "validation" };
  const started = await begin();
  if ("error" in started) return started.error;
  const { ctx, supabase, locale } = started;
  const meetings = await readReports(supabase, ctx, ids);
  if (!meetings) return { ok: false, error: "no_report" };
  const material = meetings.map((m, i) => `## Meeting ${i + 1}\n${minutesMaterial(m)}`).join("\n\n");
  const result = await runOnMinutes(supabase, ctx, compareSystem(locale), material);
  if (!result.ok) return result;
  const comparison = parseComparison(result.text);
  if (!comparison) return { ok: false, error: "provider_error" };
  const failed = await save(supabase, "comparison", ids, comparison);
  if (failed) return { ok: false, error: failed };
  logEvent("info", "meeting.compared", { meeting: parsed.data.meetingId, meetings: ids.length });
  return { ok: true, data: comparison };
}

// ─── "Envoyer": through the person's connected mailbox, after their confirmation ─

/**
 * The follow-up as a confirmation card (Mission 18's): exactly what will be sent, through the person's own
 * mailbox; nothing leaves before they confirm the card. Rate limit: `plugin`, like the chat's proposals.
 */
export async function proposeFollowUpSendAction(input: {
  meetingId: string;
  connectionId: string;
  capability: string;
  to: string[];
  subject: string;
  body: string;
}): Promise<MeetingAiResult<PluginActionView>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z
    .object({ meetingId: id, connectionId: id, capability: z.string().max(80), to: z.array(z.string().max(320)).min(1).max(20), subject: z.string().max(250), body: z.string().max(20_000) })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const limit = await takeRateLimit("plugin", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase);
  if (!limit.ok) return rateLimitedResult(limit.retryAfter);
  // The person must still be able to read the meeting (RLS); the card is readable only while they can.
  const { data: meeting } = await supabase.from("meetings").select("id, company_id").eq("id", parsed.data.meetingId).maybeSingle();
  if (!meeting || meeting.company_id !== ctx.active.companyId) return { ok: false, error: "not_found" };
  const result = await proposeMeetingWrite({
    supabase,
    ctx,
    meetingId: meeting.id,
    connectionId: parsed.data.connectionId,
    capability: parsed.data.capability,
    input: { to: parsed.data.to, subject: parsed.data.subject, body: parsed.data.body },
  });
  if (!result.ok) return { ok: false, error: result.error, fields: result.fields ? { fields: result.fields.join(",") } : undefined };
  revalidatePath(`/meetings/${meeting.id}`);
  return { ok: true, data: result.action };
}

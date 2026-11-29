"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { toErrorCode, type ActionResult } from "@/lib/errors";
import { logEvent } from "@/lib/log";
import { defaultChoice, getCompanyModels } from "@/modules/providers/server/models";
import { rateLimitedResult, takeRateLimit } from "@/modules/usage/server/rate-limit";
import { runMeetingJobs } from "./jobs";
import { purgeMeetingFiles } from "./job-data";

/**
 * What a person does with a meeting (docs/MEETINGS.md). Every write is a database function that checks
 * the caller first (`*_meeting` in migration 20261129700001): only the creator records, imports, links,
 * shares and deletes. Background work (transcription, report) starts after the answer (`after()`).
 */

const titleSchema = z.string().trim().min(1).max(200);

/** A new meeting: recorded here (its page then records), or imported (the browser sends the file next). */
export async function createMeetingAction(input: {
  source: "recording" | "audio" | "video" | "transcript";
  title?: string | null;
  media?: { name: string; size: number; type: string; durationMs: number | null } | null;
}): Promise<ActionResult<{ id: string }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z
    .object({
      source: z.enum(["recording", "audio", "video", "transcript"]),
      title: z.string().trim().max(200).nullish(),
      media: z
        .object({ name: z.string().max(255), size: z.number().int().min(0).max(1_000_000_000), type: z.string().max(100), durationMs: z.number().int().min(0).max(36_000_000).nullable() })
        .nullish(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const limit = await takeRateLimit("meeting", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase);
  if (!limit.ok) return rateLimitedResult(limit.retryAfter);
  const locale = (await getLocale()) === "en" ? "en" : "fr";
  const t = await getTranslations("meetings");
  const title =
    parsed.data.title?.trim() ||
    (parsed.data.media?.name ? parsed.data.media.name.replace(/\.[a-z0-9]{2,5}$/i, "").slice(0, 200) : t("defaultTitle", { date: new Date() }));
  const { data, error } = await supabase.rpc("create_meeting", {
    p_company: ctx.active.companyId,
    p_title: title,
    p_source: parsed.data.source,
    p_locale: locale,
    p_media: parsed.data.media ? { name: parsed.data.media.name, size: parsed.data.media.size, type: parsed.data.media.type, duration_ms: parsed.data.media.durationMs } : null,
  });
  if (error || !data) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/meetings");
  return { ok: true, data: { id: data } };
}

export async function renameMeetingAction(input: { meetingId: string; title: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ meetingId: z.uuid(), title: titleSchema }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("rename_meeting", { p_meeting: parsed.data.meetingId, p_title: parsed.data.title });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath(`/meetings/${parsed.data.meetingId}`);
  return { ok: true };
}

/** Links to a client or a project (or unlinks): everyone who may open it then reads the meeting. */
export async function linkMeetingAction(input: { meetingId: string; clientId: string | null; projectId: string | null }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ meetingId: z.uuid(), clientId: z.uuid().nullable(), projectId: z.uuid().nullable() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("link_meeting", {
    p_meeting: parsed.data.meetingId,
    p_client: parsed.data.clientId as string,
    p_project: parsed.data.projectId as string,
  });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath(`/meetings/${parsed.data.meetingId}`);
  revalidatePath("/meetings");
  return { ok: true };
}

export async function shareMeetingAction(input: { meetingId: string; userIds: string[] }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ meetingId: z.uuid(), userIds: z.array(z.uuid()).max(50) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("share_meeting", { p_meeting: parsed.data.meetingId, p_users: parsed.data.userIds });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath(`/meetings/${parsed.data.meetingId}`);
  return { ok: true };
}

/** Tries a failed transcription or report again (a provider back, a key set, credits added). */
export async function retryMeetingAction(input: { meetingId: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ meetingId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const limit = await takeRateLimit("meeting", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase);
  if (!limit.ok) return rateLimitedResult(limit.retryAfter);
  const { error } = await supabase.rpc("retry_meeting", { p_meeting: parsed.data.meetingId });
  if (error) return { ok: false, error: toErrorCode(error) };
  after(() => runMeetingJobs({ meetingId: parsed.data.meetingId }));
  revalidatePath(`/meetings/${parsed.data.meetingId}`);
  return { ok: true };
}

/**
 * Deletes the meeting: its audio, transcript, report and the quotes of it under past answers (database
 * function, then our server removes its files; the clock removes any it missed).
 */
export async function deleteMeetingAction(input: { meetingId: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ meetingId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("delete_meeting", { p_meeting: parsed.data.meetingId });
  if (error) return { ok: false, error: toErrorCode(error) };
  const removed = await purgeMeetingFiles(parsed.data.meetingId);
  logEvent("info", "meeting.deleted", { meeting: parsed.data.meetingId, files: removed });
  revalidatePath("/meetings");
  return { ok: true };
}

/**
 * "Poser une question": the person's latest conversation about this meeting, or a new one linked to it
 * (and to its client, so the client's rights and memory apply). Its transcript is then a source the AI
 * reads at each answer, as long as everyone in the conversation may read the meeting.
 */
export async function askAboutMeetingAction(input: { meetingId: string; fresh?: boolean }): Promise<ActionResult<{ conversationId: string }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ meetingId: z.uuid(), fresh: z.boolean().optional() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { data: meeting } = await supabase
    .from("meetings")
    .select("id, title, client_id, company_id, project:projects(client_id)")
    .eq("id", parsed.data.meetingId)
    .maybeSingle();
  if (!meeting || meeting.company_id !== ctx.active.companyId) return { ok: false, error: "not_found" };
  if (!parsed.data.fresh) {
    const { data: existing } = await supabase
      .from("conversations")
      .select("id")
      .eq("meeting_id", meeting.id)
      .eq("owner_id", ctx.user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existing) return { ok: true, data: { conversationId: existing.id } };
  }
  const t = await getTranslations("meetings");
  const models = await getCompanyModels(ctx.active.companyId);
  const clientId = meeting.client_id ?? (meeting.project as { client_id: string | null } | null)?.client_id ?? null;
  const { data, error } = await supabase
    .from("conversations")
    .insert({
      company_id: ctx.active.companyId,
      client_id: clientId,
      meeting_id: meeting.id,
      title: t("conversationTitle", { title: meeting.title }).slice(0, 200),
      model_choice: defaultChoice(models),
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/chat", "layout");
  return { ok: true, data: { conversationId: data.id } };
}

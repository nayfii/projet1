"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { memberOrNull } from "@/lib/auth/guards";
import { toErrorCode, type ActionResult } from "@/lib/errors";
import { getTimelineMessages } from "@/modules/conversations/server/queries";
import { draftClientHandover, draftConversationHandover, HANDOVER_SECTIONS } from "./handover";
import { getConversationPeople } from "./queries";
import { completeFork } from "./fork";
import { PARTICIPANT_RIGHTS, type ParticipantRight } from "../rights";
import type { MemoryKind } from "@/modules/memory/types";

/**
 * Adds colleagues to a conversation with a right (read only, participate, manage participants).
 * `fromSeq`: first message they will see (null = from now). Re-checked in SQL.
 */
export async function addParticipantsAction(input: {
  conversationId: string;
  userIds: string[];
  fromSeq: number | null;
  role?: ParticipantRight;
}): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z
    .object({
      conversationId: z.uuid(),
      userIds: z.array(z.uuid()).min(1).max(20),
      fromSeq: z.number().int().min(1).nullable(),
      role: z.enum(PARTICIPANT_RIGHTS).default("participant"),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_conversation_participants", {
    p_conversation: parsed.data.conversationId,
    p_users: parsed.data.userIds,
    p_from_seq: parsed.data.fromSeq ?? undefined,
    p_role: parsed.data.role,
  });
  if (error) return { ok: false, error: toErrorCode(error) };
  return { ok: true };
}

/** Changes a participant's right (managers and the owner only; never the owner's). */
export async function setParticipantRightAction(input: { conversationId: string; userId: string; role: ParticipantRight }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ conversationId: z.uuid(), userId: z.uuid(), role: z.enum(PARTICIPANT_RIGHTS) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("set_participant_role", {
    p_conversation: parsed.data.conversationId,
    p_user: parsed.data.userId,
    p_role: parsed.data.role,
  });
  if (error) return { ok: false, error: toErrorCode(error) };
  return { ok: true };
}

/** Removes someone from a conversation (managers and the owner only). */
export async function removeParticipantAction(input: { conversationId: string; userId: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ conversationId: z.uuid(), userId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("remove_conversation_participant", {
    p_conversation: parsed.data.conversationId,
    p_user: parsed.data.userId,
  });
  if (error) return { ok: false, error: toErrorCode(error) };
  return { ok: true };
}

export async function leaveConversationAction(input: { conversationId: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ conversationId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("leave_conversation", { p_conversation: parsed.data.conversationId });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/chat", "layout");
  return { ok: true };
}

/**
 * What a transfer tells the sender: whether the AI drafted the handover file, the sender's own copy (a
 * conversation forks; null for a client), and `aiSkipped: "provider_restricted"` when the AI did not
 * draft it because the client's memory is kept away from every AI the company could use.
 */
export type TransferOutcome = { aiGenerated: boolean; copyId: string | null; aiSkipped?: "provider_restricted" };

/**
 * Gives the conversation to a colleague, with a handover file drafted by the AI (the transfer happens
 * even if the AI cannot draft it: the recipient then writes it). The conversation forks: the
 * recipient continues it, the sender keeps a private copy up to now and never sees what follows.
 */
export async function transferConversationAction(input: {
  conversationId: string;
  toUserId: string;
}): Promise<ActionResult<TransferOutcome>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ conversationId: z.uuid(), toUserId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { data: conversation } = await supabase
    .from("conversations")
    .select("owner_id")
    .eq("id", parsed.data.conversationId)
    .eq("company_id", ctx.active.companyId)
    .maybeSingle();
  if (!conversation) return { ok: false, error: "not_found" };
  if (conversation.owner_id !== ctx.user.id) return { ok: false, error: "owner_only" };

  const sections = await draftConversationHandover(supabase, ctx, parsed.data.conversationId);
  const { data, error } = await supabase.rpc("transfer_conversation", {
    p_conversation: parsed.data.conversationId,
    p_to: parsed.data.toUserId,
    p_sections: sections ?? {},
    p_ai_generated: sections !== null,
  });
  if (error) return { ok: false, error: toErrorCode(error) };
  const fork = forkResult(data);
  if (fork) await completeFork({ from: parsed.data.conversationId, copy: fork.copy, messages: fork.messages });
  revalidatePath("/chat", "layout");
  return { ok: true, data: { aiGenerated: sections !== null, copyId: fork?.copy ?? null } };
}

/** Hands a restricted client over to a colleague (assignment, own conversations about it, handover file). */
export async function transferClientAction(input: { clientId: string; toUserId: string }): Promise<ActionResult<TransferOutcome>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ clientId: z.uuid(), toUserId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { data: assigned } = await supabase
    .from("client_assignments")
    .select("client_id")
    .eq("client_id", parsed.data.clientId)
    .eq("user_id", ctx.user.id)
    .maybeSingle();
  if (!assigned) return { ok: false, error: "not_found" };

  const { sections, restricted } = await draftClientHandover(supabase, ctx, parsed.data.clientId);
  const { error } = await supabase.rpc("transfer_client", {
    p_client: parsed.data.clientId,
    p_to: parsed.data.toUserId,
    p_sections: sections ?? {},
    p_ai_generated: sections !== null,
  });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/clients", "layout");
  revalidatePath("/chat", "layout");
  return { ok: true, data: { aiGenerated: sections !== null, copyId: null, ...(restricted ? { aiSkipped: "provider_restricted" as const } : {}) } };
}

/** The recipient edits the handover file. */
export async function updateHandoverAction(input: { handoverId: string; sections: Record<string, string> }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const section = z.string().max(8000);
  const parsed = z
    .object({ handoverId: z.uuid(), sections: z.object(Object.fromEntries(HANDOVER_SECTIONS.map((k) => [k, section])) as Record<(typeof HANDOVER_SECTIONS)[number], typeof section>) })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("handovers")
    .update({ sections: parsed.data.sections, edited_at: new Date().toISOString() })
    .eq("id", parsed.data.handoverId)
    .select("conversation_id, client_id")
    .maybeSingle();
  if (error) return { ok: false, error: toErrorCode(error) };
  if (!data) return { ok: false, error: "not_found" };
  if (data.conversation_id) revalidatePath(`/chat/${data.conversation_id}`);
  if (data.client_id) revalidatePath(`/clients/${data.client_id}`);
  return { ok: true };
}

/** Real time: messages a colleague posted (or an answer they asked for), as this person may see them. */
export async function loadTimelineMessagesAction(input: { conversationId: string; ids: string[] }) {
  const ctx = await memberOrNull();
  if (!ctx) return [];
  const parsed = z.object({ conversationId: z.uuid(), ids: z.array(z.uuid()).min(1).max(50) }).safeParse(input);
  if (!parsed.success) return [];
  return getTimelineMessages(parsed.data.conversationId, parsed.data.ids);
}

/** Real time: the participants after someone joined or left. */
export async function loadParticipantsAction(input: { conversationId: string }) {
  const ctx = await memberOrNull();
  if (!ctx) return [];
  const parsed = z.object({ conversationId: z.uuid() }).safeParse(input);
  if (!parsed.success) return [];
  return getConversationPeople(parsed.data.conversationId);
}

/** A memory a colleague may not read: its kind and whose it is (client, team or project; none for the company). */
export type HistoryWarning = { kind: MemoryKind; name: string | null; userIds: string[] };

/**
 * Before sharing history or transferring: memories cited in the messages the colleagues would see
 * that some of them cannot read. The person sharing decides.
 */
export async function checkSharedHistoryAction(input: { conversationId: string; userIds: string[]; fromSeq: number | null }): Promise<HistoryWarning[]> {
  const ctx = await memberOrNull();
  if (!ctx) return [];
  const parsed = z
    .object({ conversationId: z.uuid(), userIds: z.array(z.uuid()).min(1).max(20), fromSeq: z.number().int().min(1).nullable() })
    .safeParse(input);
  if (!parsed.success) return [];
  const { data } = await (await createClient()).rpc("history_unreadable_sources", {
    p_conversation: parsed.data.conversationId,
    p_users: parsed.data.userIds,
    p_from_seq: parsed.data.fromSeq ?? 1,
  });
  const bySpace = new Map<string, HistoryWarning>();
  for (const row of data ?? []) {
    // Before the V1.1 migration the database names clients only (kind and owner name absent).
    const kind = (row.kind as MemoryKind | undefined) ?? (row.client_name ? "client" : "company");
    const warning = bySpace.get(row.space_id) ?? { kind, name: row.owner_name ?? row.client_name ?? null, userIds: [] };
    warning.userIds.push(row.user_id);
    bySpace.set(row.space_id, warning);
  }
  return [...bySpace.values()];
}

function forkResult(value: unknown): { copy: string; messages: Record<string, string> } | null {
  const parsed = z.object({ copy: z.uuid(), messages: z.record(z.string(), z.string()) }).safeParse(value);
  return parsed.success ? parsed.data : null;
}

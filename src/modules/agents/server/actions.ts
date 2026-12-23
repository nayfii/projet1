"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { memberOrNull } from "@/lib/auth/guards";
import { toErrorCode, type ActionResult } from "@/lib/errors";
import { PLACEHOLDER_PATTERN } from "@/modules/hide/categories";
import { restorePlaceholders } from "@/modules/hide/mask";
import { hideConfigured } from "@/modules/hide/server/crypto";
import { conversationValues } from "@/modules/hide/server/masker";
import { parseModelJson } from "@/modules/memory/json";
import { runMemoryTask } from "@/modules/memory/server/ai-tasks";
import { defaultChoice, getCompanyModels } from "@/modules/providers/server/models";
import { MODEL_CHOICE_AUTO } from "@/modules/providers/catalog";
import { listClients } from "@/modules/clients/server/queries";
import {
  DEPARTMENTS,
  TOOL_FIELD_TYPES,
  MEMORY_SCOPES,
  OUTPUT_FORMATS,
  VISIBILITIES,
  composeRunMessage,
  fieldKey,
  invalidRunFields,
  toolSchema,
  type ToolInput,
} from "../definitions";
import { getLocale, getTranslations } from "next-intl/server";
import { agentText, type DynamicT } from "../labels";
import { getAgent, listFavoriteApps, listLibrary, popularApps } from "./queries";
import { TOOL_DRAFT_SYSTEM } from "../prompts";
import { AUTONOMY_LEVELS, autonomyRank, type AutonomyLevel } from "../autonomy";
import { recentMessages, transcriptBlockedProviders } from "@/modules/conversations/server/transcript";

const TRANSCRIPT_CHARS = 24_000;

export type ToolDraft = { tool: ToolInput; aiGenerated: boolean; specific: boolean };

/** "Turn into a tool": the AI drafts a tool from the conversation; the person reviews it before saving. */
export async function draftToolAction(input: { conversationId: string }): Promise<ActionResult<ToolDraft>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ conversationId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const [{ data: conversation }, messages] = await Promise.all([
    supabase.from("conversations").select("id, title, model_choice").eq("id", parsed.data.conversationId).eq("company_id", ctx.active.companyId).maybeSingle(),
    // The end of the conversation (what the transcript below keeps), however long it is.
    recentMessages(supabase, parsed.data.conversationId, TRANSCRIPT_CHARS),
  ]);
  if (!conversation) return { ok: false, error: "not_found" };
  const blank: ToolInput = {
    name: (conversation.title ?? "").slice(0, 80),
    description: "",
    department: "general",
    instructions: "",
    input_fields: [],
    allowed_models: [],
    default_model: null,
    tools: [],
    memory_scope: "company_and_client",
    output_format: "text",
  };
  // The conversation as the models received it (Hide placeholders kept).
  const transcript = (messages ?? [])
    .filter((m) => m.content && m.status !== "error")
    .map((m) => `${m.author_type === "assistant" ? "Assistant" : "Person"}: ${m.masked_content ?? m.content}`)
    .join("\n\n")
    .slice(-TRANSCRIPT_CHARS);
  if (!transcript) return { ok: true, data: { tool: blank, aiGenerated: false, specific: false } };

  const result = await runMemoryTask(supabase, ctx, { system: TOOL_DRAFT_SYSTEM, user: transcript, modelChoice: conversation.model_choice, feature: "agent", blockedProviders: await transcriptBlockedProviders(ctx.active.companyId, messages ?? []) });
  if (!result.ok) return { ok: true, data: { tool: blank, aiGenerated: false, specific: false } };
  const json = parseModelJson(result.text) as Record<string, unknown> | null;
  if (!json || typeof json !== "object" || Array.isArray(json)) return { ok: true, data: { tool: blank, aiGenerated: false, specific: false } };

  const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
  const oneOf = <T extends string>(value: unknown, list: readonly T[], fallback: T): T => ((list as readonly string[]).includes(value as string) ? (value as T) : fallback);
  const taken = new Set<string>();
  const fields = (Array.isArray(json.input_fields) ? json.input_fields : []).slice(0, 6).flatMap((f) => {
    const label = text((f as Record<string, unknown>)?.label, 80);
    if (!label) return [];
    const type = oneOf((f as Record<string, unknown>).type, TOOL_FIELD_TYPES, "text");
    const options = Array.isArray((f as Record<string, unknown>).options) ? ((f as Record<string, unknown>).options as unknown[]).map((o) => text(o, 80)).filter(Boolean).slice(0, 20) : [];
    const key = fieldKey(label, taken);
    taken.add(key);
    return [{ key, label, type: type === "select" && options.length === 0 ? ("text" as const) : type, required: Boolean((f as Record<string, unknown>).required), ...(type === "select" && options.length ? { options } : {}) }];
  });
  let tool: ToolInput = {
    ...blank,
    name: text(json.name, 80) || blank.name,
    description: text(json.description, 400),
    department: oneOf(json.department, DEPARTMENTS, "general"),
    instructions: text(json.instructions, 8000),
    input_fields: fields,
    output_format: oneOf(json.output_format, OUTPUT_FORMATS, "text"),
    memory_scope: oneOf(json.memory_scope, MEMORY_SCOPES, "company_and_client"),
  };
  // Placeholders left by the AI point at something specific to this conversation: shown with their
  // real value to the person (who saw them) and flagged so they generalise it before sharing.
  const draftText = JSON.stringify(tool);
  const specific = new RegExp(PLACEHOLDER_PATTERN.source).test(draftText);
  if (specific && hideConfigured()) {
    const values = await conversationValues(parsed.data.conversationId, [transcript]);
    tool = JSON.parse(restorePlaceholders(draftText, values)) as ToolInput;
  }
  return { ok: true, data: { tool, aiGenerated: true, specific } };
}

const saveSchema = z.object({
  id: z.uuid().nullable(),
  tool: toolSchema,
  visibility: z.enum(VISIBILITIES),
  sourceConversationId: z.uuid().nullable(),
});

/** Saves a tool. Shared with the whole company, it waits for an Admin's approval (checked in SQL). */
export async function saveToolAction(input: z.input<typeof saveSchema>): Promise<ActionResult<{ id: string; publication: string }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  // Models: only those the company allows (or Auto).
  const models = await getCompanyModels(ctx.active.companyId);
  const allowedIds = new Set(models.allowed.map((m) => m.id));
  // A form with a "files" field needs the attachments capability.
  const tool = parsed.data.tool.input_fields.some((f) => f.type === "files") && !parsed.data.tool.tools.includes("attachments")
    ? { ...parsed.data.tool, tools: [...parsed.data.tool.tools, "attachments" as const] }
    : parsed.data.tool;
  if (tool.allowed_models.some((m) => !allowedIds.has(m))) return { ok: false, error: "invalid_models" };
  if (tool.default_model && tool.default_model !== MODEL_CHOICE_AUTO && !allowedIds.has(tool.default_model)) return { ok: false, error: "invalid_models" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_tool", {
    p_company: ctx.active.companyId,
    // null creates a new tool (the generated types do not mark this argument as nullable).
    p_id: parsed.data.id as string,
    p_tool: tool,
    p_visibility: parsed.data.visibility,
    p_source_conversation: parsed.data.sourceConversationId ?? undefined,
  });
  if (error || !data) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/apps", "layout");
  revalidatePath("/admin/agents");
  const { data: saved } = await supabase.from("agents").select("publication").eq("id", data).maybeSingle();
  return { ok: true, data: { id: data, publication: saved?.publication ?? "none" } };
}

export async function deleteToolAction(input: { id: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ id: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("delete_tool", { p_agent: parsed.data.id });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/apps", "layout");
  revalidatePath("/admin/agents");
  return { ok: true };
}

export async function decideToolAction(input: { id: string; approve: boolean }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ id: z.uuid(), approve: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("decide_tool", { p_agent: parsed.data.id, p_approve: parsed.data.approve });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/admin/agents");
  revalidatePath("/apps", "layout");
  return { ok: true };
}

export async function setToolRolesAction(input: { id: string; roles: string[] }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ id: z.uuid(), roles: z.array(z.enum(["owner", "admin", "manager", "member"])).max(4) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("set_tool_roles", { p_agent: parsed.data.id, p_roles: parsed.data.roles });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/admin/agents");
  revalidatePath("/apps", "layout");
  return { ok: true };
}

/**
 * Runs a tool or agent: checks the form, starts a conversation linked to it (and to the client chosen
 * in the form) and returns the first message, which the conversation screen then sends.
 */
export async function startRunAction(input: { agentId: string; values: Record<string, string>; autonomy?: AutonomyLevel | null }): Promise<ActionResult<{ conversationId: string; message: string }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z
    .object({ agentId: z.uuid(), values: z.record(z.string().max(60), z.string().max(20_000)), autonomy: z.enum(AUTONOMY_LEVELS).nullable().optional() })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const agent = await getAgent(ctx, parsed.data.agentId);
  if (!agent || !agent.usable) return { ok: false, error: "not_found" };
  if (invalidRunFields(agent.inputFields, parsed.data.values).length > 0) return { ok: false, error: "validation" };
  // Mission 23: the person may lower the level for this run, never raise it (the database checks it again).
  const chosen = parsed.data.autonomy ?? null;
  if (chosen && autonomyRank(chosen) > autonomyRank(agent.autonomy.max)) return { ok: false, error: "autonomy_too_high" };

  // A "client" field takes only clients this person can work on; the conversation is linked to it.
  const clients = await listClients(ctx.active.companyId);
  const reachable = clients.filter((c) => c.visibility === "open" || ctx.active.role === "owner" || c.assignees.some((a) => a.userId === ctx.user.id));
  const clientField = agent.inputFields.find((f) => f.type === "client" && parsed.data.values[f.key]);
  const clientId = clientField ? parsed.data.values[clientField.key] : null;
  if (clientId && !reachable.some((c) => c.id === clientId)) return { ok: false, error: "validation" };

  const models = await getCompanyModels(ctx.active.companyId);
  // A company's choice for a built-in agent comes first.
  const preferred = agent.settings?.defaultModel ?? agent.defaultModel;
  const choice =
    preferred && (preferred === MODEL_CHOICE_AUTO ? models.autoEnabled : models.allowed.some((m) => m.id === preferred))
      ? preferred
      : (agent.allowedModels.find((id) => models.allowed.some((m) => m.id === id)) ?? defaultChoice(models));
  const text = agentText(agent, (await getTranslations("tools")) as unknown as DynamicT);
  const colon = (await getLocale()) === "fr" ? " : " : ": ";
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("conversations")
    .insert({
      company_id: ctx.active.companyId,
      client_id: clientId,
      title: text.name,
      model_choice: choice,
      agent_id: agent.id,
      // Kept only when lowered: otherwise the run follows the company's maximum, even if it changes later.
      ...(chosen && chosen !== agent.autonomy.max ? { agent_autonomy: chosen } : {}),
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: toErrorCode(error) };
  const message = composeRunMessage(agent.inputFields, parsed.data.values, (id) => reachable.find((c) => c.id === id)?.name ?? null, { ...text, colon });
  revalidatePath("/chat", "layout");
  return { ok: true, data: { conversationId: data.id, message: message || text.name } };
}

/** A role → level map; the database checks each level against the app's ceiling ("autonomy_above_cap"). */
const autonomySchema = z.partialRecord(z.enum(["owner", "admin", "manager", "member"]), z.enum(AUTONOMY_LEVELS));

const settingsSchema = z.object({
  agentId: z.uuid(),
  settings: z.object({
    enabled: z.boolean(),
    enabledRoles: z.array(z.enum(["owner", "admin", "manager", "member"])).max(4),
    instructionsAddition: z.string().max(4000),
    tone: z.string().max(200),
    defaultModel: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,62}$/).nullable(),
    memoryScope: z.enum(MEMORY_SCOPES).nullable(),
    // Credits one answer may use at most (Mission 10); null: the quotas only.
    creditBudget: z.number().positive().max(100_000).nullable().default(null),
    // The company's additions per variant (the Meeting Minutes app: per kind of meeting, Mission 25).
    variants: z
      .record(z.string().regex(/^[a-z][a-z_]{1,30}$/), z.string().max(2000))
      .refine((v) => Object.keys(v).length <= 12)
      .optional(),
    // The highest autonomy level per role (Mission 23); absent: unchanged.
    autonomy: autonomySchema.optional(),
  }),
});

/** A company adapts a built-in agent ("agents" scope, checked in SQL): on/off, roles, instructions, tone, model, memory. */
export async function saveAgentSettingsAction(input: z.input<typeof settingsSchema>): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const s = parsed.data.settings;
  if (s.defaultModel && s.defaultModel !== MODEL_CHOICE_AUTO) {
    const models = await getCompanyModels(ctx.active.companyId);
    if (!models.allowed.some((m) => m.id === s.defaultModel)) return { ok: false, error: "invalid_models" };
  }
  const { error } = await (await createClient()).rpc("admin_set_agent_settings", {
    p_company: ctx.active.companyId,
    p_agent: parsed.data.agentId,
    p_settings: {
      enabled: s.enabled,
      enabled_roles: s.enabledRoles,
      instructions_addition: s.instructionsAddition.trim(),
      tone: s.tone.trim(),
      default_model: s.defaultModel ?? "",
      memory_scope: s.memoryScope ?? "",
      credit_budget: s.creditBudget === null ? "" : String(s.creditBudget),
      // Sent only when the dialog shows them (an app with variants); otherwise the database keeps them.
      ...(s.variants ? { variants: Object.fromEntries(Object.entries(s.variants).map(([k, v]) => [k, v.trim()])) } : {}),
    },
  });
  if (error) return { ok: false, error: toErrorCode(error) };
  if (s.autonomy) {
    const saved = await saveAutonomy(ctx.active.companyId, parsed.data.agentId, s.autonomy);
    if (!saved.ok) return saved;
  }
  revalidatePath("/admin/agents");
  revalidatePath("/apps", "layout");
  return { ok: true };
}

async function saveAutonomy(companyId: string, agentId: string, levels: z.infer<typeof autonomySchema>): Promise<ActionResult> {
  const { error } = await (await createClient()).rpc("admin_set_agent_autonomy", { p_company: companyId, p_agent: agentId, p_levels: levels });
  return error ? { ok: false, error: toErrorCode(error) } : { ok: true };
}

/**
 * Administration → Agents et outils (Mission 23): the highest autonomy level per role for an app — a built-in agent
 * (also saved with its other adaptations) or a team tool shared beyond its creator. "agents" scope, in SQL.
 */
export async function saveAgentAutonomyAction(input: { agentId: string; levels: Partial<Record<string, AutonomyLevel>> }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ agentId: z.uuid(), levels: autonomySchema }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const saved = await saveAutonomy(ctx.active.companyId, parsed.data.agentId, parsed.data.levels);
  if (!saved.ok) return saved;
  revalidatePath("/admin/agents");
  revalidatePath("/apps", "layout");
  return { ok: true };
}

/** Star an app ("Vos applis"), or remove the star. The database checks the person may see it. */
export async function setFavoriteAppAction(input: { agentId: string; favorite: boolean }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ agentId: z.uuid(), favorite: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const { error } = parsed.data.favorite
    ? await supabase.from("app_favorites").upsert({ company_id: ctx.active.companyId, agent_id: parsed.data.agentId }, { onConflict: "user_id,company_id,agent_id", ignoreDuplicates: true })
    : await supabase.from("app_favorites").delete().eq("company_id", ctx.active.companyId).eq("agent_id", parsed.data.agentId);
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/apps");
  return { ok: true };
}

export type PickerApp = { id: string; name: string; department: string; favorite: boolean; uses: number };

/** The apps one can start from a conversation ("Applis" button or "/"), favourites and most used first. */
export async function listPickerAppsAction(): Promise<PickerApp[]> {
  const ctx = await memberOrNull();
  if (!ctx) return [];
  const t = await getTranslations("tools");
  const [apps, favorites, uses] = await Promise.all([listLibrary(ctx), listFavoriteApps(ctx), popularApps(ctx)]);
  return apps
    .filter((a) => a.usable)
    .map((a) => ({ id: a.id, name: agentText(a, t as unknown as DynamicT).name, department: a.department, favorite: favorites.has(a.id), uses: uses.get(a.id) ?? 0 }))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.uses - a.uses || a.name.localeCompare(b.name));
}

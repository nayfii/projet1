import "server-only";
import { cache } from "react";
import type { MemberContext } from "@/lib/auth/guards";
import { createClient, type UserClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";
import {
  DEPARTMENTS,
  adaptedInstructions,
  MEMORY_SCOPES,
  OUTPUT_FORMATS,
  fieldSchema,
  type AgentField,
  type Department,
  type MemoryScope,
  type OutputFormat,
  type ToolCapability,
  type Visibility,
} from "../definitions";
import { builtinAgent, type AgentNotice } from "../builtins";
import { autonomyCap, companyLevelsOf, effectiveLevel, isAppTool, isAutonomyLevel, maxLevelFor, type AgentRole, type AppTool, type AutonomyLevel } from "../autonomy";
import { ensureBuiltinAgents } from "./builtin-sync";

type AgentRow = Omit<Database["public"]["Tables"]["agents"]["Row"], "decided_at" | "decided_by" | "updated_at" | "source_conversation_id">;
type SettingsRow = Database["public"]["Tables"]["company_agent_settings"]["Row"];
type Role = Database["public"]["Enums"]["company_role"];

export type AgentSummary = {
  id: string;
  kind: "agent" | "tool";
  builtin: boolean;
  department: Department;
  name: string;
  description: string;
  visibility: Visibility;
  publication: "none" | "pending" | "approved" | "rejected";
  mine: boolean;
  /** The viewer may run it (enabled for their role, approved if shared company-wide). */
  usable: boolean;
  creatorName: string | null;
  /** Built-in agents: their key (names, labels and notices are translated from it) and notice. */
  builtinKey: string | null;
  notice: AgentNotice | null;
  /** Launch choices (CLAUDE.md §11): "soon" for video apps until the render worker is hosted. */
  availability: "ok" | "soon";
  /** Added by our team for every customer (Platform → Applis). */
  fromCendr: boolean;
};

/** A company's adaptation of a built-in agent (Administration → Agents and tools). */
export type AgentSettings = {
  enabled: boolean;
  enabledRoles: Role[];
  instructionsAddition: string;
  tone: string;
  defaultModel: string | null;
  memoryScope: MemoryScope | null;
  /** Credits one answer may use at most (null: no budget beyond the quotas). */
  creditBudget: number | null;
  /** The company's additions per variant of the app (the Meeting Minutes app: per kind of meeting). */
  variants: Record<string, string>;
};

/**
 * The app's autonomy (Mission 23, `autonomy.ts`): its default, its ceiling at launch, the company's maximum per
 * role, and the highest level the viewer may run it at (their role's maximum).
 */
export type AgentAutonomy = {
  defaultLevel: AutonomyLevel;
  cap: AutonomyLevel;
  byRole: Partial<Record<AgentRole, AutonomyLevel>>;
  /** The viewer's maximum: what a run uses unless they lower it. */
  max: AutonomyLevel;
};

export type AgentDetail = AgentSummary & {
  instructions: string;
  inputFields: AgentField[];
  allowedModels: string[];
  defaultModel: string | null;
  tools: ToolCapability[];
  memoryScope: MemoryScope;
  outputFormat: OutputFormat;
  enabledRoles: Role[];
  createdAt: string;
  settings: AgentSettings | null;
  /** A built-in app's variants the company may adapt one by one (Meeting Minutes: the kinds of meeting). */
  variantKeys: string[];
  /** The connected apps it may use (from the registry, by kind of data), and its autonomy. */
  appTools: AppTool[];
  autonomy: AgentAutonomy;
};

const SELECT =
  "id, company_id, builtin_key, kind, department, name, description, instructions, input_fields, allowed_models, default_model, tools, autonomy, memory_scope, output_format, visibility, team_id, publication, enabled_roles, created_by, created_at, creator:profiles!agents_created_by_fkey(full_name, email)";

/** Launch switches set by our team: video apps, and the Application Review Assistant (hidden until reviewed). */
type Availability = { video: boolean; app_review: boolean };
const VIDEO_APPS = new Set(["motion_design", "video_editor"]);
const REVIEW_APPS = new Set(["application_review"]);

async function appAvailability(supabase: UserClient): Promise<Availability> {
  const { data } = await supabase.rpc("app_availability");
  const value = (data ?? {}) as Partial<Availability>;
  return { video: value.video === true, app_review: value.app_review === true };
}

function hiddenAtLaunch(builtinKey: string | null, availability: Availability): boolean {
  return Boolean(builtinKey && REVIEW_APPS.has(builtinKey) && !availability.app_review);
}

function launchState(builtinKey: string | null, availability: Availability): "ok" | "soon" {
  return builtinKey && VIDEO_APPS.has(builtinKey) && !availability.video ? "soon" : "ok";
}

/** A stored `variants` object → its text values only. */
function variantsOf(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"));
}

function fields(value: unknown): AgentField[] {
  return Array.isArray(value) ? value.flatMap((f) => (fieldSchema.safeParse(f).success ? [f as AgentField] : [])) : [];
}

/** Whether the viewer may run it: the same rule as `private.can_use_agent` (the database re-checks). */
function usable(a: AgentRow, settings: SettingsRow | undefined, ctx: MemberContext): boolean {
  if (a.company_id === null) return (settings?.enabled ?? true) && (settings?.enabled_roles ?? a.enabled_roles).includes(ctx.active.role);
  if (a.visibility === "company" && a.publication !== "approved" && a.created_by !== ctx.user.id) return false;
  return a.enabled_roles.includes(ctx.active.role);
}

/** The same rule as `private.agent_autonomy_max` (the database re-checks the person's choice). */
function autonomyOf(a: Pick<AgentRow, "department" | "tools" | "autonomy">, settings: SettingsRow | undefined, role: string): AgentAutonomy {
  const cap = autonomyCap(a);
  const defaultLevel = isAutonomyLevel(a.autonomy) ? a.autonomy : "draft";
  const byRole = companyLevelsOf(settings?.autonomy);
  return { defaultLevel, cap, byRole, max: maxLevelFor({ cap, defaultLevel, companyLevels: byRole, role }) };
}

function toDetail(
  a: AgentRow & { creator: { full_name: string | null; email: string } | null },
  settings: SettingsRow | undefined,
  ctx: MemberContext,
  availability: Availability,
): AgentDetail {
  const state = launchState(a.builtin_key, availability);
  return {
    id: a.id,
    kind: a.kind as AgentDetail["kind"],
    builtin: a.company_id === null,
    department: (DEPARTMENTS as readonly string[]).includes(a.department) ? (a.department as Department) : "general",
    name: a.name,
    description: a.description,
    visibility: a.visibility as Visibility,
    publication: a.publication as AgentSummary["publication"],
    mine: a.created_by === ctx.user.id,
    usable: state === "ok" && usable(a, settings, ctx),
    availability: state,
    fromCendr: Boolean(a.builtin_key?.startsWith("platform_")),
    creatorName: a.creator?.full_name ?? a.creator?.email ?? null,
    builtinKey: a.builtin_key,
    notice: builtinAgent(a.builtin_key)?.notice ?? null,
    settings: settings
      ? {
          enabled: settings.enabled,
          enabledRoles: settings.enabled_roles,
          instructionsAddition: settings.instructions_addition,
          tone: settings.tone,
          defaultModel: settings.default_model,
          memoryScope: (MEMORY_SCOPES as readonly string[]).includes(settings.memory_scope ?? "") ? (settings.memory_scope as MemoryScope) : null,
          creditBudget: settings.credit_budget === null ? null : Number(settings.credit_budget),
          variants: variantsOf(settings.variants),
        }
      : null,
    instructions: a.instructions,
    inputFields: fields(a.input_fields),
    allowedModels: a.allowed_models,
    defaultModel: a.default_model,
    tools: a.tools as ToolCapability[],
    memoryScope: (MEMORY_SCOPES as readonly string[]).includes(a.memory_scope) ? (a.memory_scope as MemoryScope) : "company_and_client",
    outputFormat: (OUTPUT_FORMATS as readonly string[]).includes(a.output_format) ? (a.output_format as OutputFormat) : "text",
    enabledRoles: a.enabled_roles,
    createdAt: a.created_at,
    variantKeys: Object.keys(builtinAgent(a.builtin_key)?.variants ?? {}),
    appTools: a.tools.filter(isAppTool),
    autonomy: autonomyOf(a, settings, ctx.active.role),
  };
}

async function settingsFor(supabase: UserClient, companyId: string) {
  const { data } = await supabase.from("company_agent_settings").select("*").eq("company_id", companyId);
  return new Map((data ?? []).map((s) => [s.agent_id, s]));
}

/** Tools and agents the viewer can see (RLS), with whether they may run each. */
export async function listLibrary(ctx: MemberContext): Promise<AgentDetail[]> {
  await ensureBuiltinAgents();
  const supabase = await createClient();
  const companyId = ctx.active.companyId;
  const [{ data }, settings, availability] = await Promise.all([
    supabase.from("agents").select(SELECT).or(`company_id.eq.${companyId},company_id.is.null`).order("name"),
    settingsFor(supabase, companyId),
    appAvailability(supabase),
  ]);
  return (data ?? []).filter((a) => !hiddenAtLaunch(a.builtin_key, availability)).map((a) => toDetail(a, settings.get(a.id), ctx, availability));
}

export async function getAgent(ctx: MemberContext, id: string): Promise<AgentDetail | null> {
  await ensureBuiltinAgents();
  const supabase = await createClient();
  const [{ data }, availability] = await Promise.all([supabase.from("agents").select(SELECT).eq("id", id).maybeSingle(), appAvailability(supabase)]);
  if (!data || (data.company_id !== null && data.company_id !== ctx.active.companyId)) return null;
  if (hiddenAtLaunch(data.builtin_key, availability)) return null;
  // Built-ins: the company's adaptation; team tools: only the company's autonomy per role (Mission 23).
  const settings = (await settingsFor(supabase, ctx.active.companyId)).get(data.id);
  return toDetail(data, settings, ctx, availability);
}

/** What the AI gets when a conversation runs a tool or agent; null when the viewer may not run it. */
export type RunAgent = {
  /** Mission 23: the level this run uses (the person's choice, never above their maximum), the connected apps it may use. */
  autonomy: AutonomyLevel;
  appTools: AppTool[];
  id: string;
  name: string;
  instructions: string;
  outputFormat: OutputFormat;
  memoryScope: MemoryScope;
  allowedModels: string[];
  defaultModel: string | null;
  tools: ToolCapability[];
  /** Credits one answer may use at most (the company's adaptation, Mission 10); null: the quotas only. */
  creditBudget: number | null;
};

/**
 * `chosen`: the level the person picked for this conversation (`conversations.agent_autonomy`); the run uses it
 * only when it is not above their maximum — a higher value (however it was written) runs at the maximum.
 */
export async function resolveRunAgent(supabase: UserClient, ctx: MemberContext, agentId: string, options: { chosen?: string | null } = {}): Promise<RunAgent | null> {
  const [{ data }, availability, settingsRead] = await Promise.all([
    supabase.from("agents").select(SELECT).eq("id", agentId).maybeSingle(),
    appAvailability(supabase),
    supabase.from("company_agent_settings").select("*").eq("company_id", ctx.active.companyId).eq("agent_id", agentId).maybeSingle(),
  ]);
  if (!data || (data.company_id !== null && data.company_id !== ctx.active.companyId)) return null;
  if (hiddenAtLaunch(data.builtin_key, availability)) return null;
  const row = settingsRead.data ?? undefined;
  // A team tool's settings row holds only the company's autonomy per role: its other columns are not an adaptation.
  const settings = data.company_id === null ? row : undefined;
  const agent = toDetail(data, row, ctx, availability);
  if (!agent.usable) return null;
  // A company's adaptations of a built-in agent come after its own instructions.
  return {
    autonomy: effectiveLevel(agent.autonomy.max, options.chosen),
    appTools: agent.appTools,
    id: agent.id,
    name: agent.name,
    instructions: adaptedInstructions(agent.instructions, settings),
    outputFormat: agent.outputFormat,
    memoryScope: (settings?.memory_scope as MemoryScope | null) ?? agent.memoryScope,
    allowedModels: agent.allowedModels,
    defaultModel: settings?.default_model ?? agent.defaultModel,
    tools: agent.tools,
    creditBudget: settings?.credit_budget === null || settings?.credit_budget === undefined ? null : Number(settings.credit_budget),
  };
}

/**
 * A built-in app's instructions as this company adapted them, read with the person's session (Cendr
 * Meeting reuses Meeting Prep's for the next meeting's brief, and the e-mail apps' tone). Whether the app
 * itself is switched on does not matter here: only its instructions are reused.
 */
export async function adaptedBuiltin(supabase: UserClient, companyId: string, key: string): Promise<{ instructions: string; tone: string | null } | null> {
  const builtin = builtinAgent(key);
  if (!builtin) return null;
  const { data: agent } = await supabase.from("agents").select("id, instructions").is("company_id", null).eq("builtin_key", key).maybeSingle();
  const { data: settings } = agent
    ? await supabase.from("company_agent_settings").select("instructions_addition, tone").eq("company_id", companyId).eq("agent_id", agent.id).maybeSingle()
    : { data: null };
  return { instructions: adaptedInstructions(agent?.instructions ?? builtin.instructions, settings), tone: settings?.tone?.trim() || null };
}

/** Administration → Agents and tools: tools waiting for approval, shared tools, built-in agents. */
export async function listAdminAgents(ctx: MemberContext) {
  const all = await listLibrary(ctx);
  const companyTools = all.filter((a) => !a.builtin);
  return {
    pending: companyTools.filter((a) => a.visibility === "company" && a.publication === "pending"),
    shared: companyTools.filter((a) => a.visibility !== "private" && a.publication !== "pending" && a.publication !== "rejected"),
    builtins: all.filter((a) => a.builtin),
  };
}

/** Favourite apps of the viewer, in this company. */
export async function listFavoriteApps(ctx: MemberContext): Promise<Set<string>> {
  const supabase = await createClient();
  const { data } = await supabase.from("app_favorites").select("agent_id").eq("company_id", ctx.active.companyId);
  return new Set((data ?? []).map((f) => f.agent_id));
}

/**
 * The viewer's favourite apps that they may run now, by name (the home page's shortcuts, Mission 26): the
 * same rows and rules as the Applis page (RLS, launch switches, enabled for their role), bounded. Read once per
 * request (React cache: the home page starts it with its other sections).
 */
export const favoriteApps = cache(async function favoriteApps(ctx: MemberContext, limit = 4): Promise<AgentDetail[]> {
  const favorites = await listFavoriteApps(ctx);
  if (favorites.size === 0) return [];
  await ensureBuiltinAgents();
  const supabase = await createClient();
  const [{ data }, settings, availability] = await Promise.all([
    supabase.from("agents").select(SELECT).in("id", [...favorites].slice(0, 50)),
    settingsFor(supabase, ctx.active.companyId),
    appAvailability(supabase),
  ]);
  return (data ?? [])
    .filter((a) => (a.company_id === null || a.company_id === ctx.active.companyId) && !hiddenAtLaunch(a.builtin_key, availability))
    .map((a) => toDetail(a, settings.get(a.id), ctx, availability))
    .filter((a) => a.usable)
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, limit);
});

/** How often each app was started in the company over 30 days (counts only). */
export async function popularApps(ctx: MemberContext): Promise<Map<string, number>> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("company_popular_apps", { p_company: ctx.active.companyId });
  return new Map((data ?? []).map((r) => [r.agent_id, Number(r.uses)]));
}

/** The apps this person ran lately (their own conversations started from an app), most recent first. */
export async function recentApps(ctx: MemberContext, limit = 6): Promise<string[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("conversations")
    .select("agent_id, created_at")
    .eq("company_id", ctx.active.companyId)
    .eq("owner_id", ctx.user.id)
    .not("agent_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(40);
  return [...new Set((data ?? []).map((c) => c.agent_id!))].slice(0, limit);
}

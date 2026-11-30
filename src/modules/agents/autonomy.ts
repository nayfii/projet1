import type { DataKind, Sensitivity } from "@/modules/integrations/providers";

/**
 * The agent engine's autonomy levels (Mission 23, docs/ARCHITECTURE.md §A3 "Agent engine"). An app — a built-in
 * agent or a team tool, one framework (CLAUDE.md §4.6, §4.7) — runs at one level, which decides what it may do
 * with the connected apps it names (its tools from the one registry):
 *
 * - observe: reads and reports only;
 * - recommend: reads, reports and proposes what to do;
 * - draft: prepares drafts in its answer, and nothing more;
 * - execute_with_approval: every write becomes a card the person confirms (nothing runs before);
 * - execute: writes the workspace allows run at once; messages to people outside still wait for a confirmation.
 *
 * Who sets it: the app has a default and a ceiling; the company sets the maximum per role (never above the
 * ceiling); the person may lower it for a run, never raise it. The same rules are enforced by the database
 * (`private.agent_autonomy_cap`, `agent_autonomy_max`, the conversation's guard) and re-applied by our server on
 * every turn. Pure: no database, no secret; read by the server, the run form and the administration.
 */

export const AUTONOMY_LEVELS = ["observe", "recommend", "draft", "execute_with_approval", "execute"] as const;
export type AutonomyLevel = (typeof AUTONOMY_LEVELS)[number];

export const ROLES = ["owner", "admin", "manager", "member"] as const;
export type AgentRole = (typeof ROLES)[number];

export function isAutonomyLevel(value: unknown): value is AutonomyLevel {
  return typeof value === "string" && (AUTONOMY_LEVELS as readonly string[]).includes(value);
}

export function autonomyRank(level: AutonomyLevel): number {
  return AUTONOMY_LEVELS.indexOf(level) + 1;
}

/** The lower of two levels. */
export function lowerLevel(a: AutonomyLevel, b: AutonomyLevel): AutonomyLevel {
  return autonomyRank(a) <= autonomyRank(b) ? a : b;
}

// ─── What an app may use: connected apps by what they hold ───────────────────

/** An app's connected-app tools: the registry's data kinds (never a provider: Gmail and Outlook are both "email"). */
export const APP_TOOLS = ["apps.email", "apps.calendar", "apps.files", "apps.messages", "apps.pages", "apps.designs"] as const;
export type AppTool = (typeof APP_TOOLS)[number];

export const TOOL_KIND: Record<AppTool, DataKind> = {
  "apps.email": "email",
  "apps.calendar": "calendar",
  "apps.files": "files",
  "apps.messages": "messages",
  "apps.pages": "pages",
  "apps.designs": "designs",
};

export function isAppTool(tool: string): tool is AppTool {
  return (APP_TOOLS as readonly string[]).includes(tool);
}

/** The data kinds an app's tools reach in the registry (`integrations/capabilities.ts`). */
export function appToolKinds(tools: readonly string[]): DataKind[] {
  return tools.filter(isAppTool).map((t) => TOOL_KIND[t]);
}

/** Tools whose kind has writes that reach people outside (an e-mail, an invitation): the ceiling is "execute_with_approval". */
const SENDS_TO_PEOPLE: readonly AppTool[] = ["apps.email", "apps.calendar"];
/** Every connected kind can be written to except files (read through Drive, OneDrive). */
const READ_ONLY: readonly AppTool[] = ["apps.files"];

// ─── Ceiling, default, maximum, effective level ──────────────────────────────

/**
 * The ceiling at launch (CLAUDE.md §4.7, §12): anything legal, accounting or finance, and anything that can send
 * e-mails or invitations, never runs above "execute_with_approval". Same rule as `private.agent_autonomy_cap`.
 */
export function autonomyCap(agent: { department: string; tools: readonly string[] }): AutonomyLevel {
  if (["legal", "accounting", "finance"].includes(agent.department)) return "execute_with_approval";
  if (agent.tools.some((t) => (SENDS_TO_PEOPLE as readonly string[]).includes(t))) return "execute_with_approval";
  return "execute";
}

/** A team tool's default: each write a card when it may write somewhere, else drafts only (`private.agents_autonomy_default`). */
export function toolDefaultLevel(tools: readonly string[]): AutonomyLevel {
  return tools.some((t) => isAppTool(t) && !(READ_ONLY as readonly string[]).includes(t)) ? "execute_with_approval" : "draft";
}

/**
 * The highest level a person of this role may run the app at: the company's choice for the role, else the app's
 * default — never above the ceiling (`private.agent_autonomy_max`).
 */
export function maxLevelFor(p: { cap: AutonomyLevel; defaultLevel: AutonomyLevel; companyLevels: Partial<Record<AgentRole, AutonomyLevel>>; role: string }): AutonomyLevel {
  const chosen = (ROLES as readonly string[]).includes(p.role) ? p.companyLevels[p.role as AgentRole] : undefined;
  return lowerLevel(p.cap, chosen ?? p.defaultLevel);
}

/** The level a run uses: the person's choice when it is not above their maximum, else the maximum (never raised). */
export function effectiveLevel(max: AutonomyLevel, chosen: string | null | undefined): AutonomyLevel {
  return isAutonomyLevel(chosen) ? lowerLevel(max, chosen) : max;
}

/** The levels a person may pick for a run: up to their maximum. */
export function choosableLevels(max: AutonomyLevel): AutonomyLevel[] {
  return AUTONOMY_LEVELS.filter((l) => autonomyRank(l) <= autonomyRank(max));
}

/** The levels a company may set for an app: up to its ceiling. */
export function settableLevels(cap: AutonomyLevel): AutonomyLevel[] {
  return choosableLevels(cap);
}

/** A stored `company_agent_settings.autonomy` object → known roles and levels only. */
export function companyLevelsOf(value: unknown): Partial<Record<AgentRole, AutonomyLevel>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([role, level]) => (ROLES as readonly string[]).includes(role) && isAutonomyLevel(level))) as Partial<
    Record<AgentRole, AutonomyLevel>
  >;
}

// ─── What a level lets a run do ──────────────────────────────────────────────

/** What a write asked by the model becomes: refused (never stored, never run), a card to confirm, or run at once. */
export type WriteMode = "refuse" | "confirm" | "direct";

/**
 * A write at this level. Below "execute_with_approval": refused. "execute_with_approval": a card. "execute": at
 * once when it sends nothing to people outside (posting in the company's channel, creating a page or a design, a
 * mail draft); an e-mail or an invitation still waits for the person at launch.
 */
export function writeMode(level: AutonomyLevel, capability: { kind: "read" | "write"; sensitivity: Sensitivity | null }): WriteMode {
  if (capability.kind !== "write") return "direct";
  if (autonomyRank(level) < autonomyRank("execute_with_approval")) return "refuse";
  if (level === "execute" && capability.sensitivity !== "external_message") return "direct";
  return "confirm";
}

/** Writes are described to the model only from "execute_with_approval" on (below, it is told it may not write). */
export function offersWrites(level: AutonomyLevel): boolean {
  return autonomyRank(level) >= autonomyRank("execute_with_approval");
}

/** Limits of one run (one answer of an app): tool calls at most; the credit budget is the company's or our team's. */
export const AGENT_LIMITS = {
  /** Calls to connected apps for one answer; one more is refused and the run says it stopped there. */
  callsPerRun: 6,
} as const;

/** What a run may do with connected apps at its level (`integrations/server/chat-tools.ts` `ChatAppPolicy`). */
export function runPolicy(level: AutonomyLevel, tools: readonly string[]) {
  return {
    kinds: appToolKinds(tools),
    writeMode: (capability: { kind: "read" | "write"; sensitivity: Sensitivity | null }) => writeMode(level, capability),
    calls: AGENT_LIMITS.callsPerRun,
  };
}

/** What the model is told about its level (in the app's block of the system prompt: the same at every turn). */
export function levelInstruction(level: AutonomyLevel): string {
  switch (level) {
    case "observe":
      return "Autonomy level: Observe. Read what you need and report what you found, with its sources. Do not draft anything to send and do not propose actions.";
    case "recommend":
      return "Autonomy level: Recommend. Read what you need, report it with its sources, then propose what the person could do next as a short list. Never write drafts to send and never act.";
    case "draft":
      return "Autonomy level: Draft. Prepare drafts in your answer for the person to review. You never send, post, create or change anything in another app.";
    case "execute_with_approval":
      return "Autonomy level: Execute with approval. You may prepare a write in a connected app (send, post, create); each one becomes a card the person must confirm before anything happens.";
    case "execute":
      return "Autonomy level: Execute. Writes marked as running at once happen when you call them: say plainly what you did. Messages to people outside still wait for the person's confirmation on a card.";
  }
}

import { isAutonomyLevel, type AutonomyLevel } from "./autonomy";

/**
 * What one run of an app did, shown under its answer in words (Mission 23): its level, each call to a connected
 * app and what came of it, the credits used against its budget, and why it stopped early when it did. Kept with
 * the answer (`messages.context_meta.agent_run`, written by our server only) so it reads the same after a reload.
 * Ids, capability names, counts and codes only: never what was read or sent (that stays in the answer, the
 * sources and the cards). Pure.
 */

export type AgentCallOutcome =
  /** A read ran; `items` were returned. */
  | "read"
  /** A write became a card waiting for the person (or a card already decided, when read again). */
  | "proposed"
  /** A write ran at once (level "execute", nothing sent to people outside). */
  | "done"
  /** The level does not allow writes: nothing was stored or run. */
  | "refused_level"
  /** The capability is not available here (not connected, not allowed, not shared in a group). */
  | "unavailable"
  /** The input was not complete (the model is told to ask). */
  | "invalid"
  /** The app failed, or refused (expired connection, no access). */
  | "failed"
  /** One call more than the run allows: refused, the run stopped there. */
  | "limit";

export type AgentCall = { capability: string; app: string | null; kind: "read" | "write" | null; outcome: AgentCallOutcome; items?: number };

export type AgentRunReport = {
  level: AutonomyLevel;
  calls: AgentCall[];
  /** Calls the run may make at most. */
  maxCalls: number;
  /** Credits this answer used, and the run's budget (null: only the quotas). */
  credits: number;
  budget: number | null;
  /** Why it stopped before its end: the next step would have gone past the budget, or the calls ran out. */
  stopped: "budget" | "steps" | null;
};

const OUTCOMES: readonly AgentCallOutcome[] = ["read", "proposed", "done", "refused_level", "unavailable", "invalid", "failed", "limit"];

/** A stored report, checked field by field (anything unexpected is dropped); null when there is none. */
export function agentRunOf(meta: unknown): AgentRunReport | null {
  const run = (meta as { agent_run?: unknown } | null)?.agent_run as Record<string, unknown> | undefined;
  if (!run || typeof run !== "object" || !isAutonomyLevel(run.level)) return null;
  const calls = (Array.isArray(run.calls) ? run.calls : [])
    .slice(0, 20)
    .flatMap((c: Record<string, unknown>): AgentCall[] =>
      typeof c?.capability === "string" && OUTCOMES.includes(c.outcome as AgentCallOutcome)
        ? [
            {
              capability: c.capability.slice(0, 80),
              app: typeof c.app === "string" ? c.app.slice(0, 40) : null,
              kind: c.kind === "read" ? "read" : c.kind === "write" ? "write" : null,
              outcome: c.outcome as AgentCallOutcome,
              ...(typeof c.items === "number" && Number.isFinite(c.items) ? { items: c.items } : {}),
            },
          ]
        : [],
    );
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
  return {
    level: run.level,
    calls,
    maxCalls: num(run.maxCalls) ?? calls.length,
    credits: num(run.credits) ?? 0,
    budget: num(run.budget),
    stopped: run.stopped === "budget" || run.stopped === "steps" ? run.stopped : null,
  };
}

/** Shown under the answer only when something happened beyond the text: a call, or a stop. */
export function reportWorthShowing(report: AgentRunReport | null | undefined): report is AgentRunReport {
  return Boolean(report && (report.calls.length > 0 || report.stopped));
}

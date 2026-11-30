import { z } from "zod";
import { asData } from "@/modules/providers/untrusted";
import { handlesOf, NODES, nodeDef, WORKFLOW_LIMITS, type Sensitivity } from "./nodes";

/** A workflow as stored (draft or version) and edited: nodes with settings, and the links between them. */
export type WfNode = { id: string; type: string; position: { x: number; y: number }; config: Record<string, unknown> };
export type WfEdge = { id: string; source: string; target: string; handle: string };
/**
 * What every run of the workflow keeps to (frozen with the version at Play): a credit budget per run, the
 * most steps a run may take, and whether each action that writes outside waits for its author's yes.
 */
export type WfSettings = { budget?: number; maxSteps?: number; approveSensitive?: boolean };
export type WfGraph = { nodes: WfNode[]; edges: WfEdge[]; settings?: WfSettings };

const nodeTypes = NODES.map((n) => n.type) as [string, ...string[]];
export const graphSchema = z.object({
  nodes: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9_-]{1,40}$/i),
        type: z.enum(nodeTypes),
        position: z.object({ x: z.number().finite(), y: z.number().finite() }),
        config: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .max(WORKFLOW_LIMITS.nodes),
  edges: z
    .array(z.object({ id: z.string().max(100), source: z.string().max(40), target: z.string().max(40), handle: z.string().max(10).default("out") }))
    .max(WORKFLOW_LIMITS.nodes * 3),
  // A setting out of range is dropped, never a reason to refuse the whole workflow.
  settings: z
    .object({
      budget: z.number().positive().max(WORKFLOW_LIMITS.budgetMax).optional(),
      maxSteps: z.number().int().min(1).max(WORKFLOW_LIMITS.steps).optional(),
      approveSensitive: z.boolean().optional(),
    })
    .optional()
    .catch(undefined),
});

/** The steps a run may take: the workflow's own limit, never above the engine's. */
export const maxStepsOf = (graph: WfGraph) => Math.min(graph.settings?.maxSteps ?? WORKFLOW_LIMITS.steps, WORKFLOW_LIMITS.steps);

export const EMPTY_GRAPH: WfGraph = { nodes: [], edges: [] };

/** The canvas grid: one row per step down the path, one column per branch (steps are 240 × ~80 px). */
export const GRID = { row: 140, column: 300 } as const;

export type GraphIssue = {
  node: string | null;
  code:
    | "no_trigger"
    | "two_triggers"
    | "into_trigger"
    | "unreachable"
    | "cycle"
    | "missing_field"
    | "bad_handle"
    | "dangling"
    | "soon"
    | "too_many"
    | "bad_connection"
    | "few_branches"
    | "few_inputs"
    /** "Publier dans une conversation": one the author does not take part in (or may only read). */
    | "bad_conversation"
    /** It reads the author's own data (Conscience, connected apps, their e-mails or meetings) and posts where others read. */
    | "shared_private";
  field?: string;
};

/**
 * Checks a graph before it can run: one trigger, every node reached from it, no cycle, links leaving
 * by a real exit, required settings filled. `connectionOk` tells whether a chosen connection is usable.
 */
export function validateGraph(
  graph: WfGraph,
  connectionOk: (nodeType: string, connectionId: string) => boolean = () => true,
  /** A conversation a step posts into: one the author may post in (unknown here: our server checks it at Play). */
  conversationOk: (conversationId: string) => boolean = () => true,
): GraphIssue[] {
  const issues: GraphIssue[] = [];
  const ids = new Set(graph.nodes.map((n) => n.id));
  const triggers = graph.nodes.filter((n) => nodeDef(n.type)?.category === "trigger");
  if (graph.nodes.length > WORKFLOW_LIMITS.nodes) issues.push({ node: null, code: "too_many" });
  if (triggers.length === 0) issues.push({ node: null, code: "no_trigger" });
  for (const t of triggers.slice(1)) issues.push({ node: t.id, code: "two_triggers" });

  for (const e of graph.edges) {
    if (!ids.has(e.source) || !ids.has(e.target)) {
      issues.push({ node: ids.has(e.source) ? e.source : null, code: "dangling" });
      continue;
    }
    const source = graph.nodes.find((n) => n.id === e.source)!;
    const target = graph.nodes.find((n) => n.id === e.target)!;
    if (!handlesOf(source).includes(e.handle)) issues.push({ node: source.id, code: "bad_handle" });
    if (nodeDef(target.type)?.category === "trigger") issues.push({ node: target.id, code: "into_trigger" });
  }

  for (const n of graph.nodes) {
    const def = nodeDef(n.type);
    if (!def) continue;
    if (def.status === "soon") issues.push({ node: n.id, code: "soon" });
    for (const f of def.fields) {
      const value = n.config[f.key];
      const empty = value === undefined || value === null || (typeof value === "string" && !value.trim()) || (Array.isArray(value) && value.length === 0);
      if (f.required && empty) issues.push({ node: n.id, code: "missing_field", field: f.key });
      if (f.kind === "connection" && !empty && !connectionOk(n.type, String(value))) issues.push({ node: n.id, code: "bad_connection", field: f.key });
      if (f.kind === "conversation" && !empty && !conversationOk(String(value))) issues.push({ node: n.id, code: "bad_conversation", field: f.key });
    }
    // Parallel branches: a split needs two branches to be one; a join gathers at least two paths.
    if (n.type === "logic.parallel" && new Set(graph.edges.filter((e) => e.source === n.id).map((e) => e.handle)).size < 2) issues.push({ node: n.id, code: "few_branches" });
    if (n.type === "logic.join" && graph.edges.filter((e) => e.target === n.id).length < 2) issues.push({ node: n.id, code: "few_inputs" });
  }

  if (hasCycle(graph)) issues.push({ node: null, code: "cycle" });
  if (triggers.length > 0) {
    const reached = reachable(graph, triggers[0].id);
    for (const n of graph.nodes) if (!reached.has(n.id) && nodeDef(n.type)?.category !== "trigger") issues.push({ node: n.id, code: "unreachable" });
  }
  return issues;
}

export function reachable(graph: WfGraph, from: string): Set<string> {
  const seen = new Set<string>([from]);
  const queue = [from];
  while (queue.length) {
    const id = queue.shift()!;
    for (const e of graph.edges) if (e.source === id && !seen.has(e.target)) {
      seen.add(e.target);
      queue.push(e.target);
    }
  }
  return seen;
}

function hasCycle(graph: WfGraph): boolean {
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): boolean => {
    if (state.get(id) === 1) return true;
    if (state.get(id) === 2) return false;
    state.set(id, 1);
    for (const e of graph.edges) if (e.source === id && visit(e.target)) return true;
    state.set(id, 2);
    return false;
  };
  return graph.nodes.some((n) => visit(n.id));
}

/**
 * The steps that read the author's own data: the Conscience (what they may read), a connected app (their mailbox,
 * files, calendar), or a trigger that brings their e-mails or meeting reports. A workflow with one of them posts its
 * result only where its author is the only reader (docs/WORKFLOWS.md "Scheduled tasks from the chat"): in a shared
 * conversation, the others would read what only the author may (CLAUDE.md §4.4, the group rule).
 */
export function readsPrivateData(graph: WfGraph): boolean {
  return graph.nodes.some((n) => n.type === "ai.memory" || n.type === "trigger.email" || n.type === "trigger.meeting" || nodeDef(n.type)?.category === "apps");
}

/** The conversations a workflow posts into ("Publier dans une conversation"), in the order of its steps. */
export function postTargets(graph: WfGraph): string[] {
  return [...new Set(graph.nodes.filter((n) => n.type === "action.post_conversation" && typeof n.config.conversation === "string" && n.config.conversation).map((n) => String(n.config.conversation)))];
}

/** What turning the workflow on may do without asking again (the warning before Play). */
export function sensitivities(graph: WfGraph): Sensitivity[] {
  return [...new Set(graph.nodes.map((n) => nodeDef(n.type)?.sensitivity).filter((s): s is Sensitivity => Boolean(s)))];
}

// ─── Variables: {{trigger.subject}}, {{steps.n2.text}}, {{vars.client}}, {{loop.item}} ───────────

export type RunScope = { trigger: unknown; steps: Record<string, unknown>; vars: Record<string, unknown>; loop?: { item: unknown; index: number } };

export function lookup(scope: RunScope, path: string): unknown {
  const parts = path.split(".").filter(Boolean);
  let value: unknown = scope;
  for (const part of parts) {
    if (value === null || value === undefined) return undefined;
    if (Array.isArray(value) && /^\d+$/.test(part)) value = value[Number(part)];
    else if (typeof value === "object") value = (value as Record<string, unknown>)[part];
    else return undefined;
  }
  return value;
}

const asText = (v: unknown): string => (v === undefined || v === null ? "" : typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v));

/** Fills a text's {{variables}}. A text that is exactly one variable keeps its value (a list stays a list). */
export function fill(template: unknown, scope: RunScope): unknown {
  if (typeof template !== "string") return template;
  const whole = /^\s*\{\{\s*([\w.]+)\s*\}\}\s*$/.exec(template);
  if (whole) return lookup(scope, whole[1]);
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, path: string) => asText(lookup(scope, path)));
}

export function fillText(template: unknown, scope: RunScope): string {
  return asText(fill(template, scope));
}

/**
 * A text as far as the run knows it now (an approval's preview): values already there are put in; a
 * variable from a step that has not run yet stays written `{{steps.n5.text}}`, to show it comes later.
 */
export function fillKnown(template: unknown, scope: RunScope): string {
  if (typeof template !== "string") return asText(template);
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (whole, path: string) => {
    const [root, id] = path.split(".");
    if (root === "steps" && id && !(id in scope.steps)) return whole;
    return asText(lookup(scope, path));
  });
}

/**
 * A template as an AI step reads it: the author's own words stay as written (they are the step's
 * instructions); every value put in from the run — the trigger (a webhook, an e-mail), an app, the
 * memory, an earlier AI step, a variable — is delimited as data, never to be followed as instructions.
 */
export function fillForModel(template: unknown, scope: RunScope): string {
  if (typeof template !== "string") return asData(asText(template), { source: "workflow_step" });
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, path: string) => asData(asText(lookup(scope, path)), { source: "workflow_step", from: path }));
}

/** The variables a text uses (to show and check them in the editor). */
export function variablesIn(text: string): string[] {
  return [...text.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]);
}

export function compare(left: unknown, operator: string, right: unknown): boolean {
  const l = asText(left).trim();
  const r = asText(right).trim();
  const num = (s: string) => Number(s.replace(",", "."));
  switch (operator) {
    case "equals":
      return l.toLowerCase() === r.toLowerCase();
    case "not_equals":
      return l.toLowerCase() !== r.toLowerCase();
    case "contains":
      return l.toLowerCase().includes(r.toLowerCase());
    case "not_contains":
      return !l.toLowerCase().includes(r.toLowerCase());
    case "is_empty":
      return l === "" || l === "[]" || l === "{}";
    case "not_empty":
      return !(l === "" || l === "[]" || l === "{}");
    case "greater":
      return Number.isFinite(num(l)) && Number.isFinite(num(r)) && num(l) > num(r);
    case "less":
      return Number.isFinite(num(l)) && Number.isFinite(num(r)) && num(l) < num(r);
    default:
      return false;
  }
}

// ─── Schedule: the next time a scheduled trigger is due (in the company's time zone) ───────────────

/** The companies' time zone: the app's (`src/i18n/request.ts`), the one every schedule is read in. */
export const WORKFLOW_TIME_ZONE = "Europe/Paris";

/** Minutes east of UTC for a zone at a moment (Intl, no library). */
function zoneOffset(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return Math.round((asUtc - at.getTime()) / 60_000);
}

export function nextRun(config: Record<string, unknown>, after: Date, timeZone = WORKFLOW_TIME_ZONE): Date {
  const frequency = String(config.frequency ?? "daily");
  if (frequency === "hourly") {
    const next = new Date(after);
    next.setUTCMinutes(0, 0, 0);
    next.setUTCHours(next.getUTCHours() + 1);
    return next;
  }
  const [hh, mm] = String(config.time ?? "08:00").split(":").map((v) => Number(v) || 0);
  const weekday = Number(config.weekday ?? 1);
  for (let d = 0; d <= 8; d++) {
    const offset = zoneOffset(after, timeZone);
    const local = new Date(after.getTime() + offset * 60_000);
    const candidateLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + d, hh, mm);
    const candidate = new Date(candidateLocal - zoneOffset(new Date(candidateLocal), timeZone) * 60_000);
    const day = new Date(candidateLocal).getUTCDay();
    if (candidate <= after) continue;
    if (frequency === "weekdays" && (day === 0 || day === 6)) continue;
    if (frequency === "weekly" && day !== weekday) continue;
    return candidate;
  }
  return new Date(after.getTime() + 86_400_000);
}

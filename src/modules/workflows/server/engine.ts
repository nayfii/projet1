import "server-only";
import { logEvent } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";
import { runCapability, usableConnection } from "@/modules/integrations/server/access";
import { approvalHours, gateId, nextActions, previewAction, type ActionPreview } from "../approval";
import { fill, fillText, graphSchema, maxStepsOf, nextRun, readsPrivateData, type RunScope, type WfGraph, type WfNode } from "../graph";
import { errorPolicy, handlesOf, nodeDef, WORKFLOW_LIMITS } from "../nodes";
import { anyDecided, approvalFor, cancelApprovals, expireApproval, requestApproval, type ApprovalState } from "./control";
import { enqueueRun } from "./run-data";
import { actorFor, runBudget, RunStop, sensitiveSpans, type Actor, type RunBudget } from "./runtime";
import { executeStep, StepError, type StepContext } from "./steps";

export { enqueueRun };

/**
 * The workflow engine (CLAUDE.md §12). A run is a row in a queue; one executor at a time holds it (a
 * lease); each step is recorded BEFORE it acts, so a run that resumes after an interruption never
 * repeats an action that may already have happened (an e-mail is never sent twice: an action found
 * "running" from an earlier attempt fails as "interrupted" instead). Reads and AI steps are retried
 * twice on provider errors; actions are not. Test runs execute reads and AI for real and never act:
 * each action shows what it would have done.
 *
 * Mission 21 (docs/WORKFLOWS.md "Engine"): a run may wait for a person's yes or no (an approval step,
 * or every sensitive action when the workflow asks for it), the way a delay waits — in the queue, never
 * in memory; up to three branches run at the same time ("En parallèle", gathered by "Rejoindre"), at
 * most three steps at once per run; a run keeps to its credit budget and its number of steps; a failed
 * step stops the run, continues, or follows its "Erreur" exit.
 *
 * This file keeps the queue (its own rows: runs, steps, the workflow being run). What a step does is in
 * `steps.ts`, which reaches data only through the run's actor (`run-data.ts`, bound to one company and
 * one person): the database client here never reaches a step.
 */

type Admin = ReturnType<typeof createAdminClient>;
type RunRow = {
  id: string;
  workflow_id: string;
  company_id: string;
  version_id: string | null;
  graph: unknown;
  mode: "live" | "test";
  trigger: string;
  input: Record<string, unknown>;
  status: string;
  started_at: string | null;
  triggered_by: string | null;
  chain: string[];
  credits_used: number;
};
type StepRow = { node_id: string; iteration: number; status: string; output: unknown };
type StepStatus = "running" | "waiting" | "succeeded" | "failed" | "skipped" | "simulated";
/** What a step's row is recorded for: a node of the graph, or the automatic approval in front of one. */
type StepRef = { id: string; type: string };

const RETRYABLE: ReadonlySet<string> = new Set(["provider_error", "rate_limited"]);
/** Codes that end a run as cancelled (a person said no, nobody answered, the workflow was paused), not failed. */
const CANCELLING: ReadonlySet<string> = new Set(["cancelled", "approval_refused", "approval_expired"]);
/** Codes no error policy can absorb: the run's own limits. */
const FATAL: ReadonlySet<string> = new Set(["budget_exceeded"]);
const DONE_STATUSES: ReadonlySet<string> = new Set(["succeeded", "simulated", "skipped"]);
const TIME_BUDGET_MS = 240_000;
const LEASE_MS = 5 * 60_000;

// ─── Queue ───────────────────────────────────────────────────────────────────

/** Takes the run if nobody holds it and it is due. Returns null when another executor has it. */
async function claim(admin: Admin, runId: string): Promise<RunRow | null> {
  const now = new Date().toISOString();
  const { data: row } = await admin.from("workflow_runs").select("id, status, lease_until, resume_at, attempt").eq("id", runId).maybeSingle();
  if (!row || !["queued", "waiting", "running"].includes(row.status)) return null;
  if (row.lease_until && row.lease_until > now) return null;
  if (row.resume_at && row.resume_at > now) return null;
  const { data } = await admin
    .from("workflow_runs")
    .update({ status: "running", lease_until: new Date(Date.now() + LEASE_MS).toISOString(), attempt: row.attempt + 1, resume_at: null })
    .eq("id", runId)
    .eq("attempt", row.attempt)
    .select("id, workflow_id, company_id, version_id, graph, mode, trigger, input, status, started_at, triggered_by, chain, credits_used")
    .maybeSingle();
  if (!data) return null;
  if (!data.started_at) await admin.from("workflow_runs").update({ started_at: now }).eq("id", runId);
  return data as unknown as RunRow;
}

async function finish(admin: Admin, runId: string, status: "succeeded" | "failed" | "cancelled", error?: { code: string; node?: string | null }) {
  const { data } = await admin
    .from("workflow_runs")
    .update({ status, finished_at: new Date().toISOString(), lease_until: null, error_code: error?.code ?? null, error_node: error?.node ?? null })
    .eq("id", runId)
    .select("workflow_id, mode, trigger, started_at")
    .maybeSingle();
  // What the run still asked of someone is withdrawn: the "À valider" list only shows live requests.
  await cancelApprovals(runId);
  // Ids, codes and durations only (docs/OBSERVABILITY.md).
  logEvent(status === "failed" ? "warn" : "info", "workflow.run_finished", {
    run: runId,
    workflow: data?.workflow_id ?? null,
    status,
    mode: data?.mode ?? null,
    trigger: data?.trigger ?? null,
    code: error?.code ?? null,
    ms: data?.started_at ? Date.now() - Date.parse(data.started_at) : null,
  });
}

// ─── Execution ───────────────────────────────────────────────────────────────

/** Where a run waits: a delay (until a time) or an approval (until an answer, at most its expiry). */
type Wait = { nodeId: string; type: string; iteration: number; approvalId?: string };
/** A path walked to its end, or stopped to wait: `resumeAt` null means "as soon as possible" (out of time). */
type Outcome = { kind: "done" } | Paused;
type Paused = { kind: "paused"; resumeAt: string | null; waits: Wait[] };
const DONE: Outcome = { kind: "done" };
const isPaused = (o: unknown): o is Paused => typeof o === "object" && o !== null && (o as Paused).kind === "paused";

/** Runs (or resumes) one run as far as it can go now. Safe to call twice: the lease decides. `deadline`: the clock's own (a batch of runs shares one). */
export async function executeRun(runId: string, options: { deadline?: number } = {}): Promise<void> {
  const admin = createAdminClient();
  const run = await claim(admin, runId);
  if (!run) return;
  const started = Date.now();
  const deadline = Math.min(options.deadline ?? Number.POSITIVE_INFINITY, started + TIME_BUDGET_MS);
  // The run's company and its workflow's must be the same: a run queued for another company does nothing.
  const { data: workflow } = await admin.from("workflows").select("id, owner_id, status, company_id").eq("id", run.workflow_id).eq("company_id", run.company_id).maybeSingle();
  if (!workflow) return finish(admin, run.id, "cancelled", { code: "not_found" });
  if (run.mode === "live" && workflow.status !== "active" && run.trigger !== "manual") return finish(admin, run.id, "cancelled", { code: "paused" });

  let graph: WfGraph | null = null;
  if (run.mode === "test") graph = graphSchema.safeParse(run.graph).data ?? null;
  else if (run.version_id) {
    const { data: version } = await admin.from("workflow_versions").select("graph").eq("id", run.version_id).eq("workflow_id", workflow.id).maybeSingle();
    graph = graphSchema.safeParse(version?.graph).data ?? null;
  }
  if (!graph) return finish(admin, run.id, "failed", { code: "invalid" });

  // A test runs with the rights of the person testing it (they see its results); a live run with those
  // of the person who turned the workflow on. Nobody reaches a memory or an app through someone else.
  const tester = run.mode === "test" ? run.triggered_by : null;
  let actor: Actor;
  try {
    actor = await actorFor(run.company_id, tester ?? workflow.owner_id);
  } catch {
    if (!tester) await admin.from("workflows").update({ status: "paused", next_run_at: null }).eq("id", workflow.id);
    return finish(admin, run.id, "failed", { code: "owner_inactive" });
  }

  const { data: stepRows } = await admin.from("workflow_run_steps").select("node_id, iteration, status, output").eq("run_id", run.id);
  const previous = new Map<string, StepRow>(((stepRows ?? []) as StepRow[]).map((s) => [`${s.node_id}:${s.iteration}`, s]));
  const scope: RunScope = { trigger: run.input, steps: {}, vars: {} };
  for (const s of previous.values()) if (s.status === "succeeded" || s.status === "simulated") scope.steps[s.node_id] = s.output;
  // Variables set before a wait or an interruption come back too.
  for (const n of graph.nodes) {
    const done = n.type === "logic.set" ? previous.get(`${n.id}:0`) : undefined;
    if (done?.status === "succeeded") scope.vars[String(n.config.name)] = (done.output as { value?: unknown } | null)?.value;
  }
  // Providers kept away from the memories this run has read (and those of the run that started it):
  // every later AI step avoids them. Rebuilt from the recorded steps when a run resumes.
  const blockedProviders = new Set<string>(providerList((run.input as { __blocked_providers?: unknown }).__blocked_providers));
  for (const s of previous.values()) {
    if (graph.nodes.find((n) => n.id === s.node_id)?.type === "ai.memory") for (const p of providerList((s.output as { blocked_providers?: unknown } | null)?.blocked_providers)) blockedProviders.add(p);
  }
  const credits = Number(run.credits_used ?? 0);
  const ctx: Ctx = {
    admin,
    run: { ...run, chain: Array.isArray(run.chain) ? run.chain : [] },
    graph,
    actor,
    scope,
    previous,
    follow: [],
    deadline,
    workflowId: workflow.id,
    blockedProviders,
    budget: runBudget(graph.settings?.budget ?? null, credits),
    savedCredits: credits,
    maxSteps: maxStepsOf(graph),
    steps: 0,
    slots: semaphore(WORKFLOW_LIMITS.parallelSteps),
    readsPrivate: readsPrivateData(graph) || ["email", "meeting", "workflow"].includes(run.trigger),
  };

  let again = false;
  try {
    const trigger = graph.nodes.find((n) => nodeDef(n.type)?.category === "trigger");
    if (!trigger) throw new StepError("invalid");
    await record(ctx, trigger, 0, "succeeded", run.input, 0);
    scope.steps[trigger.id] = run.input;
    const outcome = await walk(ctx, successors(graph, trigger.id, "out"), { iteration: 0, seen: new Set([trigger.id]) });
    if (outcome.kind === "paused") again = await park(ctx, outcome);
    else {
      await finish(admin, run.id, "succeeded");
      await admin.from("workflows").update({ last_run_at: new Date().toISOString() }).eq("id", workflow.id);
    }
  } catch (error) {
    const code = error instanceof NodeFailure || error instanceof StepError || error instanceof RunStop ? error.code : "provider_error";
    const node = error instanceof NodeFailure ? error.node : null;
    await persistCredits(ctx);
    await finish(admin, run.id, CANCELLING.has(code) ? "cancelled" : "failed", { code, node });
  }
  // Answered while the run was still going: it goes on now rather than waiting for the clock.
  if (again && Date.now() < deadline) await executeRun(run.id, options);
  // Workflows started by this one ("Déclencher un autre workflow"): run now if there is time left.
  for (const id of ctx.follow) if (Date.now() - started < TIME_BUDGET_MS / 2 && Date.now() < deadline) await executeRun(id, options);
}

/**
 * The run waits: in the queue (as soon as possible, when it ran out of time), or until the first of its
 * delays ends or its approvals expire. Returns true when one of those approvals was answered meanwhile
 * (the decision found the run still going, so it could not put it back in the queue itself).
 */
async function park(ctx: Ctx, outcome: Paused): Promise<boolean> {
  await persistCredits(ctx);
  const { admin, run } = ctx;
  if (outcome.resumeAt === null) {
    await admin.from("workflow_runs").update({ status: "queued", lease_until: null }).eq("id", run.id);
    return false;
  }
  await admin.from("workflow_runs").update({ status: "waiting", resume_at: outcome.resumeAt, lease_until: null }).eq("id", run.id);
  const asked = outcome.waits.map((w) => w.approvalId).filter((id): id is string => Boolean(id));
  if (!(await anyDecided(asked))) return false;
  const { data } = await admin.from("workflow_runs").update({ status: "queued", resume_at: null }).eq("id", run.id).eq("status", "waiting").select("id").maybeSingle();
  return Boolean(data);
}

class NodeFailure extends Error {
  constructor(readonly code: string, readonly node: string) {
    super(code);
  }
}

type Ctx = {
  admin: Admin;
  run: RunRow;
  graph: WfGraph;
  actor: Actor;
  scope: RunScope;
  previous: Map<string, StepRow>;
  follow: string[];
  /** When this invocation must stop and put the run back in the queue (its own budget, or the clock's). */
  deadline: number;
  workflowId: string;
  blockedProviders: Set<string>;
  budget: RunBudget;
  savedCredits: number;
  maxSteps: number;
  /** Steps walked in this invocation (resumed ones included, so the count is the run's). */
  steps: number;
  /** At most `parallelSteps` steps of the run act at the same time, however many branches are open. */
  slots: Semaphore;
  /** The run may carry its actor's own data (`readsPrivateData`, or started by an e-mail, a meeting, another workflow). */
  readsPrivate: boolean;
};

/** A recorded list of provider ids (step output or chained run input); anything else reads as none. */
function providerList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((p): p is string => typeof p === "string" && /^[a-z]{2,20}$/.test(p)) : [];
}

function successors(graph: WfGraph, nodeId: string, handle: string): WfNode[] {
  return graph.edges.filter((e) => e.source === nodeId && e.handle === handle).map((e) => graph.nodes.find((n) => n.id === e.target)).filter((n): n is WfNode => Boolean(n));
}

type Semaphore = { run<T>(work: () => Promise<T>): Promise<T> };

/** Lets `size` tasks run at once; the next waits for a free slot (handed over directly, never one too many). */
function semaphore(size: number): Semaphore {
  let active = 0;
  const waiting: (() => void)[] = [];
  return {
    async run(work) {
      if (active < size) active++;
      else await new Promise<void>((resolve) => waiting.push(resolve));
      try {
        return await work();
      } finally {
        const next = waiting.shift();
        if (next) next();
        else active--;
      }
    },
  };
}

/** A branch of "En parallèle": stops before its next step when told; reaching "Rejoindre" ends it there. */
type Branch = { stopped: () => boolean; arrive: (join: WfNode) => void; reuseOnly: boolean };
type WalkOptions = { iteration: number; loop?: { item: unknown; index: number }; seen: Set<string>; branch?: Branch };

const isDone = (ctx: Ctx, nodeId: string, iteration: number) => DONE_STATUSES.has(ctx.previous.get(`${nodeId}:${iteration}`)?.status ?? "");

/** Walks the graph breadth-first from `start`; a node runs once per iteration even if several paths reach it. */
async function walk(ctx: Ctx, start: WfNode[], opts: WalkOptions): Promise<Outcome> {
  const queue = [...start];
  while (queue.length) {
    const node = queue.shift()!;
    if (opts.seen.has(node.id)) continue;
    if (opts.branch) {
      // A branch ends where the branches meet; the split that started it runs "Rejoindre" once.
      if (node.type === "logic.join") {
        opts.branch.arrive(node);
        continue;
      }
      if (opts.branch.stopped()) return DONE;
      // The first branch already won its race in an earlier attempt: the others only replay what they did.
      if (opts.branch.reuseOnly && !isDone(ctx, node.id, opts.iteration)) continue;
    }
    opts.seen.add(node.id);
    if (++ctx.steps > ctx.maxSteps) throw new StepError("max_steps");
    // Out of time for this invocation: back in the queue, resumed where it stopped.
    if (Date.now() > ctx.deadline) return { kind: "paused", resumeAt: null, waits: [] };
    if (ctx.run.mode === "live") {
      const { data: wf } = await ctx.admin.from("workflows").select("status").eq("id", ctx.workflowId).maybeSingle();
      if (wf?.status !== "active" && ctx.run.trigger !== "manual") throw new StepError("cancelled");
    }
    const scope: RunScope = { ...ctx.scope, loop: opts.loop };
    const result = await runNode(ctx, node, opts.iteration, scope);
    if (isPaused(result)) return result;
    if (node.type === "logic.loop") {
      const items = result.items ?? [];
      for (let i = 0; i < items.length; i++) {
        const outcome = await walk(ctx, successors(ctx.graph, node.id, "each"), { iteration: opts.iteration * 100 + i + 1, loop: { item: items[i], index: i }, seen: new Set(), branch: opts.branch });
        if (outcome.kind === "paused") return outcome;
      }
      queue.push(...successors(ctx.graph, node.id, "done"));
      continue;
    }
    if (node.type === "logic.parallel") {
      const outcome = await runParallel(ctx, node, opts);
      if (isPaused(outcome)) return outcome;
      queue.push(...outcome.next);
      continue;
    }
    for (const handle of result.handles) queue.push(...successors(ctx.graph, node.id, handle));
  }
  return DONE;
}

const joinMode = (join: WfNode): "all" | "any" => (join.config.mode === "any" ? "any" : "all");

/** The joins the branches of a split lead to (each path followed until it meets one). */
function joinsAfter(graph: WfGraph, split: WfNode, exits: string[]): WfNode[] {
  const found = new Map<string, WfNode>();
  const seen = new Set<string>([split.id]);
  const queue = exits.flatMap((h) => successors(graph, split.id, h));
  while (queue.length) {
    const node = queue.shift()!;
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    if (node.type === "logic.join") found.set(node.id, node);
    else for (const h of handlesOf(node)) queue.push(...successors(graph, node.id, h));
  }
  return [...found.values()];
}

/**
 * "En parallèle": each linked exit is a branch, all walked at the same time (each step still recorded
 * before it acts; at most `parallelSteps` act at once). A branch ends at "Rejoindre". Once every branch
 * has ended, each join reached runs once and the run goes on after it. "La première arrivée": the first
 * branch to reach it stops the others before their next step (a step under way finishes; what they were
 * waiting for is withdrawn). A step that fails with "Arrêter" stops the other branches the same way, then
 * the run fails; "Continuer" and "Erreur" stay inside their branch.
 */
async function runParallel(ctx: Ctx, split: WfNode, opts: WalkOptions): Promise<{ kind: "done"; next: WfNode[] } | Paused> {
  const exits = handlesOf(split).filter((h) => successors(ctx.graph, split.id, h).length > 0);
  const joins = joinsAfter(ctx.graph, split, exits);
  const reuseOnly = Boolean(opts.branch?.reuseOnly) || joins.some((j) => joinMode(j) === "any" && isDone(ctx, j.id, opts.iteration));
  const arrivals = new Map<string, { join: WfNode; from: string[] }>();
  let stop = false;
  let failure: unknown = null;
  const outcomes = await Promise.all(
    exits.map(async (exit): Promise<Outcome> => {
      try {
        return await walk(ctx, successors(ctx.graph, split.id, exit), {
          iteration: opts.iteration,
          loop: opts.loop,
          seen: opts.seen,
          branch: {
            reuseOnly,
            stopped: () => stop || Boolean(opts.branch?.stopped()),
            arrive: (join) => {
              const arrival = arrivals.get(join.id) ?? { join, from: [] };
              arrival.from.push(exit);
              arrivals.set(join.id, arrival);
              if (joinMode(join) === "any") stop = true;
            },
          },
        });
      } catch (error) {
        failure ??= error;
        stop = true;
        return DONE;
      }
    }),
  );
  if (failure) throw failure;
  const paused = outcomes.filter(isPaused);
  const raced = [...arrivals.values()].some((a) => joinMode(a.join) === "any");
  if (paused.length && !raced) {
    const times = paused.map((p) => p.resumeAt);
    return { kind: "paused", resumeAt: times.includes(null) ? null : times.sort()[0], waits: paused.flatMap((p) => p.waits) };
  }
  // The race is won: what the other branches still waited for (a delay, an approval) is withdrawn.
  for (const w of paused.flatMap((p) => p.waits)) {
    await record(ctx, { id: w.nodeId, type: w.type }, w.iteration, "skipped", { withdrawn: true }, null);
    if (w.approvalId) await cancelApprovals(ctx.run.id, { nodeId: w.nodeId, iteration: w.iteration });
  }
  const next: WfNode[] = [];
  for (const { join, from } of arrivals.values()) {
    opts.seen.add(join.id);
    const before = ctx.previous.get(`${join.id}:${opts.iteration}`);
    const output = before && DONE_STATUSES.has(before.status) ? before.output : { mode: joinMode(join), arrived: from, first: from[0] ?? null };
    if (!(before && DONE_STATUSES.has(before.status))) await record(ctx, join, opts.iteration, "succeeded", output, 0);
    ctx.scope.steps[join.id] = output;
    next.push(...successors(ctx.graph, join.id, "out"));
  }
  return { kind: "done", next };
}

async function record(ctx: Ctx, node: StepRef, iteration: number, status: StepStatus, output: unknown, durationMs: number | null, error?: string) {
  const row = {
    run_id: ctx.run.id,
    company_id: ctx.run.company_id,
    node_id: node.id,
    node_type: node.type,
    iteration,
    status,
    output: output === undefined ? null : (cap(output) as never),
    error_code: error ?? null,
    finished_at: status === "running" || status === "waiting" ? null : new Date().toISOString(),
    duration_ms: durationMs,
  };
  await ctx.admin.from("workflow_run_steps").upsert(row, { onConflict: "run_id,node_id,iteration" });
}

/** What the run has spent, kept on the run (its budget goes on counting when it resumes). */
async function persistCredits(ctx: Ctx) {
  const spent = Math.round(ctx.budget.spent * 1e6) / 1e6;
  if (spent === ctx.savedCredits) return;
  ctx.savedCredits = spent;
  await ctx.admin.from("workflow_runs").update({ credits_used: spent }).eq("id", ctx.run.id);
}

/** Outputs are kept for the next steps and the run's history, cut to a sane size. */
function cap(value: unknown): unknown {
  const text = JSON.stringify(value ?? null);
  if (text.length <= 60_000) return value;
  if (value && typeof value === "object" && "text" in (value as Record<string, unknown>)) {
    return { ...(value as Record<string, unknown>), text: String((value as Record<string, unknown>).text).slice(0, 40_000), truncated: true };
  }
  return { truncated: true, preview: text.slice(0, 40_000) };
}

type NodeResult = { handles: string[]; items?: unknown[] };

async function runNode(ctx: Ctx, node: WfNode, iteration: number, scope: RunScope): Promise<NodeResult | Paused> {
  const def = nodeDef(node.type);
  if (!def || def.status !== "available") throw new NodeFailure("invalid", node.id);
  const key = `${node.id}:${iteration}`;
  const before = ctx.previous.get(key);
  const policy = def.canContinue ? errorPolicy(node.config) : "stop";

  // Already done in an earlier attempt: reuse its output, do not act again.
  if (before && DONE_STATUSES.has(before.status)) {
    ctx.scope.steps[node.id] = before.output;
    if (node.type === "logic.set" && before.status === "succeeded") ctx.scope.vars[String(node.config.name)] = (before.output as { value?: unknown } | null)?.value;
    return handlesFrom(node, before.output);
  }
  // Failed in an earlier attempt, and the workflow went on past it ("Continuer" / "Erreur"): never tried again.
  if (before?.status === "failed" && policy !== "stop") {
    ctx.scope.steps[node.id] = before.output ?? { error: "provider_error" };
    return { handles: [policy === "branch" ? "error" : "out"] };
  }
  // Started but not finished in an earlier attempt: an action may have happened — never repeat it.
  if (before?.status === "running" && def.category === "action") {
    await record(ctx, node, iteration, "failed", null, null, "interrupted");
    throw new NodeFailure("interrupted", node.id);
  }

  if (node.type === "logic.parallel") {
    const branches = handlesOf(node).filter((h) => successors(ctx.graph, node.id, h).length > 0);
    await record(ctx, node, iteration, "succeeded", { branches }, 0);
    ctx.scope.steps[node.id] = { branches };
    return { handles: [] };
  }
  // "Rejoindre" reached outside parallel branches (after a condition, say): the paths simply meet.
  if (node.type === "logic.join") {
    const output = { mode: joinMode(node), arrived: [], first: null };
    await record(ctx, node, iteration, "succeeded", output, 0);
    ctx.scope.steps[node.id] = output;
    return { handles: ["out"] };
  }

  // Delay: a live run waits in the queue (not in memory); a test run goes straight on.
  if (node.type === "logic.delay") {
    const minutes = Math.min(Number(node.config.amount ?? 1) * (node.config.unit === "hours" ? 60 : 1), WORKFLOW_LIMITS.delayMinutes);
    if (ctx.run.mode === "test") {
      await record(ctx, node, iteration, "simulated", { waited_minutes: 0, would_wait_minutes: minutes }, 0);
      return { handles: ["out"] };
    }
    const until = before?.status === "running" || before?.status === "waiting" ? (before.output as { until?: string } | null)?.until : null;
    if (until && Date.parse(until) <= Date.now()) {
      await record(ctx, node, iteration, "succeeded", { waited_minutes: minutes }, null);
      return { handles: ["out"] };
    }
    const resumeAt = until ?? new Date(Date.now() + minutes * 60_000).toISOString();
    if (!until) await record(ctx, node, iteration, "waiting", { until: resumeAt }, null);
    return { kind: "paused", resumeAt, waits: [{ nodeId: node.id, type: node.type, iteration }] };
  }

  // "Demander une validation": what the next actions will receive, and the person's yes or no.
  if (node.type === "logic.approval") {
    const previews = nextActions(ctx.graph, node.id).map((n) => previewAction(n, scope));
    return approval(ctx, node, iteration, scope, { previews, message: fillText(node.config.message, scope), hours: approvalHours(node.config), failOn: node.id });
  }

  // A test never acts: it shows what the action would have done. Except a post into a Cendr conversation the
  // tester takes part in (`testRuns`): nothing leaves Cendr, and they see what will arrive, marked as a test.
  if (ctx.run.mode === "test" && (def.category === "action" || node.type === "action.run_workflow") && !def.testRuns) {
    const preview = Object.fromEntries(def.fields.filter((f) => f.kind !== "connection").map((f) => [f.key, fill(node.config[f.key], scope)]));
    await record(ctx, node, iteration, "simulated", { not_sent: true, would: preview }, 0);
    ctx.scope.steps[node.id] = { not_sent: true, would: preview };
    return { handles: ["out"] };
  }

  // The workflow asks for its author's yes before each action that writes outside (Play says so).
  if (ctx.run.mode === "live" && def.sensitivity && ctx.graph.settings?.approveSensitive) {
    const gate = await approval(ctx, { id: gateId(node.id), type: "logic.approval" }, iteration, scope, {
      previews: [previewAction(node, scope)],
      message: "",
      hours: WORKFLOW_LIMITS.defaultApprovalHours,
      failOn: node.id,
    });
    if (isPaused(gate)) return gate;
  }

  await record(ctx, node, iteration, "running", null, null);
  const t0 = Date.now();
  const attempts = def.category === "action" ? 1 : 3;
  let lastError = "provider_error";
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, attempt * 1500));
    try {
      const output = await ctx.slots.run(() => withTimeout(executeStep(stepContext(ctx, iteration), node, scope), WORKFLOW_LIMITS.stepTimeoutMs));
      await persistCredits(ctx);
      await record(ctx, node, iteration, "succeeded", output, Date.now() - t0);
      ctx.scope.steps[node.id] = output;
      if (node.type === "logic.set") ctx.scope.vars[String(node.config.name)] = (output as { value: unknown }).value;
      return handlesFrom(node, output);
    } catch (error) {
      lastError = error instanceof StepError || error instanceof RunStop ? error.code : "provider_error";
      if (!RETRYABLE.has(lastError)) break;
    }
  }
  await persistCredits(ctx);
  const absorbed = policy !== "stop" && !FATAL.has(lastError);
  await record(ctx, node, iteration, "failed", absorbed ? { error: lastError } : null, Date.now() - t0, lastError);
  if (!absorbed) throw new NodeFailure(lastError, node.id);
  // "Continuer": the next step goes on; "Erreur": the run follows the step's error exit. `{{steps.<id>.error}}` says why.
  ctx.scope.steps[node.id] = { error: lastError };
  return { handles: [policy === "branch" ? "error" : "out"] };
}

/**
 * An approval (a step of its own, or the automatic one in front of a sensitive action). Recorded as
 * "waiting" before anything is asked; then asked once (a resumed run finds the same request) of the
 * person whose rights the run uses, with what will happen — the preview, Hide's sensitive passages
 * marked. Approved: the run goes on. Refused or expired: the run stops there (cancelled, nothing sent).
 * In a test, nobody is asked: the step shows what would have been asked and the test goes on.
 */
async function approval(ctx: Ctx, step: StepRef, iteration: number, scope: RunScope, ask: { previews: ActionPreview[]; message: string; hours: number; failOn: string }): Promise<NodeResult | Paused> {
  const before = ctx.previous.get(`${step.id}:${iteration}`);
  if (before && DONE_STATUSES.has(before.status)) {
    ctx.scope.steps[step.id] = before.output;
    return { handles: ["out"] };
  }
  if (ctx.run.mode === "test") {
    const output = { would_ask: true, message: ask.message, preview: ask.previews };
    await record(ctx, step, iteration, "simulated", output, 0);
    ctx.scope.steps[step.id] = output;
    return { handles: ["out"] };
  }
  let state: ApprovalState | null = before ? await approvalFor(ctx.run.id, step.id, iteration) : null;
  if (!state) {
    const expiresAt = (before?.output as { expires_at?: string } | null)?.expires_at ?? new Date(Date.now() + ask.hours * 3_600_000).toISOString();
    if (!before) await record(ctx, step, iteration, "waiting", { expires_at: expiresAt }, null);
    const values = ask.previews.flatMap((p) => p.fields.map((f) => f.value));
    const spans = await sensitiveSpans(ctx.actor, values).catch(() => values.map(() => []));
    let i = 0;
    const preview = ask.previews.map((p) => ({ ...p, fields: p.fields.map((f) => ({ ...f, spans: spans[i++] ?? [] })) }));
    state = await requestApproval({
      runId: ctx.run.id,
      workflowId: ctx.workflowId,
      companyId: ctx.run.company_id,
      nodeId: step.id,
      iteration,
      approverId: ctx.actor.ctx.user.id,
      message: ask.message,
      preview,
      expiresAt,
    });
    await record(ctx, step, iteration, "waiting", { expires_at: state.expires_at, approval: state.id }, null);
  }
  // Nobody answered in time: closed now (unless the answer came in at the last moment).
  if (state.status === "pending" && Date.parse(state.expires_at) <= Date.now()) {
    if (await expireApproval(state.id, ctx.run.company_id, ctx.workflowId, ctx.run.id, step.id)) state = { ...state, status: "expired" };
    else state = (await approvalFor(ctx.run.id, step.id, iteration)) ?? state;
  }
  switch (state.status) {
    case "approved": {
      const output = { decision: "approved", decided_at: state.decided_at };
      await record(ctx, step, iteration, "succeeded", output, null);
      ctx.scope.steps[step.id] = output;
      return { handles: ["out"] };
    }
    case "pending":
      return { kind: "paused", resumeAt: state.expires_at, waits: [{ nodeId: step.id, type: step.type, iteration, approvalId: state.id }] };
    case "refused":
    case "expired":
      await record(ctx, step, iteration, "failed", { decision: state.status, decided_at: state.decided_at }, null, `approval_${state.status}`);
      throw new NodeFailure(`approval_${state.status}`, ask.failOn);
    default:
      throw new NodeFailure("cancelled", ask.failOn);
  }
}

function handlesFrom(node: WfNode, output: unknown): NodeResult {
  const o = (output ?? {}) as Record<string, unknown>;
  if (node.type === "logic.condition") return { handles: [o.result ? "true" : "false"] };
  if (node.type === "ai.decide") return { handles: [o.answer ? "true" : "false"] };
  if (node.type === "logic.filter") return { handles: o.passed ? ["out"] : [] };
  if (node.type === "logic.loop") return { handles: [], items: Array.isArray(o.items) ? o.items : [] };
  if (node.type === "logic.parallel") return { handles: [] };
  return { handles: ["out"] };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new StepError("timeout")), ms))]);
}

/** What a step receives of the run: never the database client. */
function stepContext(ctx: Ctx, iteration: number): StepContext {
  return { run: ctx.run, actor: ctx.actor, workflowId: ctx.workflowId, iteration, budget: ctx.budget, blockedProviders: ctx.blockedProviders, follow: ctx.follow, readsPrivate: ctx.readsPrivate };
}

// ─── Automatic triggers (the clock calls this every few minutes) ─────────────

/** Runs handled per call of the clock, how many at once, and how long a call may work (the route allows 300 s). */
const TICK = { batch: 50, concurrency: 5, budgetMs: 250_000, startBeforeEndMs: 30_000 } as const;

export type TickResult = {
  scheduled: number;
  emails: number;
  executed: number;
  /** Due runs found but left for the next call (no time left to start them well). */
  deferred: number;
  /** Due items found by this call (workflows and runs). */
  due: number;
  /** How late the latest and the average due item was when this call found it, in milliseconds. */
  lag_ms: number;
  lag_avg_ms: number;
};

/** `size` workers take the items in order; one item's failure never stops the others. */
async function pool<T>(items: T[], size: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++];
        await work(item).catch(() => logEvent("error", "workflow.tick_item_failed"));
      }
    }),
  );
}

/**
 * Schedules that are due, new e-mails for e-mail triggers, runs that waited long enough (a delay ended,
 * an approval expired), and runs left in the queue by an interrupted executor. Bounded per call (50 of
 * each), five at a time, within the call's own deadline; how late each was is recorded for our console.
 */
export async function tick(): Promise<TickResult> {
  const admin = createAdminClient();
  const startedAt = Date.now();
  const deadline = startedAt + TICK.budgetMs;
  const now = new Date();
  const lags: number[] = [];
  const late = (iso: string | null | undefined) => {
    if (iso) lags.push(Math.max(0, now.getTime() - Date.parse(iso)));
  };
  let scheduled = 0;
  let emails = 0;
  const { data: due } = await admin
    .from("workflows")
    .select("id, company_id, owner_id, next_run_at, active_version_id, trigger_state")
    .eq("status", "active")
    .not("active_version_id", "is", null)
    .lte("next_run_at", now.toISOString())
    .order("next_run_at")
    .limit(TICK.batch);
  await pool(due ?? [], TICK.concurrency, async (wf) => {
    late(wf.next_run_at);
    const { data: version } = await admin.from("workflow_versions").select("graph").eq("id", wf.active_version_id!).eq("workflow_id", wf.id).maybeSingle();
    const graph = graphSchema.safeParse(version?.graph).data;
    const trigger = graph?.nodes.find((n) => nodeDef(n.type)?.category === "trigger");
    if (!graph || !trigger) return;
    if (trigger.type === "trigger.schedule") {
      await enqueueRun({ workflowId: wf.id, companyId: wf.company_id, mode: "live", trigger: "schedule", triggeredBy: null, input: { scheduled_at: wf.next_run_at }, idempotencyKey: `schedule:${wf.next_run_at}`, versionId: wf.active_version_id });
      await admin.from("workflows").update({ next_run_at: nextRun(trigger.config, now).toISOString() }).eq("id", wf.id);
      scheduled++;
    } else if (trigger.type === "trigger.email") {
      emails += await pollEmail(admin, wf, trigger);
      await admin.from("workflows").update({ next_run_at: new Date(now.getTime() + 5 * 60_000).toISOString() }).eq("id", wf.id);
    }
  });

  const at = now.toISOString();
  const { data: pending } = await admin
    .from("workflow_runs")
    .select("id, status, created_at, resume_at, lease_until")
    .or(`and(status.eq.waiting,resume_at.lte.${at}),and(status.eq.queued),and(status.eq.running,lease_until.lt.${at})`)
    .order("created_at")
    .limit(TICK.batch);
  for (const r of pending ?? []) late(r.status === "waiting" ? r.resume_at : r.status === "running" ? r.lease_until : r.created_at);
  let executed = 0;
  let deferred = 0;
  await pool(pending ?? [], TICK.concurrency, async (r) => {
    if (Date.now() > deadline - TICK.startBeforeEndMs) {
      deferred++;
      return;
    }
    await executeRun(r.id, { deadline });
    executed++;
  });
  return {
    scheduled,
    emails,
    executed,
    deferred,
    due: (due?.length ?? 0) + (pending?.length ?? 0),
    lag_ms: lags.length ? Math.max(...lags) : 0,
    lag_avg_ms: lags.length ? Math.round(lags.reduce((a, b) => a + b, 0) / lags.length) : 0,
  };
}

/**
 * "Une réunion est terminée" (Cendr Meeting, Mission 25): a meeting's first report is ready. Its creator's
 * active workflows with that trigger are queued, once per meeting (idempotency key), with the report as
 * their input — workflows run with their author's rights, and only the meeting's creator's workflows start,
 * so nobody's automation reads a meeting they did not make. A trigger may keep to one kind of meeting.
 * Runs start at once within `deadline` (what is left goes back to the queue for the clock).
 */
export async function startWorkflowsForMeeting(p: {
  companyId: string;
  userId: string;
  meetingId: string;
  meetingType: string | null;
  input: Record<string, unknown>;
  deadline?: number;
}): Promise<number> {
  const admin = createAdminClient();
  const { data: flows } = await admin
    .from("workflows")
    .select("id, active_version_id")
    .eq("company_id", p.companyId)
    .eq("owner_id", p.userId)
    .eq("status", "active")
    .not("active_version_id", "is", null)
    .limit(50);
  const runs: string[] = [];
  for (const wf of flows ?? []) {
    const { data: version } = await admin.from("workflow_versions").select("graph").eq("id", wf.active_version_id!).eq("workflow_id", wf.id).maybeSingle();
    const graph = graphSchema.safeParse(version?.graph).data;
    const trigger = graph?.nodes.find((n) => nodeDef(n.type)?.category === "trigger");
    if (trigger?.type !== "trigger.meeting") continue;
    const only = String(trigger.config.meeting_type ?? "meeting_any").replace(/^meeting_/, "");
    if (only !== "any" && only !== (p.meetingType ?? "general")) continue;
    const queued = await enqueueRun({ workflowId: wf.id, companyId: p.companyId, mode: "live", trigger: "meeting", triggeredBy: null, input: p.input, idempotencyKey: `meeting:${p.meetingId}`, versionId: wf.active_version_id });
    if (!queued.duplicate) runs.push(queued.id);
  }
  for (const id of runs) {
    if (p.deadline && Date.now() > p.deadline - TICK.startBeforeEndMs) break;
    await executeRun(id, p.deadline ? { deadline: p.deadline } : {}).catch(() => logEvent("error", "workflow.meeting_run_failed"));
  }
  return runs.length;
}

async function pollEmail(admin: Admin, wf: { id: string; company_id: string; owner_id: string; active_version_id: string | null; trigger_state: unknown }, trigger: WfNode): Promise<number> {
  const state = (wf.trigger_state ?? {}) as { seen?: string[]; initialized?: boolean };
  let actor: Actor;
  try {
    actor = await actorFor(wf.company_id, wf.owner_id);
  } catch {
    await admin.from("workflows").update({ status: "paused", next_run_at: null }).eq("id", wf.id);
    return 0;
  }
  const def = nodeDef(trigger.type)!;
  const found = await usableConnection(actor.ctx, String(trigger.config.connection ?? ""));
  if (!found) return 0;
  const app = Object.keys(def.capabilities ?? {}).find((a) => found.row.apps.includes(a));
  if (!app) return 0;
  const result = await runCapability(actor.ctx, found.row.id, def.capabilities![app], { query: String(trigger.config.query ?? ""), limit: 10 });
  if (!result.ok) return 0;
  const messages = result.data as { id: string; subject?: string | null; from?: string | null; date?: string | null; snippet?: string }[];
  const seen = new Set(state.seen ?? []);
  let started = 0;
  if (state.initialized) {
    for (const m of messages.filter((x) => !seen.has(x.id)).reverse()) {
      const queued = await enqueueRun({ workflowId: wf.id, companyId: wf.company_id, mode: "live", trigger: "email", triggeredBy: null, input: { id: m.id, subject: m.subject ?? "", from: m.from ?? "", date: m.date ?? "", snippet: m.snippet ?? "" }, idempotencyKey: `email:${m.id}`, versionId: wf.active_version_id });
      if (!queued.duplicate) started++;
    }
  }
  const next = [...messages.map((m) => m.id), ...(state.seen ?? [])].slice(0, 200);
  await admin.from("workflows").update({ trigger_state: { seen: next, initialized: true } }).eq("id", wf.id);
  return started;
}

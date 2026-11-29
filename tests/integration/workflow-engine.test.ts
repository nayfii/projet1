import { beforeAll, describe, expect, it, vi } from "vitest";
import { addMember, createClientRecord, createCompany, createUser, sql, type TestUser } from "../helpers/supabase";

/**
 * Mission 21 — the workflow execution engine (docs/WORKFLOWS.md "Engine"): approvals (a person in the
 * loop), parallel branches, error policies, budgets and steps per run, chains that cannot loop, and the
 * clock's concurrent batches. Real database and RLS, the simulated AI provider; "[[wait:<ms>]]" in an AI
 * step's text makes the provider take that long, and every call in flight is counted.
 *
 * Company "Lumen": Owner, Alice (author), Bob (member). Client Atlas (open). Another company: Eve.
 */

vi.stubEnv("AI_FAKE_PROVIDER", "true");
const state = vi.hoisted(() => ({ member: null as null | Record<string, unknown>, client: null as unknown, inFlight: 0, maxInFlight: 0, calls: 0 }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));
vi.mock("next-intl/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next-intl/server")>()), getLocale: async () => "fr" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member }));
vi.mock("@/modules/providers/server/registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/providers/server/registry")>();
  return {
    ...real,
    getProvider: (id: Parameters<typeof real.getProvider>[0]) => {
      const provider = real.getProvider(id);
      return {
        ...provider,
        async *stream(request: Parameters<typeof provider.stream>[0], signal: AbortSignal) {
          const text = request.messages.flatMap((m) => m.content).map((p) => (p.type === "text" ? p.text : "")).join("\n");
          const wait = Number(/\[\[wait:(\d+)\]\]/.exec(text)?.[1] ?? 0);
          state.calls++;
          state.inFlight++;
          state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
          try {
            if (wait) await new Promise((r) => setTimeout(r, wait));
            yield* provider.stream(request, signal);
          } finally {
            state.inFlight--;
          }
        },
      };
    },
  };
});

const actions = await import("@/modules/workflows/server/actions");
const { executeRun, enqueueRun, tick } = await import("@/modules/workflows/server/engine");
const { pendingApprovals } = await import("@/modules/workflows/server/queries");
const { GET: cron } = await import("@/app/api/cron/workflows/route");

let owner: TestUser, alice: TestUser, bob: TestUser, eve: TestUser;
let company: string, atlasSpace: string;

type Node = [string, string, Record<string, unknown>?];
type Graph = { nodes: { id: string; type: string; position: { x: number; y: number }; config: Record<string, unknown> }[]; edges: { id: string; source: string; target: string; handle: string }[]; settings?: Record<string, unknown> };
/** Nodes, then links "a>b" or "a>b:handle". */
function graph(nodes: Node[], links: string[], settings?: Record<string, unknown>): Graph {
  return {
    nodes: nodes.map(([id, type, config], i) => ({ id, type, position: { x: 0, y: i * 140 }, config: config ?? {} })),
    edges: links.map((l, i) => {
      const [path, handle] = l.split(":");
      const [source, target] = path.split(">");
      return { id: `e${i}`, source, target, handle: handle ?? "out" };
    }),
    ...(settings ? { settings } : {}),
  };
}

function as(user: TestUser, role: "owner" | "member" = "member", companyId = company) {
  state.member = { user: { id: user.id, email: user.email }, active: { companyId, role, adminScopes: [] }, profile: { fullName: null } };
  state.client = user.client;
}

/** A workflow of Alice's with this graph; on (Play, confirmed) unless `play` is false. */
async function workflow(name: string, g: Graph, play = true): Promise<string> {
  as(alice);
  const created = await actions.createWorkflowAction({ name });
  if (!created.ok) throw new Error(created.error);
  const id = created.data!.id;
  const [{ draft_revision }] = await sql<{ draft_revision: number }>("select draft_revision from public.workflows where id = $1", [id]);
  const saved = await actions.saveDraftAction({ id, graph: g, revision: draft_revision });
  if (!saved.ok) throw new Error(`save: ${saved.error}`);
  if (play) {
    const played = await actions.playWorkflowAction({ id, confirmed: true });
    if (!played.ok || played.data?.status !== "active") throw new Error(`play: ${JSON.stringify(played)}`);
  }
  return id;
}

async function start(id: string, mode: "live" | "test", data = "x"): Promise<string> {
  as(alice);
  const r = await actions.runWorkflowAction({ id, mode, data });
  if (!r.ok) throw new Error(r.error);
  return r.data!.runId;
}

async function runState(runId: string) {
  const [run] = await sql<{ status: string; error_code: string | null; error_node: string | null; credits_used: string; resume_at: string | null; chain: string[]; parent_run_id: string | null }>(
    "select status, error_code, error_node, credits_used, resume_at, chain, parent_run_id from public.workflow_runs where id = $1",
    [runId],
  );
  const steps = await sql<{ node_id: string; node_type: string; status: string; output: Record<string, unknown> | null; error_code: string | null; started_at: string; finished_at: string | null }>(
    "select node_id, node_type, status, output, error_code, started_at, finished_at from public.workflow_run_steps where run_id = $1 order by started_at",
    [runId],
  );
  return { run, steps, step: (id: string) => steps.find((s) => s.node_id === id) };
}

async function runToEnd(runId: string) {
  await executeRun(runId);
  return runState(runId);
}

const entries = async (title: string) => (await sql<{ n: number }>("select count(*)::int as n from public.memory_entries where space_id = $1 and title = $2", [atlasSpace, title]))[0].n;

beforeAll(async () => {
  [owner, alice, bob, eve] = await Promise.all([createUser("wfe-owner", "Owner"), createUser("wfe-alice", "Alice"), createUser("wfe-bob", "Bob"), createUser("wfe-eve", "Eve")]);
  company = await createCompany(owner, "Lumen");
  await createCompany(eve, "Ailleurs");
  for (const u of [alice, bob]) await addMember(owner, company, u);
  const atlas = await createClientRecord(owner, company, "Atlas", "open");
  [{ id: atlasSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [atlas]);
});

describe("approvals (a person in the loop)", () => {
  let wf: string;
  beforeAll(async () => {
    wf = await workflow(
      "Avec validation",
      graph(
        [
          ["t", "trigger.manual"],
          ["ok", "logic.approval", { message: "Vérifiez la note {{trigger.text}}", expires: 2 }],
          ["w", "action.memory_entry", { space: atlasSpace, title: "Note {{trigger.text}}", content: "Virement sur FR76 3000 6000 0112 3456 7890 189 pour Atlas." }],
        ],
        ["t>ok", "ok>w"],
      ),
    );
  });

  it("waits for its author's yes, showing what the next action will receive (Hide marks what is sensitive), then goes on", async () => {
    const runId = await start(wf, "live", "approuvée");
    const waiting = await runToEnd(runId);
    expect(waiting.run.status).toBe("waiting");
    expect(waiting.step("ok")).toMatchObject({ status: "waiting" });
    expect(waiting.step("w")).toBeUndefined();
    expect(await entries("Note approuvée")).toBe(0);
    // The run goes on by itself at the latest when the request expires (the clock).
    expect(Date.parse(waiting.run.resume_at!)).toBeGreaterThan(Date.now() + 3_500_000);

    as(alice);
    const [asked] = await pendingApprovals(state.member as never);
    expect(asked).toMatchObject({ runId, workflowName: "Avec validation", nodeId: "ok", message: "Vérifiez la note approuvée" });
    expect(asked.preview).toHaveLength(1);
    expect(asked.preview[0]).toMatchObject({ node: "w", type: "action.memory_entry" });
    const content = asked.preview[0].fields.find((f) => f.key === "content")!;
    expect(content.value).toContain("FR76 3000");
    const marked = content.spans!.map((s) => [s.category, content.value.slice(s.start, s.end)]);
    expect(marked).toContainEqual(["iban", "FR76 3000 6000 0112 3456 7890 189"]);
    expect(marked.some(([, v]) => v === "Atlas")).toBe(true);
    // The editor's view of the run shows the request to the person asked only.
    const view = await actions.getRunAction({ runId });
    expect(view).toMatchObject({ ok: true, data: { status: "waiting", approval: { id: asked.id, nodeId: "ok" } } });

    // Nobody else sees or answers it: a colleague, the Owner, another company.
    for (const user of [bob, owner, eve]) expect((await user.client.from("workflow_approvals").select("id").eq("id", asked.id)).data).toEqual([]);
    as(bob);
    expect(await actions.decideApprovalAction({ approvalId: asked.id, decision: "approve" })).toEqual({ ok: false, error: "not_found" });
    as(owner, "owner");
    expect(await pendingApprovals(state.member as never)).toEqual([]);

    as(alice);
    expect(await actions.decideApprovalAction({ approvalId: asked.id, decision: "approve" })).toEqual({ ok: true, data: { status: "approved", changed: true } });
    expect((await runState(runId)).run.status).toBe("queued");
    const done = await runToEnd(runId);
    expect(done.run.status).toBe("succeeded");
    expect(done.step("ok")).toMatchObject({ status: "succeeded", output: { decision: "approved" } });
    expect(await entries("Note approuvée")).toBe(1);
    // Answering again changes nothing.
    expect(await actions.decideApprovalAction({ approvalId: asked.id, decision: "refuse" })).toEqual({ ok: true, data: { status: "approved", changed: false } });

    // The activity log says who answered, never what was shown.
    const logged = await sql<{ action: string; actor_id: string | null; metadata: Record<string, unknown> }>("select action, actor_id, metadata from public.audit_log where company_id = $1 and action like 'workflow.approval_%' and metadata->>'run' = $2 order by id", [company, runId]);
    expect(logged.map((l) => [l.action, l.actor_id])).toEqual([
      ["workflow.approval_requested", null],
      ["workflow.approval_approved", alice.id],
    ]);
    expect(JSON.stringify(logged)).not.toMatch(/FR76|Vérifiez|approuvée/);
  });

  it("refused: the run stops there and nothing is written", async () => {
    const runId = await start(wf, "live", "refusée");
    await runToEnd(runId);
    as(alice);
    const asked = (await pendingApprovals(state.member as never)).find((a) => a.runId === runId)!;
    expect(await actions.decideApprovalAction({ approvalId: asked.id, decision: "refuse" })).toEqual({ ok: true, data: { status: "refused", changed: true } });
    const { run, step } = await runToEnd(runId);
    expect(run).toMatchObject({ status: "cancelled", error_code: "approval_refused", error_node: "ok" });
    expect(step("ok")).toMatchObject({ status: "failed", error_code: "approval_refused" });
    expect(step("w")).toBeUndefined();
    expect(await entries("Note refusée")).toBe(0);
  });

  it("nobody answers in time: the clock stops the run; a late answer changes nothing", async () => {
    const runId = await start(wf, "live", "expirée");
    await runToEnd(runId);
    await sql("update public.workflow_approvals set expires_at = now() - interval '1 second' where run_id = $1", [runId]);
    await sql("update public.workflow_runs set resume_at = now() - interval '1 second' where id = $1", [runId]);
    await tick();
    const { run } = await runState(runId);
    expect(run).toMatchObject({ status: "cancelled", error_code: "approval_expired" });
    const [approval] = await sql<{ id: string; status: string }>("select id, status from public.workflow_approvals where run_id = $1", [runId]);
    expect(approval.status).toBe("expired");
    as(alice);
    expect(await actions.decideApprovalAction({ approvalId: approval.id, decision: "approve" })).toEqual({ ok: true, data: { status: "expired", changed: false } });
    expect(await entries("Note expirée")).toBe(0);
    expect((await sql("select 1 from public.audit_log where action = 'workflow.approval_expired' and metadata->>'run' = $1", [runId])).length).toBe(1);
  });

  it("Pause withdraws what a waiting run asked", async () => {
    const runId = await start(wf, "live", "en pause");
    await runToEnd(runId);
    as(alice);
    expect(await actions.pauseWorkflowAction({ id: wf })).toMatchObject({ ok: true, data: { cancelled: 1 } });
    expect((await runState(runId)).run.status).toBe("cancelled");
    expect((await sql<{ status: string }>("select status from public.workflow_approvals where run_id = $1", [runId]))[0].status).toBe("cancelled");
    expect((await pendingApprovals(state.member as never)).some((a) => a.runId === runId)).toBe(false);
    await actions.playWorkflowAction({ id: wf, confirmed: true });
  });

  it("a test asks nobody: it shows what would be asked and goes on", async () => {
    const runId = await start(wf, "test", "testée");
    const { run, step } = await runToEnd(runId);
    expect(run.status).toBe("succeeded");
    expect(step("ok")).toMatchObject({ status: "simulated", output: { would_ask: true, message: "Vérifiez la note testée" } });
    expect(step("w")).toMatchObject({ status: "simulated" });
    expect(await sql("select 1 from public.workflow_approvals where run_id = $1", [runId])).toEqual([]);
  });

  it("“approve each sensitive action”: the action waits for its author, shown what it will write", async () => {
    const id = await workflow(
      "Chaque action validée",
      graph(
        [
          ["t", "trigger.manual"],
          ["s", "logic.set", { name: "who", value: "{{trigger.text}}" }],
          ["w", "action.memory_entry", { space: atlasSpace, title: "Auto {{vars.who}}", content: "Contenu pour {{vars.who}}" }],
        ],
        ["t>s", "s>w"],
        { approveSensitive: true },
      ),
    );
    const runId = await start(id, "live", "Claire");
    const waiting = await runToEnd(runId);
    expect(waiting.run.status).toBe("waiting");
    expect(waiting.step("w~ok")).toMatchObject({ status: "waiting", node_type: "logic.approval" });
    expect(waiting.step("w")).toBeUndefined();
    as(alice);
    const asked = (await pendingApprovals(state.member as never)).find((a) => a.runId === runId)!;
    expect(asked.nodeId).toBe("w~ok");
    expect(asked.preview[0].fields.map((f) => [f.key, f.value])).toEqual([
      ["title", "Auto Claire"],
      ["content", "Contenu pour Claire"],
    ]);
    await actions.decideApprovalAction({ approvalId: asked.id, decision: "approve" });
    const done = await runToEnd(runId);
    expect(done.run.status).toBe("succeeded");
    expect(done.step("w")).toMatchObject({ status: "succeeded" });
    expect(await entries("Auto Claire")).toBe(1);
  });
});

describe("parallel branches", () => {
  it("run at the same time (three steps at once at most), and “Rejoindre” waits for every branch", async () => {
    const id = await workflow(
      "Trois sources",
      graph(
        [
          ["t", "trigger.manual"],
          ["p", "logic.parallel"],
          ["a", "ai.generate", { prompt: "[[wait:1200]] Idée A" }],
          ["b", "ai.generate", { prompt: "[[wait:1200]] Idée B" }],
          ["c", "ai.generate", { prompt: "[[wait:1200]] Idée C" }],
          ["j", "logic.join", { mode: "all" }],
          ["out", "logic.transform", { template: "{{steps.a.text}} | {{steps.b.text}} | {{steps.c.text}}" }],
        ],
        ["t>p", "p>a:b1", "p>b:b2", "p>c:b3", "a>j", "b>j", "c>j", "j>out"],
      ),
      false,
    );
    state.maxInFlight = 0;
    const t0 = Date.now();
    const { run, step, steps } = await runToEnd(await start(id, "test"));
    const elapsed = Date.now() - t0;
    expect(run.status).toBe("succeeded");
    expect(state.maxInFlight).toBe(3);
    // One after another would take 3.6 s at least.
    expect(elapsed).toBeLessThan(3400);
    expect(steps.filter((s) => ["a", "b", "c"].includes(s.node_id)).every((s) => s.status === "succeeded")).toBe(true);
    expect((step("j")!.output!.arrived as string[]).sort()).toEqual(["b1", "b2", "b3"]);
    expect(String(step("out")!.output!.text)).toMatch(/Idée A.*\|.*Idée B.*\|.*Idée C/);
    expect(steps.filter((s) => s.node_id === "j")).toHaveLength(1);
  });

  it("“la première arrivée”: the first branch wins and the others stop before their next step", async () => {
    const id = await workflow(
      "Course",
      graph(
        [
          ["t", "trigger.manual"],
          ["p", "logic.parallel"],
          ["fast", "logic.set", { name: "who", value: "rapide" }],
          ["slow", "ai.generate", { prompt: "[[wait:1500]] lent" }],
          ["late", "logic.set", { name: "late", value: "trop tard" }],
          ["j", "logic.join", { mode: "any" }],
          ["after", "logic.transform", { template: "Gagnant : {{vars.who}}" }],
        ],
        ["t>p", "p>fast:b1", "p>slow:b2", "slow>late", "fast>j", "late>j", "j>after"],
      ),
      false,
    );
    const { run, step } = await runToEnd(await start(id, "test"));
    expect(run.status).toBe("succeeded");
    expect(step("j")!.output).toMatchObject({ mode: "any", first: "b1" });
    expect(step("after")!.output).toMatchObject({ text: "Gagnant : rapide" });
    // The step under way finished; the next one never started.
    expect(step("slow")).toMatchObject({ status: "succeeded" });
    expect(step("late")).toBeUndefined();
  });

  it("a step that fails with “Arrêter” stops the other branches and the run", async () => {
    const id = await workflow(
      "Branche en échec",
      graph(
        [
          ["t", "trigger.manual"],
          ["p", "logic.parallel"],
          ["bad", "app.search_email", { connection: "00000000-0000-4000-8000-000000000000", query: "x" }],
          ["slow", "ai.generate", { prompt: "[[wait:800]] lent" }],
          ["after", "logic.set", { name: "after", value: "jamais" }],
        ],
        ["t>p", "p>bad:b1", "p>slow:b2", "slow>after"],
      ),
      false,
    );
    const { run, step } = await runToEnd(await start(id, "test"));
    expect(run).toMatchObject({ status: "failed", error_code: "connection_unavailable", error_node: "bad" });
    expect(step("after")).toBeUndefined();
  });

  it("a branch that waits resumes later; the join still waits for it", async () => {
    const id = await workflow(
      "Attente dans une branche",
      graph(
        [
          ["t", "trigger.manual"],
          ["p", "logic.parallel"],
          ["d", "logic.delay", { amount: 1, unit: "minutes" }],
          ["now", "logic.set", { name: "now", value: "tout de suite" }],
          ["j", "logic.join", { mode: "all" }],
          ["end", "logic.set", { name: "end", value: "fini" }],
        ],
        ["t>p", "p>d:b1", "p>now:b2", "d>j", "now>j", "j>end"],
      ),
    );
    const runId = await start(id, "live");
    const first = await runToEnd(runId);
    expect(first.run.status).toBe("waiting");
    expect(first.step("now")).toMatchObject({ status: "succeeded" });
    expect(first.step("d")).toMatchObject({ status: "waiting" });
    expect(first.step("j")).toBeUndefined();
    const doneAt = first.step("now")!.finished_at;
    await sql("update public.workflow_run_steps set output = jsonb_build_object('until', now() - interval '1 second') where run_id = $1 and node_id = 'd'", [runId]);
    await sql("update public.workflow_runs set resume_at = now() - interval '1 second' where id = $1", [runId]);
    const done = await runToEnd(runId);
    expect(done.run.status).toBe("succeeded");
    expect(done.step("end")!.output).toMatchObject({ value: "fini" });
    // The step done before the wait was not done again.
    expect(done.step("now")!.finished_at).toEqual(doneAt);
  });

  it("the editor's checks: a split needs two branches, a join two inputs", async () => {
    const { validateGraph } = await import("@/modules/workflows/graph");
    const issues = validateGraph(graph([["t", "trigger.manual"], ["p", "logic.parallel"], ["a", "logic.set", { name: "a" }], ["j", "logic.join"]], ["t>p", "p>a:b1", "a>j"]) as never);
    expect(issues.map((i) => [i.node, i.code])).toEqual(expect.arrayContaining([["p", "few_branches"], ["j", "few_inputs"]]));
  });
});

describe("error policies", () => {
  it("“Erreur” follows the step's error exit; “Continuer” goes on; the reason is a variable", async () => {
    const id = await workflow(
      "Erreurs",
      graph(
        [
          ["t", "trigger.manual"],
          ["mail", "app.search_email", { connection: "00000000-0000-4000-8000-000000000000", on_error: "branch" }],
          ["ok", "logic.set", { name: "ok", value: "lu" }],
          ["fallback", "logic.set", { name: "why", value: "{{steps.mail.error}}" }],
          ["files", "app.search_files", { connection: "00000000-0000-4000-8000-000000000000", on_error: "continue" }],
          ["next", "logic.set", { name: "next", value: "suite" }],
        ],
        ["t>mail", "mail>ok", "mail>fallback:error", "fallback>files", "files>next"],
      ),
      false,
    );
    const { run, step } = await runToEnd(await start(id, "test"));
    expect(run.status).toBe("succeeded");
    expect(step("mail")).toMatchObject({ status: "failed", error_code: "connection_unavailable" });
    expect(step("ok")).toBeUndefined();
    expect(step("fallback")!.output).toMatchObject({ value: "connection_unavailable" });
    expect(step("files")).toMatchObject({ status: "failed" });
    expect(step("next")!.output).toMatchObject({ value: "suite" });
  });
});

describe("budgets and limits", () => {
  it("an AI call that cannot fit in the run's budget is refused before anything is sent", async () => {
    const id = await workflow("Budget minuscule", graph([["t", "trigger.manual"], ["a", "ai.generate", { prompt: "Un texte" }], ["c", "logic.set", { name: "c", value: "jamais" }]], ["t>a", "a>c"], { budget: 0.001 }), false);
    const calls = state.calls;
    const { run, step } = await runToEnd(await start(id, "test"));
    expect(run).toMatchObject({ status: "failed", error_code: "budget_exceeded", error_node: "a" });
    expect(state.calls).toBe(calls);
    expect(Number(run.credits_used)).toBe(0);
    expect(step("c")).toBeUndefined();
  });

  it("a run goes on counting when it resumes, and stops before the next AI step once spent, whatever the step's error policy", async () => {
    const id = await workflow(
      "Budget",
      graph(
        [
          ["t", "trigger.manual"],
          ["a", "ai.generate", { prompt: "Un premier texte." }],
          ["d", "logic.delay", { amount: 1, unit: "minutes" }],
          ["b", "ai.generate", { prompt: "Un second texte", on_error: "continue" }],
          ["c", "logic.set", { name: "c", value: "jamais" }],
        ],
        ["t>a", "a>d", "d>b", "b>c"],
        { budget: 1 },
      ),
    );
    const runId = await start(id, "live");
    const first = await runToEnd(runId);
    expect(first.run.status).toBe("waiting");
    expect(Number(first.run.credits_used)).toBeGreaterThan(0);
    // The rest of the budget was spent meanwhile (as if by a longer first step).
    await sql("update public.workflow_runs set credits_used = 1, resume_at = now() - interval '1 second' where id = $1", [runId]);
    await sql("update public.workflow_run_steps set output = jsonb_build_object('until', now() - interval '1 second') where run_id = $1 and node_id = 'd'", [runId]);
    const calls = state.calls;
    const { run, step } = await runToEnd(runId);
    expect(run).toMatchObject({ status: "failed", error_code: "budget_exceeded", error_node: "b" });
    expect(state.calls).toBe(calls);
    expect(step("c")).toBeUndefined();
  });

  it("a run takes no more steps than the workflow allows", async () => {
    const id = await workflow(
      "Trois étapes au plus",
      graph([["t", "trigger.manual"], ["a", "logic.set", { name: "a", value: "1" }], ["b", "logic.set", { name: "b", value: "2" }], ["c", "logic.set", { name: "c", value: "3" }]], ["t>a", "a>b", "b>c"], { maxSteps: 2 }),
      false,
    );
    const { run, step } = await runToEnd(await start(id, "test"));
    expect(run).toMatchObject({ status: "failed", error_code: "max_steps" });
    expect(step("b")).toMatchObject({ status: "succeeded" });
    expect(step("c")).toBeUndefined();
  });

  it("settings out of range are dropped, never a reason to refuse the workflow", async () => {
    const { graphSchema } = await import("@/modules/workflows/graph");
    const parsed = graphSchema.safeParse(graph([["t", "trigger.manual"]], [], { budget: -5, maxSteps: 9000 }));
    expect(parsed.success).toBe(true);
    expect(parsed.data!.settings).toBeUndefined();
  });
});

describe("chains of workflows", () => {
  it("A → B → A is stopped with a clear reason, and each run knows where it comes from", async () => {
    const a = await workflow("Chaîne A", graph([["t", "trigger.manual"]], []));
    const b = await workflow("Chaîne B", graph([["t", "trigger.manual"], ["r", "action.run_workflow", { workflow: a, input: "{{trigger.text}}" }]], ["t>r"]));
    as(alice);
    const [{ draft_revision }] = await sql<{ draft_revision: number }>("select draft_revision from public.workflows where id = $1", [a]);
    await actions.saveDraftAction({ id: a, revision: draft_revision, graph: graph([["t", "trigger.manual"], ["r", "action.run_workflow", { workflow: b, input: "relais" }]], ["t>r"]) });
    expect(await actions.playWorkflowAction({ id: a, confirmed: true })).toMatchObject({ ok: true, data: { status: "active" } });

    const runA = await start(a, "live", "départ");
    // A starts B (run right after it); B would start A again: refused.
    const ranA = await runToEnd(runA);
    expect(ranA.run.status).toBe("succeeded");
    const runB = String(ranA.step("r")!.output!.run);
    const ranB = await runState(runB);
    expect(ranB.run).toMatchObject({ status: "failed", error_code: "workflow_loop", error_node: "r", chain: [a], parent_run_id: runA });
    expect(await sql("select 1 from public.workflow_runs where workflow_id = $1 and parent_run_id = $2", [a, runB])).toEqual([]);
  });

  it("the depth comes from our server, never from a run's input (a webhook caller writes that)", async () => {
    const c = await workflow("Chaîne C", graph([["t", "trigger.manual"]], []));
    const d = await workflow("Chaîne D", graph([["t", "trigger.manual"], ["r", "action.run_workflow", { workflow: c }]], ["t>r"]));
    const [{ active_version_id }] = await sql<{ active_version_id: string }>("select active_version_id from public.workflows where id = $1", [d]);
    const deep = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
    const queued = await enqueueRun({ workflowId: d, companyId: company, mode: "live", trigger: "workflow", triggeredBy: alice.id, input: { __depth: -100 }, versionId: active_version_id, chain: deep });
    const { run } = await runToEnd(queued.id);
    expect(run).toMatchObject({ status: "failed", error_code: "chain_depth" });
  });

  it("a loop that starts a workflow starts it once per item", async () => {
    const target = await workflow("Par élément", graph([["t", "trigger.manual"]], []));
    const loop = await workflow(
      "Boucle",
      graph(
        [
          ["t", "trigger.manual"],
          ["l", "logic.loop", { items: "a, b, c" }],
          ["r", "action.run_workflow", { workflow: target, input: "{{loop.item}}" }],
        ],
        ["t>l", "l>r:each"],
      ),
    );
    const { run } = await runToEnd(await start(loop, "live"));
    expect(run.status).toBe("succeeded");
    const started = await sql<{ input: { data: string } }>("select input from public.workflow_runs where workflow_id = $1 order by created_at", [target]);
    expect(started.map((r) => r.input.data)).toEqual(["a", "b", "c"]);
  });
});

describe("the clock", () => {
  it("runs due runs in concurrent batches and records how late they were in its heartbeat", async () => {
    const id = await workflow("Lot", graph([["t", "trigger.manual"], ["a", "ai.generate", { prompt: "[[wait:1000]] lot" }]], ["t>a"]), false);
    const [{ draft }] = await sql<{ draft: unknown }>("select draft from public.workflows where id = $1", [id]);
    const queued = await Promise.all(Array.from({ length: 6 }, () => enqueueRun({ workflowId: id, companyId: company, mode: "test", trigger: "test", triggeredBy: alice.id, input: { text: "x" }, graph: draft as never })));
    await sql("update public.workflow_runs set created_at = now() - interval '2 minutes' where id = any($1::uuid[])", [queued.map((q) => q.id)]);
    vi.stubEnv("CRON_SECRET", "test-cron");
    const t0 = Date.now();
    const response = await cron(new Request("https://app.test/api/cron/workflows", { headers: { authorization: "Bearer test-cron" } }));
    const elapsed = Date.now() - t0;
    expect(response.status).toBe(200);
    const body = (await response.json()) as { executed: number; lag_ms: number; due: number };
    expect(body.executed).toBeGreaterThanOrEqual(6);
    // Six one-second runs, five at a time: about two seconds, not six.
    expect(elapsed).toBeLessThan(4500);
    expect(body.lag_ms).toBeGreaterThanOrEqual(110_000);
    for (const q of queued) expect((await runState(q.id)).run.status).toBe("succeeded");
    const [{ detail }] = await sql<{ detail: Record<string, number> }>("select detail from public.platform_heartbeats where name = 'workflows.tick'");
    expect(detail).toMatchObject({ executed: body.executed, lag_ms: body.lag_ms });
    expect(detail.lag_avg_ms).toBeGreaterThanOrEqual(0);
  });
});

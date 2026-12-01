import { beforeAll, describe, expect, it, vi } from "vitest";
import { addMember, createClientRecord, createCompany, createUser, sql, type TestUser } from "../helpers/supabase";

/**
 * Workflows from the chat (CHAT_PARITY 17.2 and 17.3) and Mission 22 against the real database and RLS, with the
 * simulated AI provider; every provider request is recorded (what it received).
 *
 * - "Planifier": a scheduled task is created with the person's own rights, posts into the conversation as the
 *   assistant (masked for later models), stops for a participant who left, never posts its author's own data
 *   where others read; a test posts too, marked as a test; the header lists it.
 * - "Créer un workflow à partir de cette conversation": the copilot receives only what the person sees, masked by
 *   Hide and delimited as data.
 * - The cost estimate is the catalogue's prices; guided mode never turns a workflow on before "Activer".
 *
 * Company "Lumen": Owner; Alice, Bob, Carol (members). Client Atlas (open).
 */

vi.stubEnv("AI_FAKE_PROVIDER", "true");
vi.stubEnv("HIDE_ENCRYPTION_KEY", "test-only-hide-key-0123456789abcdefghijklmnop");
const state = vi.hoisted(() => ({ member: null as null | Record<string, unknown>, client: null as unknown, calls: [] as string[] }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));
vi.mock("next-intl/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next-intl/server")>()),
  getLocale: async () => "fr",
  getTranslations: async () => (key: string, values?: Record<string, string>) => (key === "fromChat.name" ? `Depuis « ${values?.title} »` : key),
}));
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
        stream: (request: Parameters<typeof provider.stream>[0], signal: AbortSignal) => {
          state.calls.push(`${request.system}\n${request.messages.flatMap((m) => m.content).map((p) => (p.type === "text" ? p.text : "")).join("\n")}`);
          return provider.stream(request, signal);
        },
      };
    },
  };
});

const actions = await import("@/modules/workflows/server/actions");
const chat = await import("@/modules/workflows/server/chat-actions");
const { copilotAction } = await import("@/modules/workflows/server/copilot");
const { executeRun, enqueueRun } = await import("@/modules/workflows/server/engine");
const { scheduledTasksFor } = await import("@/modules/workflows/server/queries");
const { DATA_RULE } = await import("@/modules/providers/untrusted");
const { computeCharge } = await import("@/modules/usage/credits");
const { toCatalogModel } = await import("@/modules/providers/catalog");
const { COST_ASSUMPTIONS } = await import("@/modules/workflows/cost");
const { scheduledTaskGraph } = await import("@/modules/workflows/chat-task");
const { nextRun } = await import("@/modules/workflows/graph");

let owner: TestUser, alice: TestUser, bob: TestUser, carol: TestUser;
let company: string, atlasSpace: string;

const EMAIL = "lea.martin@client-atlas.fr";
const IBAN = "FR76 3000 6000 0112 3456 7890 189";
const WEEKLY = { frequency: "weekly" as const, time: "08:00", weekday: 1 };

function as(user: TestUser, role: "owner" | "member" = "member") {
  state.member = { user: { id: user.id, email: user.email }, active: { companyId: company, role, adminScopes: [] }, profile: { fullName: null } };
  state.client = user.client;
}

async function conversationOf(user: TestUser, messages: string[]): Promise<string> {
  const { data, error } = await user.client.from("conversations").insert({ company_id: company }).select("id").single();
  if (error || !data) throw error ?? new Error("conversation");
  for (const content of messages) await user.client.from("messages").insert({ conversation_id: data.id, content });
  return data.id;
}

/** Runs a run to its end; its steps (as our server recorded them) and the messages it posted. */
async function runToEnd(runId: string) {
  await executeRun(runId);
  const [run] = await sql<{ status: string; error_code: string | null; mode: string }>("select status, error_code, mode from public.workflow_runs where id = $1", [runId]);
  const steps = await sql<{ node_id: string; status: string; output: Record<string, unknown> | null; error_code: string | null }>("select node_id, status, output, error_code from public.workflow_run_steps where run_id = $1 order by started_at", [runId]);
  return { run, steps };
}

/** A real (scheduled) run of the workflow's active version, as the clock would start it. */
async function scheduledRun(workflowId: string) {
  const [wf] = await sql<{ active_version_id: string }>("select active_version_id from public.workflows where id = $1", [workflowId]);
  return runToEnd((await enqueueRun({ workflowId, companyId: company, mode: "live", trigger: "schedule", triggeredBy: null, input: { scheduled_at: new Date().toISOString() }, versionId: wf.active_version_id })).id);
}

const postsIn = (conversationId: string) =>
  sql<{ id: string; content: string; masked_content: string | null; author_type: string; author_id: string | null; model_id: string | null; model_label: string | null; context_meta: { workflow?: { id: string; test: boolean; run: string } } | null }>(
    "select id, content, masked_content, author_type, author_id, model_id, model_label, context_meta from public.messages where conversation_id = $1 and context_meta ? 'workflow' order by seq",
    [conversationId],
  );

beforeAll(async () => {
  [owner, alice, bob, carol] = await Promise.all([createUser("wfc-owner", "Owner Lumen"), createUser("wfc-alice", "Alice Martin"), createUser("wfc-bob", "Bob Durand"), createUser("wfc-carol", "Carol Petit")]);
  company = await createCompany(owner, "Lumen Chat");
  for (const u of [alice, bob, carol]) await addMember(owner, company, u);
  const atlas = await createClientRecord(owner, company, "Atlas", "open");
  [{ id: atlasSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [atlas]);
});

describe("Planifier (CHAT_PARITY 17.2)", () => {
  let conversation: string;
  let task: string;

  it("a scheduled task is created with the person's own rights: theirs, on, posting into this conversation", async () => {
    conversation = await conversationOf(alice, [`Chaque lundi à 8 h, écris à ${EMAIL} le point des ventes Atlas`]);
    as(alice);
    const input = { conversationId: conversation, schedule: WEEKLY, request: `Écris à ${EMAIL} le point des ventes Atlas`, model: null };
    const plan = await chat.prepareScheduleAction(input);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.data!.others).toBe(0);
    expect(plan.data!.estimate.credits).toBeGreaterThan(0);
    expect(Date.parse(plan.data!.nextRunAt)).toBe(nextRun({ frequency: "weekly", time: "08:00", weekday: "1" }, new Date(Date.parse(plan.data!.nextRunAt) - 60_000)).getTime());

    const created = await chat.scheduleFromChatAction(input);
    if (!created.ok) throw new Error(created.error);
    task = created.data!.workflowId;
    const [wf] = await sql<{ owner_id: string; scope: string; status: string; conversation_id: string; active_version_id: string | null; next_run_at: string; draft: { nodes: { type: string }[] } }>(
      "select owner_id, scope, status, conversation_id, active_version_id, next_run_at, draft from public.workflows where id = $1",
      [task],
    );
    expect(wf).toMatchObject({ owner_id: alice.id, scope: "personal", status: "active", conversation_id: conversation });
    expect(wf.active_version_id).not.toBeNull();
    expect(Date.parse(wf.next_run_at)).toBe(Date.parse(created.data!.nextRunAt!));
    expect(wf.draft.nodes.map((n) => n.type)).toEqual(["trigger.schedule", "ai.generate", "action.post_conversation"]);
    const [log] = await sql<{ actor_id: string }>("select actor_id from public.audit_log where target_id = $1 and action = 'workflow.activated'", [task]);
    expect(log.actor_id).toBe(alice.id);
    // Colleagues do not see it; the Owner sees that it exists (governance), not where it posts.
    expect((await bob.client.from("workflows").select("id").eq("id", task)).data).toEqual([]);
    as(alice);
    expect(await scheduledTasksFor(state.member as never, conversation)).toEqual([{ id: task, name: created.data!.name }]);
    as(owner, "owner");
    expect(await scheduledTasksFor(state.member as never, conversation)).toEqual([]);
  });

  it("nobody schedules into a conversation they do not take part in, or may only read", async () => {
    as(bob);
    expect(await chat.scheduleFromChatAction({ conversationId: conversation, schedule: WEEKLY, request: "Résume", model: null })).toEqual({ ok: false, error: "not_found" });
    expect(await chat.prepareScheduleAction({ conversationId: conversation, schedule: WEEKLY, request: "Résume", model: null })).toEqual({ ok: false, error: "not_found" });
    const shared = await conversationOf(alice, ["Bonjour"]);
    const { error } = await alice.client.rpc("add_conversation_participants", { p_conversation: shared, p_users: [carol.id], p_role: "reader" });
    expect(error).toBeNull();
    as(carol);
    expect(await chat.scheduleFromChatAction({ conversationId: shared, schedule: WEEKLY, request: "Résume", model: null })).toEqual({ ok: false, error: "not_found" });
  });

  it("each run posts into the conversation as the assistant, with the model's label; later models read placeholders", async () => {
    state.calls = [];
    const { run, steps } = await scheduledRun(task);
    expect(run).toMatchObject({ status: "succeeded", error_code: null });
    const post = steps.find((s) => s.node_id === "n3")!;
    expect(post.status).toBe("succeeded");
    const [message] = await postsIn(conversation);
    expect(post.output).toEqual({ message: message.id, conversation });
    expect(message).toMatchObject({ author_type: "assistant", author_id: null });
    expect(message.context_meta?.workflow).toMatchObject({ id: task, test: false });
    expect(message.model_id).toBe(steps.find((s) => s.node_id === "n2")!.output!.model);
    expect(message.model_label).toBeTruthy();
    // What the model received was masked (Hide in the AI step); the participants read the real values…
    expect(state.calls.join("\n")).not.toContain(EMAIL);
    expect(message.content).toContain(EMAIL);
    // …and what later models will read is masked with the conversation's own placeholders.
    expect(message.masked_content).not.toContain(EMAIL);
    expect(message.masked_content).toMatch(/\[EMAIL_\d+\]/);
    // Alice reads it with her own session (RLS), like any answer.
    expect((await alice.client.from("messages").select("id").eq("id", message.id)).data).toHaveLength(1);
  });

  it("« Lancer un test » posts too, marked as a test, for the person testing", async () => {
    as(alice);
    const started = await actions.runWorkflowAction({ id: task, mode: "test" });
    if (!started.ok) throw new Error(started.error);
    const { run, steps } = await runToEnd(started.data!.runId);
    expect(run).toMatchObject({ status: "succeeded", mode: "test" });
    expect(steps.find((s) => s.node_id === "n3")!.output).toMatchObject({ test: true });
    const posts = await postsIn(conversation);
    expect(posts.at(-1)!.context_meta?.workflow).toMatchObject({ id: task, test: true });
  });

  it("a participant who left stops receiving: their task's next run posts nothing", async () => {
    const shared = await conversationOf(alice, ["Bonjour Bob"]);
    expect((await alice.client.rpc("add_conversation_participants", { p_conversation: shared, p_users: [bob.id] })).error).toBeNull();
    as(bob);
    const created = await chat.scheduleFromChatAction({ conversationId: shared, schedule: { frequency: "daily", time: "09:00", weekday: null }, request: "Propose une idée du jour", model: null });
    if (!created.ok) throw new Error(created.error);
    expect((await scheduledRun(created.data!.workflowId)).run.status).toBe("succeeded");
    expect(await postsIn(shared)).toHaveLength(1);
    // Bob leaves: the conversation is no longer his to write in.
    expect((await bob.client.rpc("leave_conversation", { p_conversation: shared })).error).toBeNull();
    const after = await scheduledRun(created.data!.workflowId);
    expect(after.run).toMatchObject({ status: "failed", error_code: "conversation_unavailable" });
    expect(await postsIn(shared)).toHaveLength(1);
    // Turned on again, the check at Play says so too.
    as(bob);
    const replay = await actions.playWorkflowAction({ id: created.data!.workflowId });
    expect(replay).toMatchObject({ ok: true, data: { status: "invalid", issues: [{ node: "n3", code: "bad_conversation", field: "conversation" }] } });
  });

  it("a workflow that reads its author's own data never posts where others read", async () => {
    const shared = await conversationOf(alice, ["Point Atlas"]);
    expect((await alice.client.rpc("add_conversation_participants", { p_conversation: shared, p_users: [carol.id] })).error).toBeNull();
    await sql("insert into public.memory_entries (space_id, company_id, title, content, source_type, author_id) values ($1, $2, 'Atlas', 'Le budget Atlas est confidentiel : 12 000 €.', 'manual', $3)", [atlasSpace, company, owner.id]);
    as(alice);
    const created = await actions.createWorkflowAction({ name: "Mémoire vers groupe" });
    if (!created.ok) throw new Error(created.error);
    const graph = {
      nodes: [
        { id: "t", type: "trigger.manual", position: { x: 0, y: 0 }, config: {} },
        { id: "m", type: "ai.memory", position: { x: 0, y: 140 }, config: { query: "budget Atlas" } },
        { id: "p", type: "action.post_conversation", position: { x: 0, y: 280 }, config: { conversation: shared, content: "{{steps.m.text}}" } },
      ],
      edges: [
        { id: "e1", source: "t", target: "m", handle: "out" },
        { id: "e2", source: "m", target: "p", handle: "out" },
      ],
    };
    const [{ draft_revision }] = await sql<{ draft_revision: number }>("select draft_revision from public.workflows where id = $1", [created.data!.id]);
    expect((await actions.saveDraftAction({ id: created.data!.id, graph, revision: draft_revision })).ok).toBe(true);
    expect(await actions.playWorkflowAction({ id: created.data!.id })).toMatchObject({ ok: true, data: { status: "invalid", issues: [{ node: "p", code: "shared_private" }] } });
    const started = await actions.runWorkflowAction({ id: created.data!.id, mode: "test", data: "x" });
    if (!started.ok) throw new Error(started.error);
    const { run } = await runToEnd(started.data!.runId);
    expect(run).toMatchObject({ status: "failed", error_code: "shared_private" });
    expect(await postsIn(shared)).toEqual([]);
    // The database refuses it too, whatever the engine says.
    const [{ id: run2 }] = await sql<{ id: string }>("select id from public.workflow_runs where workflow_id = $1 limit 1", [created.data!.id]);
    await expect(sql("select public.workflow_post_message($1, $2, $3, $4, $5, 'x', null, null, false, true)", [company, alice.id, shared, created.data!.id, run2])).rejects.toThrow(/shared_private/);
  });

  it("the header lists only the person's active tasks posting here", async () => {
    as(alice);
    expect((await actions.pauseWorkflowAction({ id: task })).ok).toBe(true);
    expect(await scheduledTasksFor(state.member as never, conversation)).toEqual([]);
  });
});

describe("Créer un workflow à partir de cette conversation (CHAT_PARITY 17.3)", () => {
  it("the copilot receives only what the person sees, masked by Hide and delimited as data; its proposal posts back here", async () => {
    const conversation = await conversationOf(alice, [`Prépare le point hebdomadaire des ventes Atlas pour ${EMAIL}`, `Le virement va sur ${IBAN}`]);
    // Bob joins later, seeing only what follows.
    expect((await alice.client.rpc("add_conversation_participants", { p_conversation: conversation, p_users: [bob.id], p_from_seq: 3 })).error).toBeNull();
    await alice.client.from("messages").insert({ conversation_id: conversation, content: "Merci pour le point d'hier." });

    as(alice);
    const created = await chat.workflowFromConversationAction({ conversationId: conversation });
    if (!created.ok) throw new Error(created.error);
    const [wf] = await sql<{ owner_id: string; scope: string; status: string; name: string; draft: unknown }>("select owner_id, scope, status, name, draft from public.workflows where id = $1", [created.data!.id]);
    expect(wf).toMatchObject({ owner_id: alice.id, scope: "personal", status: "paused" });
    state.calls = [];
    const answer = await copilotAction({ workflowId: created.data!.id, graph: wf.draft, message: "Crée un workflow à partir de cette conversation.", fromConversation: conversation });
    if (!answer.ok) throw new Error(answer.error);
    const call = state.calls.find((c) => c.startsWith("Task: edit a workflow."))!;
    expect(call).toContain(DATA_RULE);
    const brief = /<data source="conversation"[^>]*>\n[\s\S]*\n<\/data>/.exec(call)?.[0] ?? "";
    expect(brief).toContain("Person: Prépare le point hebdomadaire");
    for (const secret of [EMAIL, IBAN]) expect(call).not.toContain(secret);
    // The client's name too, in the conversation and its title (the copilot's context names writable memories, as before).
    expect(brief).not.toContain("Atlas");
    expect(brief).toMatch(/\[EMAIL_\d+\]/);
    expect(brief).toMatch(/\[IBAN_\d+\]/);
    expect(brief).toMatch(/\[CLIENT_\d+\]/);
    // The proposal: the request done again, posted back into this conversation — with the real values for Alice.
    const types = answer.data!.graph.nodes.map((n) => n.type);
    expect(types).toEqual(expect.arrayContaining(["ai.generate", "action.post_conversation"]));
    expect(answer.data!.graph.nodes.find((n) => n.type === "action.post_conversation")!.config.conversation).toBe(conversation);
    expect(String(answer.data!.graph.nodes.find((n) => n.type === "ai.generate")!.config.prompt)).toContain(EMAIL);

    // Bob, who joined later, gives the copilot only what he sees (from his arrival).
    as(bob);
    const bobs = await chat.workflowFromConversationAction({ conversationId: conversation });
    if (!bobs.ok) throw new Error(bobs.error);
    state.calls = [];
    expect((await copilotAction({ workflowId: bobs.data!.id, graph: wf.draft, message: "Crée un workflow à partir de cette conversation.", fromConversation: conversation })).ok).toBe(true);
    const bobCall = state.calls.find((c) => c.startsWith("Task: edit a workflow."))!;
    expect(bobCall).toContain("Merci pour le point d'hier.");
    // (The conversation's title, which every participant sees, still names it.)
    expect(bobCall).not.toContain("Person: Prépare le point hebdomadaire");
    expect(bobCall).not.toContain("[IBAN_");
    // Carol takes no part in it: nothing.
    as(carol);
    expect(await chat.workflowFromConversationAction({ conversationId: conversation })).toEqual({ ok: false, error: "not_found" });
    const carols = await actions.createWorkflowAction({ name: "Carol" });
    if (!carols.ok) throw new Error(carols.error);
    expect(await copilotAction({ workflowId: carols.data!.id, graph: wf.draft, message: "x", fromConversation: conversation })).toEqual({ ok: false, error: "not_found" });
  });
});

describe("the cost estimate per run (Mission 22)", () => {
  it("is the catalogue's prices for the model the company's rules choose", async () => {
    as(alice);
    const graph = scheduledTaskGraph({ schedule: WEEKLY, request: "Résume les ventes de la semaine", model: null, conversationId: "7f1c1b8e-2a4d-4c3e-9a51-0d1e2f3a4b5c" });
    const result = await actions.estimateRunAction({ graph });
    if (!result.ok) throw new Error(result.error);
    const step = result.data!.steps.find((s) => s.id === "n2")!;
    expect(step.model).toBeTruthy();
    const [row] = await sql<Record<string, unknown>>("select * from public.ai_models where id = $1", [step.model]);
    const pricing = toCatalogModel(row as never).pricing;
    const input = COST_ASSUMPTIONS.systemTokens + Math.ceil("Résume les ventes de la semaine".length / COST_ASSUMPTIONS.charsPerToken);
    expect(step.credits).toBeCloseTo(computeCharge(pricing, { inputTokens: input, outputTokens: COST_ASSUMPTIONS.outputTokens["ai.generate"], cachedInputTokens: 0 }).credits, 4);
    expect(result.data!.max).toBeCloseTo(computeCharge(pricing, { inputTokens: input, outputTokens: COST_ASSUMPTIONS.outputTokensMax, cachedInputTokens: 0 }).credits, 4);
    // A price changed in our console changes the estimate: nothing is written in the code. The step names that model
    // here: with Auto, doubling its price may rightly make Auto choose another one (it depends on the catalogue's state).
    const pinned = scheduledTaskGraph({ schedule: WEEKLY, request: "Résume les ventes de la semaine", model: step.model, conversationId: "7f1c1b8e-2a4d-4c3e-9a51-0d1e2f3a4b5c" });
    const before = await actions.estimateRunAction({ graph: pinned });
    if (!before.ok) throw new Error(before.error);
    expect(before.data!.max).toBeCloseTo(result.data!.max, 4);
    await sql("update public.ai_models set output_credits_per_mtok = output_credits_per_mtok * 2 where id = $1", [step.model]);
    try {
      const again = await actions.estimateRunAction({ graph: pinned });
      if (!again.ok) throw new Error(again.error);
      expect(again.data!.steps.find((s) => s.id === "n2")!.model).toBe(step.model);
      expect(again.data!.max).toBeGreaterThan(before.data!.max * 1.5);
    } finally {
      await sql("update public.ai_models set output_credits_per_mtok = output_credits_per_mtok / 2 where id = $1", [step.model]);
    }
  });
});

describe("guided mode (Mission 22)", () => {
  it("one sentence → a proposed workflow → a test: nothing is on, nothing acted, until « Activer »", async () => {
    as(alice);
    const created = await actions.createWorkflowAction({ name: "Nouveau workflow" });
    if (!created.ok) throw new Error(created.error);
    const id = created.data!.id;
    const [{ draft, draft_revision }] = await sql<{ draft: unknown; draft_revision: number }>("select draft, draft_revision from public.workflows where id = $1", [id]);
    const proposal = await copilotAction({ workflowId: id, graph: draft, message: "Chaque vendredi à 17 h, fais le point de la semaine et garde-le dans la Conscience", guided: true });
    if (!proposal.ok) throw new Error(proposal.error);
    const graph = proposal.data!.graph;
    expect(graph.nodes.map((n) => n.type)).toEqual(["trigger.schedule", "ai.generate", "action.memory_entry"]);
    expect(graph.nodes[0].config).toEqual({ frequency: "weekly", time: "17:00", weekday: "5" });
    expect((await actions.saveDraftAction({ id, graph, revision: draft_revision })).ok).toBe(true);
    const entriesBefore = (await sql("select id from public.memory_entries where company_id = $1", [company])).length;
    const started = await actions.runWorkflowAction({ id, mode: "test" });
    if (!started.ok) throw new Error(started.error);
    const { run, steps } = await runToEnd(started.data!.runId);
    expect(run.status).toBe("succeeded");
    expect(steps.find((s) => s.node_id === "keep")!.status).toBe("simulated");
    // Still off: no version, no real run, nothing written, nothing logged as turned on.
    const state0 = async () => {
      const [wf] = await sql<{ status: string; active_version_id: string | null; next_run_at: string | null }>("select status, active_version_id, next_run_at from public.workflows where id = $1", [id]);
      const versions = await sql("select id from public.workflow_versions where workflow_id = $1", [id]);
      const live = await sql("select id from public.workflow_runs where workflow_id = $1 and mode = 'live'", [id]);
      const logs = await sql("select id from public.audit_log where target_id = $1 and action = 'workflow.activated'", [id]);
      return { ...wf, versions: versions.length, live: live.length, logs: logs.length };
    };
    expect(await state0()).toEqual({ status: "paused", active_version_id: null, next_run_at: null, versions: 0, live: 0, logs: 0 });
    expect((await sql("select id from public.memory_entries where company_id = $1", [company])).length).toBe(entriesBefore);
    // « Activer »: the existing warning first (it may change data), still off until confirmed.
    expect(await actions.playWorkflowAction({ id })).toEqual({ ok: true, data: { status: "confirm", sensitivities: ["modify"] } });
    expect((await state0()).status).toBe("paused");
    expect(await actions.playWorkflowAction({ id, confirmed: true })).toMatchObject({ ok: true, data: { status: "active" } });
    expect(await state0()).toMatchObject({ status: "active", versions: 1, live: 0, logs: 1 });
  });
});

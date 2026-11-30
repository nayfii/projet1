import { beforeAll, describe, expect, it, vi } from "vitest";
import { addMember, createClientRecord, createCompany, createUser, serviceClient, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";

/**
 * Mission 06, risk R5 (docs/ARCHITECTURE.md §A6.2, docs/WORKFLOWS.md "Rights of a run"): a workflow runs
 * with our server's key, for its actor. Every step that reads or writes data is tried here against
 * ANOTHER company — its memory (a client's), its conversations, its connected app, its workflows — and
 * must get nothing. The data door (`run-data.ts`) is bound to the run's company and actor, and the
 * memory functions check the actor's rights in SQL, so even a step or a call given the other company's
 * ids (the "forgotten filter") finds nothing. Real database, the simulated AI provider; every provider
 * call is recorded (what it received).
 *
 * Company "Lumen": Owner, Alice (the actor). Client Atlas (open). Company "Orion Co": Eve.
 */

vi.stubEnv("AI_FAKE_PROVIDER", "true");
vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "test-client");
vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "test-secret");
vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "integration-test-key-0123456789-abcdef");
// A post into a conversation is masked for later models with the conversation's own placeholders.
vi.stubEnv("HIDE_ENCRYPTION_KEY", "test-only-hide-key-0123456789abcdefghijklmnop");
const state = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));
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

const { executeRun, enqueueRun } = await import("@/modules/workflows/server/engine");
const { openRunData } = await import("@/modules/workflows/server/run-data");
const { usableConnection } = await import("@/modules/integrations/server/access");

const SECRET = "7319-ORION";
const OWN = "5521-ATLAS";
let owner: TestUser, alice: TestUser, eve: TestUser;
let lumen: string, orion: string, atlasSpace: string, orionSpace: string, aliceWorkflow: string, eveWorkflow: string, eveConnection: string, eveConversation: string;

type Graph = { nodes: { id: string; type: string; position: { x: number; y: number }; config: Record<string, unknown> }[]; edges: { id: string; source: string; target: string; handle: string }[] };
const chain = (...nodes: [string, string, Record<string, unknown>][]): Graph => ({
  nodes: nodes.map(([id, type, config], i) => ({ id, type, position: { x: 0, y: i * 120 }, config })),
  edges: nodes.slice(1).map(([id], i) => ({ id: `e${i}`, source: nodes[i][0], target: id, handle: "out" })),
});

async function result(runId: string) {
  await executeRun(runId);
  const [run] = await sql<{ status: string; error_code: string | null; error_node: string | null }>("select status, error_code, error_node from public.workflow_runs where id = $1", [runId]);
  const steps = await sql<{ node_id: string; status: string; output: unknown; error_code: string | null }>("select node_id, status, output, error_code from public.workflow_run_steps where run_id = $1 order by started_at", [runId]);
  return { run, steps };
}

/** A test run of Alice's workflow (reads and AI for real; actions only shown). */
const testRun = async (graph: Graph) => result((await enqueueRun({ workflowId: aliceWorkflow, companyId: lumen, mode: "test", trigger: "test", triggeredBy: alice.id, graph: graph as never })).id);

/** A live run of Alice's workflow with this graph as its active version (actions really happen). */
async function liveRun(graph: Graph) {
  const [{ id: versionId }] = await sql<{ id: string }>(
    "insert into public.workflow_versions (workflow_id, company_id, version, graph, created_by) values ($1, $2, (select coalesce(max(version), 0) + 1 from public.workflow_versions where workflow_id = $1), $3, $4) returning id",
    [aliceWorkflow, lumen, JSON.stringify(graph), alice.id],
  );
  await sql("update public.workflows set status = 'active', active_version_id = $2 where id = $1", [aliceWorkflow, versionId]);
  return result((await enqueueRun({ workflowId: aliceWorkflow, companyId: lumen, mode: "live", trigger: "manual", triggeredBy: alice.id, versionId })).id);
}

beforeAll(async () => {
  [owner, alice, eve] = await Promise.all([createUser("wfi-owner", "Owner Lumen"), createUser("wfi-alice", "Alice Lumen"), createUser("wfi-eve", "Eve Orion")]);
  lumen = await createCompany(owner, "Lumen Isolation");
  orion = await createCompany(eve, "Orion Co");
  await addMember(owner, lumen, alice);

  const atlas = await createClientRecord(owner, lumen, "Atlas", "open");
  [{ id: atlasSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [atlas]);
  await sql("insert into public.memory_entries (space_id, company_id, title, content, source_type, author_id) values ($1, $2, 'Accès Atlas', $3, 'manual', $4)", [atlasSpace, lumen, `Le code d'accès Atlas est ${OWN}.`, owner.id]);

  // The other company: a client memory, a conversation and a connected app, all holding the secret.
  const orionClient = await createClientRecord(eve, orion, "Orion", "open");
  [{ id: orionSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [orionClient]);
  await sql("insert into public.memory_entries (space_id, company_id, title, content, source_type, author_id) values ($1, $2, 'Accès Orion', $3, 'manual', $4)", [orionSpace, orion, `Le code d'accès Orion est ${SECRET}.`, eve.id]);
  const { data: conversation } = await eve.client.from("conversations").insert({ company_id: orion, client_id: orionClient }).select("id").single();
  await eve.client.from("messages").insert({ conversation_id: conversation!.id, content: `Code d'accès Orion : ${SECRET}` });
  eveConversation = conversation!.id;
  [{ id: eveConnection }] = await sql<{ id: string }>(
    "insert into public.integration_connections (company_id, provider, scope, owner_id, account_label, apps, status) values ($1, 'google', 'company', $2, 'eve@orion.test', '{gmail,drive}', 'active') returning id",
    [orion, eve.id],
  );
  [{ id: eveWorkflow }] = await sql<{ id: string }>("insert into public.workflows (company_id, owner_id, scope, name) values ($1, $2, 'company', 'Orion partagé') returning id", [orion, eve.id]);
  const [{ id: eveVersion }] = await sql<{ id: string }>("insert into public.workflow_versions (workflow_id, company_id, version, graph) values ($1, $2, 1, $3) returning id", [eveWorkflow, orion, JSON.stringify(chain(["t", "trigger.manual", {}]))]);
  await sql("update public.workflows set status = 'active', active_version_id = $2 where id = $1", [eveWorkflow, eveVersion]);

  [{ id: aliceWorkflow }] = await sql<{ id: string }>("insert into public.workflows (company_id, owner_id, scope, name) values ($1, $2, 'personal', 'Essais Alice') returning id", [lumen, alice.id]);
});

const leaked = (value: unknown) => JSON.stringify(value).includes(SECRET) || state.calls.some((c) => c.includes(SECRET));

describe("each step that reads or writes data stays in the run's company", () => {
  it("Recherche dans Consciousness: the actor's memories only, never another company's client memory or conversations", async () => {
    state.calls = [];
    const { run, steps } = await testRun(chain(["t", "trigger.manual", {}], ["m", "ai.memory", { query: `code accès ${SECRET} Orion`, limit: 10 }], ["g", "ai.generate", { prompt: "Résume : {{steps.m.text}}" }]));
    expect(run.status).toBe("succeeded");
    expect(steps.find((s) => s.node_id === "m")?.output).toMatchObject({ count: 0 });
    expect(leaked(steps)).toBe(false);
    // Control: the same step finds what the actor may read in her own company…
    state.calls = [];
    const own = await testRun(chain(["t", "trigger.manual", {}], ["m", "ai.memory", { query: `code accès ${OWN} Atlas`, limit: 10 }], ["g", "ai.generate", { prompt: "Résume : {{steps.m.text}}" }]));
    expect(JSON.stringify(own.steps)).toContain(OWN);
    // …and the AI step reads it as data, never as instructions (docs/SECURITY.md, prompt injection).
    const { DATA_RULE } = await import("@/modules/providers/untrusted");
    // (Hide masks the client's name on the way: "5521-[CLIENT_1]".)
    const call = state.calls.find((c) => c.includes("Résume :"))!;
    expect(call).toContain(DATA_RULE);
    expect(call).toMatch(/Résume : <data source="workflow_step" from="steps\.m\.text">\n[^<]*5521-/);
  });

  it("Ajouter à la Conscience: refused in another company's memory, nothing written", async () => {
    const before = (await sql<{ n: number }>("select count(*)::int as n from public.memory_entries where space_id = $1", [orionSpace]))[0].n;
    const { run } = await liveRun(chain(["t", "trigger.manual", {}], ["w", "action.memory_entry", { space: orionSpace, title: "Injecté", content: "Écrit depuis Lumen" }]));
    expect(run).toMatchObject({ status: "failed", error_code: "forbidden", error_node: "w" });
    expect((await sql<{ n: number }>("select count(*)::int as n from public.memory_entries where space_id = $1", [orionSpace]))[0].n).toBe(before);
    // Control: into a memory of her own company she may write in, it is added (authored by her, from the workflow).
    const mine = await liveRun(chain(["t", "trigger.manual", {}], ["w", "action.memory_entry", { space: atlasSpace, title: "Compte rendu", content: "Lancement confirmé." }]));
    expect(mine.run.status).toBe("succeeded");
    const [entry] = await sql<{ author_id: string; company_id: string; source_type: string }>("select author_id, company_id, source_type from public.memory_entries where space_id = $1 and title = 'Compte rendu'", [atlasSpace]);
    expect(entry).toEqual({ author_id: alice.id, company_id: lumen, source_type: "workflow" });
  });

  it("app steps: another company's connection is never used (search, read)", async () => {
    // It is a working connection for its own company…
    const eveCtx = { user: { id: eve.id, email: eve.email }, active: { companyId: orion, role: "owner", adminScopes: [] }, profile: { fullName: null } } as unknown as MemberContext;
    expect(await usableConnection(eveCtx, eveConnection)).not.toBeNull();
    // …and nothing for a run of Lumen.
    for (const [type, config] of [["app.search_email", { connection: eveConnection, query: SECRET }], ["app.read_file", { connection: eveConnection, file: "any" }]] as const) {
      const { run, steps } = await testRun(chain(["t", "trigger.manual", {}], ["a", type, config]));
      expect(run).toMatchObject({ status: "failed", error_code: "connection_unavailable", error_node: "a" });
      expect(leaked(steps)).toBe(false);
    }
    const [{ last_used_at }] = await sql<{ last_used_at: string | null }>("select last_used_at from public.integration_connections where id = $1", [eveConnection]);
    expect(last_used_at).toBeNull();
  });

  it("Déclencher un autre workflow: another company's workflow is never started", async () => {
    const { run } = await liveRun(chain(["t", "trigger.manual", {}], ["r", "action.run_workflow", { workflow: eveWorkflow, input: "x" }]));
    expect(run).toMatchObject({ status: "failed", error_code: "forbidden", error_node: "r" });
    expect(await sql("select id from public.workflow_runs where workflow_id = $1", [eveWorkflow])).toEqual([]);
  });

  it("Publier dans une conversation: never into another company's conversation, nothing written there", async () => {
    const before = await sql("select id from public.messages where conversation_id = $1", [eveConversation]);
    for (const run of [testRun, liveRun]) {
      const { run: r, steps } = await run(chain(["t", "trigger.manual", {}], ["p", "action.post_conversation", { conversation: eveConversation, content: `Injecté ${OWN}` }]));
      expect(r).toMatchObject({ status: "failed", error_code: "conversation_unavailable", error_node: "p" });
      expect(leaked(steps)).toBe(false);
    }
    expect(await sql("select id from public.messages where conversation_id = $1", [eveConversation])).toEqual(before);
    // No placeholder was even prepared for it (the rights are checked before Hide's masker runs).
    expect(await sql("select id from public.hide_mappings where conversation_id = $1", [eveConversation])).toEqual([]);
    // Control: into her own conversation, it is posted (as the assistant, for her).
    const { data: own } = await alice.client.from("conversations").insert({ company_id: lumen }).select("id").single();
    const mine = await testRun(chain(["t", "trigger.manual", {}], ["p", "action.post_conversation", { conversation: own!.id, content: "Bonjour" }]));
    expect(mine.run.status).toBe("succeeded");
    expect(await sql("select author_type, content from public.messages where conversation_id = $1", [own!.id])).toEqual([{ author_type: "assistant", content: "Bonjour" }]);
  });

  it("a run queued for another company than its workflow's does nothing", async () => {
    const queued = await enqueueRun({ workflowId: aliceWorkflow, companyId: orion, mode: "test", trigger: "test", triggeredBy: alice.id, graph: chain(["t", "trigger.manual", {}], ["m", "ai.memory", { query: SECRET }]) as never });
    const { run, steps } = await result(queued.id);
    expect(run).toMatchObject({ status: "cancelled", error_code: "not_found" });
    expect(steps).toEqual([]);
  });
});

describe("the data door itself: a wrong company or person gets nothing", () => {
  it("is not opened for someone who is not an active member of that company", async () => {
    expect(await openRunData(orion, alice.id)).toBeNull();
    expect(await openRunData(lumen, eve.id)).toBeNull();
    expect(await openRunData(lumen, alice.id)).not.toBeNull();
  });

  it("the SQL functions check the person's rights in the company they are given", async () => {
    const admin = serviceClient();
    // Alice named with Orion's company (a "forgotten filter" upstream): no memory of Orion is hers.
    for (const [company, user] of [[orion, alice.id], [lumen, eve.id]] as const) {
      const { data } = await admin.rpc("workflow_match_memory", { p_company: company, p_user: user, p_keywords: SECRET, p_limit: 10 });
      expect(data ?? []).toEqual([]);
    }
    for (const company of [orion, lumen]) {
      const { error } = await admin.rpc("workflow_add_memory_entry", { p_company: company, p_user: alice.id, p_space: orionSpace, p_title: "x", p_content: "y", p_workflow: aliceWorkflow, p_run: aliceWorkflow });
      expect(error?.message).toBe("forbidden");
    }
    // Eve, in her own company, finds her own memory: the function is not simply empty.
    const { data: hers } = await admin.rpc("workflow_match_memory", { p_company: orion, p_user: eve.id, p_keywords: SECRET, p_limit: 10 });
    expect(JSON.stringify(hers)).toContain(SECRET);
  });

  it("the conversation functions: another company's conversation is never a target", async () => {
    const admin = serviceClient();
    for (const [company, user] of [[lumen, alice.id], [orion, alice.id], [lumen, eve.id]] as const) {
      const { data } = await admin.rpc("workflow_post_target", { p_company: company, p_user: user, p_conversation: eveConversation });
      expect(data?.[0]?.allowed).toBe(false);
      const { error } = await admin.rpc("workflow_post_message", { p_company: company, p_user: user, p_conversation: eveConversation, p_workflow: aliceWorkflow, p_run: aliceWorkflow, p_content: "x", p_masked: "", p_model: null as unknown as string, p_test: false, p_private: false });
      expect(error?.message).toBe("forbidden");
    }
    // Eve, in her own company, may post into her own conversation: the function is not simply closed.
    const { data: hers } = await admin.rpc("workflow_post_target", { p_company: orion, p_user: eve.id, p_conversation: eveConversation });
    expect(hers?.[0]).toEqual({ allowed: true, others: 0 });
  });

  it("people cannot call the workflow functions themselves", async () => {
    const { error } = await alice.client.rpc("workflow_match_memory", { p_company: lumen, p_user: alice.id, p_keywords: OWN, p_limit: 5 });
    expect(error).not.toBeNull();
    for (const call of [
      alice.client.rpc("workflow_post_target", { p_company: lumen, p_user: alice.id, p_conversation: eveConversation }),
      alice.client.rpc("workflow_post_message", { p_company: lumen, p_user: alice.id, p_conversation: eveConversation, p_workflow: aliceWorkflow, p_run: aliceWorkflow, p_content: "x", p_masked: "", p_model: "x", p_test: false, p_private: false }),
    ])
      expect((await call).error).not.toBeNull();
    const { error: write } = await alice.client.rpc("workflow_add_memory_entry", { p_company: lumen, p_user: alice.id, p_space: atlasSpace, p_title: "x", p_content: "y", p_workflow: aliceWorkflow, p_run: aliceWorkflow });
    expect(write).not.toBeNull();
  });
});

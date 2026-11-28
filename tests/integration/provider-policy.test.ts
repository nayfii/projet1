import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addMember, createClientRecord, createCompany, createUser, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";

/**
 * Mission 06, risk R1 (docs/ARCHITECTURE.md §A6.2): "keep this memory away from provider X"
 * (`memory_spaces.blocked_providers`) holds on every path that sends memory content to a model, not
 * only in the chat — the client brief ("En bref"), the client handover, the promotion to company memory
 * and the workflows' memory search followed by an AI step. Real database, real users and RLS, the
 * simulated AI provider; every provider call is recorded here (which provider, what it received).
 * Replaced (superseded) facts never reach the model either.
 *
 * Company "Policy Co": Owner; Alice is assigned to the restricted client Atlas; Bob is a member.
 * The company's default model is Claude (Anthropic); Atlas's memory is kept away from Anthropic.
 */

vi.stubEnv("AI_FAKE_PROVIDER", "true");
const state = vi.hoisted(() => ({
  member: null as null | Record<string, unknown>,
  client: null as unknown,
  calls: [] as { provider: string; system: string; text: string }[],
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member }));
// The simulated provider, with each call recorded: which provider was asked and what it received.
vi.mock("@/modules/providers/server/registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/providers/server/registry")>();
  return {
    ...real,
    getProvider: (id: Parameters<typeof real.getProvider>[0]) => {
      const provider = real.getProvider(id);
      return {
        ...provider,
        stream: (request: Parameters<typeof provider.stream>[0], signal: AbortSignal) => {
          const text = request.messages.flatMap((m) => m.content).map((p) => (p.type === "text" ? p.text : "")).join("\n");
          state.calls.push({ provider: id, system: request.system, text });
          return provider.stream(request, signal);
        },
      };
    },
  };
});

const { clientSummary } = await import("@/modules/clients/server/summary");
const { draftClientHandover } = await import("@/modules/collaboration/server/handover");
const { transferClientAction } = await import("@/modules/collaboration/server/actions");
const { proposePromotionAction } = await import("@/modules/memory/server/actions");
const workflows = await import("@/modules/workflows/server/actions");
const { executeRun } = await import("@/modules/workflows/server/engine");

let owner: TestUser, alice: TestUser, bob: TestUser;
let company: string, atlas: string, atlasSpace: string, currentEntry: string, oldEntry: string;

const CURRENT = "nouveau-format-mensuel";
const REPLACED = "ancien-format-trimestriel";

const ctxOf = (user: TestUser) => ({ user: { id: user.id, email: user.email }, active: { companyId: company, role: "member", adminScopes: [] }, profile: { fullName: null } }) as unknown as MemberContext;
function as(user: TestUser) {
  state.member = ctxOf(user) as unknown as Record<string, unknown>;
  state.client = user.client;
}

const block = async (providers: string[]) => {
  const { error } = await owner.client.rpc("set_memory_provider_policy", { p_space: atlasSpace, p_blocked: providers as never });
  if (error) throw error;
};
/** The company's allowed models (all enabled chat models by default). */
const allowOnly = async (provider: "anthropic" | null) => {
  await sql("delete from public.company_allowed_models where company_id = $1", [company]);
  await sql(
    `insert into public.company_allowed_models (company_id, model_id)
     select $1, id from public.ai_models where kind = 'chat' and is_enabled and ($2::text is null or provider::text = $2)`,
    [company, provider],
  );
};
/** Usage recorded for `feature` since `since` (the model really called, as our usage table says). */
const usageSince = (since: string, feature: string) =>
  sql<{ provider: string; model_id: string }>("select provider::text as provider, model_id from public.usage_events where company_id = $1 and feature = $2 and created_at >= $3 order by created_at", [company, feature, since]);
const now = async () => (await sql<{ now: string }>("select now()::text as now"))[0].now;

beforeAll(async () => {
  [owner, alice, bob] = await Promise.all([createUser("pp-owner", "Owner"), createUser("pp-alice", "Alice"), createUser("pp-bob", "Bob")]);
  company = await createCompany(owner, "Policy Co");
  for (const u of [alice, bob]) await addMember(owner, company, u);
  atlas = await createClientRecord(owner, company, "Atlas", "restricted");
  for (const u of [alice, bob]) {
    const { error } = await owner.client.from("client_assignments").insert({ client_id: atlas, company_id: company, user_id: u.id });
    if (error) throw error;
  }
  [{ id: atlasSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [atlas]);
  // The company's default model: Claude. Without a rule, every task below would go to Anthropic.
  await sql("update public.company_ai_settings set default_model_id = 'claude-sonnet-5-5' where company_id = $1", [company]);
  // One current fact and the one it replaced (history).
  [{ id: currentEntry }] = await sql<{ id: string }>(
    "insert into public.memory_entries (space_id, company_id, title, content, source_type, author_id) values ($1, $2, 'Rapports', $3, 'manual', $4) returning id",
    [atlasSpace, company, `Atlas veut le ${CURRENT} pour ses rapports budget.`, owner.id],
  );
  [{ id: oldEntry }] = await sql<{ id: string }>(
    `insert into public.memory_entries (space_id, company_id, title, content, source_type, author_id, status, superseded_by, superseded_at)
     values ($1, $2, 'Rapports', $3, 'manual', $4, 'superseded', $5, now()) returning id`,
    [atlasSpace, company, `Atlas veut le ${REPLACED} pour ses rapports budget.`, owner.id, currentEntry],
  );
});

beforeEach(async () => {
  state.calls = [];
  await allowOnly(null);
  await block([]);
});

describe("client brief (En bref)", () => {
  it("nothing blocked: the company's default model (Claude) writes it, from current facts only", async () => {
    as(alice);
    const since = await now();
    const result = await clientSummary(alice.client as unknown as UserClient, ctxOf(alice), atlas, "fr", true);
    expect(result).toMatchObject({ fresh: true });
    expect(state.calls.map((c) => c.provider)).toEqual(["anthropic"]);
    expect(state.calls[0].text).toContain(CURRENT);
    expect(state.calls[0].text).not.toContain(REPLACED);
    expect((await usageSince(since, "client_summary")).map((u) => u.provider)).toEqual(["anthropic"]);
  });

  it("the client's memory is kept away from Anthropic: another allowed provider writes it", async () => {
    await block(["anthropic"]);
    as(alice);
    const since = await now();
    const result = await clientSummary(alice.client as unknown as UserClient, ctxOf(alice), atlas, "fr", true);
    expect(result).toMatchObject({ fresh: true });
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0].provider).not.toBe("anthropic");
    expect(state.calls[0].text).toContain(CURRENT);
    const usage = await usageSince(since, "client_summary");
    expect(usage).toHaveLength(1);
    expect(usage[0].provider).not.toBe("anthropic");
  });

  it("no other provider is allowed: nothing is sent and the person is told why", async () => {
    await block(["anthropic"]);
    await allowOnly("anthropic");
    as(alice);
    const since = await now();
    expect(await clientSummary(alice.client as unknown as UserClient, ctxOf(alice), atlas, "fr", true)).toEqual({ error: "provider_restricted" });
    expect(state.calls).toEqual([]);
    expect(await usageSince(since, "client_summary")).toEqual([]);
  });
});

describe("client handover", () => {
  it("drafted by another allowed provider, from current facts only", async () => {
    await block(["anthropic"]);
    as(alice);
    const since = await now();
    const draft = await draftClientHandover(alice.client as unknown as UserClient, ctxOf(alice), atlas);
    expect(draft.restricted).toBe(false);
    expect(draft.sections?.summary).toContain("[TEST]");
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0].provider).not.toBe("anthropic");
    expect(state.calls[0].text).toContain(CURRENT);
    expect(state.calls[0].text).not.toContain(REPLACED);
    expect((await usageSince(since, "handover")).map((u) => u.provider)).toEqual([state.calls[0].provider]);
  });

  it("no other provider is allowed: no draft, nothing sent", async () => {
    await block(["anthropic"]);
    await allowOnly("anthropic");
    as(alice);
    expect(await draftClientHandover(alice.client as unknown as UserClient, ctxOf(alice), atlas)).toEqual({ sections: null, restricted: true });
    expect(state.calls).toEqual([]);
  });
});

describe("promotion to company memory", () => {
  it("the note goes to another allowed provider", async () => {
    await block(["anthropic"]);
    as(alice);
    const since = await now();
    expect(await proposePromotionAction({ entryId: currentEntry })).toEqual({ ok: true, proposed: true });
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0].provider).not.toBe("anthropic");
    expect((await usageSince(since, "memory")).map((u) => u.provider)).toEqual([state.calls[0].provider]);
  });

  it("no other provider is allowed: refused with a plain reason, nothing sent", async () => {
    await block(["anthropic"]);
    await allowOnly("anthropic");
    as(alice);
    expect(await proposePromotionAction({ entryId: currentEntry })).toEqual({ ok: false, error: "provider_restricted" });
    expect(state.calls).toEqual([]);
  });

  it("a replaced fact is history: it is not generalised", async () => {
    as(alice);
    expect(await proposePromotionAction({ entryId: oldEntry })).toEqual({ ok: false, error: "not_found" });
    expect(state.calls).toEqual([]);
  });
});

describe("workflow: memory search, then an AI step that chose Claude", () => {
  let workflowId: string;
  const graph = (withMemory: boolean) => ({
    nodes: [
      { id: "t", type: "trigger.manual", position: { x: 0, y: 0 }, config: {} },
      ...(withMemory ? [{ id: "m", type: "ai.memory", position: { x: 0, y: 100 }, config: { query: "rapports budget", limit: 5 } }] : []),
      { id: "s", type: "ai.summarize", position: { x: 0, y: 200 }, config: { input: withMemory ? "{{steps.m.text}}" : "Le point de la semaine.", model: "claude-sonnet-5-5" } },
    ],
    edges: withMemory
      ? [
          { id: "e1", source: "t", target: "m", handle: "out" },
          { id: "e2", source: "m", target: "s", handle: "out" },
        ]
      : [{ id: "e1", source: "t", target: "s", handle: "out" }],
  });
  async function run(withMemory: boolean) {
    as(alice);
    const [{ draft_revision }] = await sql<{ draft_revision: number }>("select draft_revision from public.workflows where id = $1", [workflowId]);
    expect(await workflows.saveDraftAction({ id: workflowId, graph: graph(withMemory), revision: draft_revision })).toMatchObject({ ok: true });
    const started = await workflows.runWorkflowAction({ id: workflowId, mode: "test" });
    if (!started.ok) throw new Error(started.error);
    await executeRun(started.data!.runId);
    const [result] = await sql<{ status: string; error_code: string | null; error_node: string | null }>("select status, error_code, error_node from public.workflow_runs where id = $1", [started.data!.runId]);
    return result;
  }

  beforeAll(async () => {
    as(alice);
    const created = await workflows.createWorkflowAction({ name: "Point rapports" });
    if (!created.ok) throw new Error(created.error);
    workflowId = created.data!.id;
  });

  it("nothing read from a restricted memory: the step's explicit choice (Claude) is kept", async () => {
    await block(["anthropic"]);
    expect(await run(false)).toMatchObject({ status: "succeeded" });
    expect(state.calls.map((c) => c.provider)).toEqual(["anthropic"]);
  });

  it("after reading Atlas's memory, the AI step goes to another allowed provider", async () => {
    await block(["anthropic"]);
    const since = await now();
    expect(await run(true)).toMatchObject({ status: "succeeded" });
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0].provider).not.toBe("anthropic");
    expect(state.calls[0].text).toContain(CURRENT);
    expect(state.calls[0].text).not.toContain(REPLACED);
    const usage = await usageSince(since, "workflow");
    expect(usage).toHaveLength(1);
    expect(usage[0].provider).not.toBe("anthropic");
  });

  it("no other provider is allowed: the step stops with a plain reason, nothing sent", async () => {
    await block(["anthropic"]);
    await allowOnly("anthropic");
    expect(await run(true)).toEqual({ status: "failed", error_code: "provider_restricted", error_node: "s" });
    expect(state.calls).toEqual([]);
  });

  it("without a rule on the memory, the same workflow keeps Claude", async () => {
    expect(await run(true)).toMatchObject({ status: "succeeded" });
    expect(state.calls.map((c) => c.provider)).toEqual(["anthropic"]);
  });
});

// Last: the transfer moves Atlas from Alice to Bob.
describe("transferring the client", () => {
  it("goes ahead without an AI draft and says why, when no allowed provider may receive the memory", async () => {
    await block(["anthropic"]);
    await allowOnly("anthropic");
    as(alice);
    expect(await transferClientAction({ clientId: atlas, toUserId: bob.id })).toEqual({ ok: true, data: { aiGenerated: false, copyId: null, aiSkipped: "provider_restricted" } });
    expect(state.calls).toEqual([]);
  });
});

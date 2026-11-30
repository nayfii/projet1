import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addMember, createCompany, createUser, makePlatformAdmin, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";
import type { ChatStreamEvent } from "@/modules/conversations/stream-events";

/**
 * Mission 23 — the agent engine against the real database and RLS, with the SIMULATED plugin provider (test mode
 * only) and the simulated model, which calls our tool when the message says "[[plugin…]]". An app's run goes through
 * the chat's own turn (`prepareChatTurn`), its calls through the single door (`runCapability`), its writes through
 * the same cards (`decidePluginActionAction`): no second agent system.
 *
 * Company "Atlas Agents": the Owner (governs; a company connection), Alice (her own connection), Bob (none). Two team
 * tools shared with the company: "Relances" (e-mails, messages, files: ceiling "execute_with_approval") and
 * "Annonces" (messages, files: ceiling "execute"). Another company: Eve. Our team: Pat.
 */
vi.stubEnv("AI_FAKE_PROVIDER", "true");
vi.stubEnv("HIDE_ENCRYPTION_KEY", "test-only-hide-key-0123456789abcdefghijklmnop");
vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "integration-test-key-0123456789-abcdef");
vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.test");

const state = vi.hoisted(() => ({
  member: null as null | Record<string, unknown>,
  client: null as unknown,
  requests: [] as { system: string; last: string; tools: string[] }[],
  results: [] as string[],
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member }));
vi.mock("@/i18n/request", () => ({ resolveLocale: async () => "fr", default: () => ({}) }));
vi.mock("next-intl/server", () => ({ getLocale: async () => "fr", getTranslations: async () => (key: string) => key }));
vi.mock("@/modules/providers/server/registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/providers/server/registry")>();
  return {
    ...real,
    getProvider: (id: Parameters<typeof real.getProvider>[0]) => {
      const provider = real.getProvider(id);
      return {
        ...provider,
        stream: (request: Parameters<typeof provider.stream>[0], signal: AbortSignal) => {
          if (!request.system.startsWith("Task:")) {
            const last = request.messages.at(-1)?.content.map((p) => (p.type === "text" ? p.text : "")).join("\n") ?? "";
            state.requests.push({ system: request.system, last, tools: request.tools?.definitions.map((d) => d.name) ?? [] });
          }
          const tools = request.tools
            ? {
                ...request.tools,
                run: async (...args: Parameters<NonNullable<typeof request.tools>["run"]>) => {
                  const out = await request.tools!.run(...args);
                  state.results.push(out);
                  return out;
                },
              }
            : undefined;
          return provider.stream({ ...request, tools }, signal);
        },
      };
    },
  };
});

const { GET: connect } = await import("@/app/api/integrations/[provider]/connect/route");
const { GET: callback } = await import("@/app/api/integrations/[provider]/callback/route");
const { chatRequestSchema, prepareChatTurn } = await import("@/modules/conversations/server/chat-service");
const { decidePluginActionAction } = await import("@/modules/integrations/server/chat-actions");
const { myPendingPluginActions } = await import("@/modules/integrations/server/queries");
const { simulatedActivity } = await import("@/modules/integrations/server/simulated");
const { startRunAction, saveAgentAutonomyAction } = await import("@/modules/agents/server/actions");
const { getAgent } = await import("@/modules/agents/server/queries");
const { agentRunOf } = await import("@/modules/agents/run-report");

let owner: TestUser, alice: TestUser, bob: TestUser, eve: TestUser, pat: TestUser;
let company: string, eveCompany: string;
let relances: string, annonces: string;

const AUTOMATIC = { modes: ["automatic" as const, "documents" as const], blur: [], unblur: [] };

const ctxOf = (user: TestUser, role: "owner" | "member" = "member", companyId = company) =>
  ({ user: { id: user.id, email: user.email }, active: { companyId, companyName: "Atlas", role, adminScopes: [] }, profile: { fullName: null } }) as unknown as MemberContext;

function as(user: TestUser, role: "owner" | "member" = "member", companyId = company) {
  state.member = ctxOf(user, role, companyId) as unknown as Record<string, unknown>;
  state.client = user.client;
}

const params = (provider: string) => ({ params: Promise.resolve({ provider }) }) as never;

async function connectSimulated(user: TestUser, role: "owner" | "member", query: string) {
  as(user, role);
  const start = await connect(new Request(`https://app.test/api/integrations/simulated/connect?${query}`), params("simulated"));
  const back = await callback(new Request(new URL(start.headers.get("location")!).toString()), params("simulated"));
  expect(new URL(back.headers.get("location")!).search).toBe("?connected=simulated");
}

const tool = (name: string, department: string, tools: string[]) => ({
  name,
  description: "",
  department,
  instructions: `${name} : traite la demande avec les applis connectées.`,
  input_fields: [{ key: "demande", label: "Demande", type: "textarea", required: true }],
  allowed_models: [],
  default_model: null,
  tools,
  memory_scope: "none",
  output_format: "text",
});

/** A conversation of this app, as the person (the database's guard checks the level they ask for). */
async function runConversation(user: TestUser, agentId: string, extra: Record<string, unknown> = {}) {
  return user.client
    .from("conversations")
    .insert({ company_id: company, agent_id: agentId, model_choice: "gpt-6-luna", ...extra })
    .select("id")
    .single();
}

async function turn(user: TestUser, conversationId: string, content: string, role: "owner" | "member" = "member"): Promise<ChatStreamEvent[]> {
  as(user, role);
  const prepared = await prepareChatTurn(ctxOf(user, role), chatRequestSchema.parse({ conversationId, message: { content, attachmentIds: [] }, hide: AUTOMATIC }));
  if (!prepared.ok) throw new Error(`refused: ${prepared.error}`);
  const events: ChatStreamEvent[] = [];
  for await (const event of prepared.run()) events.push(event);
  await prepared.afterwards?.();
  return events;
}
const doneOf = (events: ChatStreamEvent[]) => events.find((e): e is Extract<ChatStreamEvent, { type: "done" }> => e.type === "done");
async function storedRun(conversationId: string) {
  const [row] = await sql<{ context_meta: unknown; status: string; error_code: string | null }>(
    "select context_meta, status, error_code from public.messages where conversation_id = $1 and author_type = 'assistant' order by seq desc limit 1",
    [conversationId],
  );
  return { report: agentRunOf(row.context_meta), status: row.status, errorCode: row.error_code };
}
const actionsOf = (conversationId: string) => sql<{ status: string; capability: string }>("select status, capability from public.chat_plugin_actions where conversation_id = $1 order by created_at", [conversationId]);

beforeAll(async () => {
  [owner, alice, bob, eve, pat] = await Promise.all([createUser("ae-owner", "Owner"), createUser("ae-alice", "Alice"), createUser("ae-bob", "Bob"), createUser("ae-eve", "Eve"), createUser("ae-pat", "Pat")]);
  company = await createCompany(owner, "Atlas Agents");
  eveCompany = await createCompany(eve, "Ailleurs Agents");
  for (const u of [alice, bob]) await addMember(owner, company, u);
  await makePlatformAdmin(pat);
  await connectSimulated(alice, "member", "scope=personal&apps=sim_mail,sim_files,sim_chat");
  await connectSimulated(owner, "owner", "scope=company&apps=sim_mail,sim_files,sim_chat");
  const save = async (t: ReturnType<typeof tool>) => {
    const { data, error } = await owner.client.rpc("save_tool", { p_company: company, p_id: null as unknown as string, p_tool: t, p_visibility: "company" });
    if (error || !data) throw error ?? new Error("save_tool");
    return data;
  };
  relances = await save(tool("Relances", "sales", ["apps.email", "apps.messages", "apps.files"]));
  annonces = await save(tool("Annonces", "marketing", ["apps.messages", "apps.files"]));
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("who sets the level", () => {
  it("each app has a default and a ceiling: a team tool that may write starts at Execute with approval", async () => {
    const rows = await sql<{ id: string; autonomy: string }>("select id, autonomy from public.agents where id = any($1)", [[relances, annonces]]);
    expect(Object.fromEntries(rows.map((r) => [r.id, r.autonomy]))).toEqual({ [relances]: "execute_with_approval", [annonces]: "execute_with_approval" });
    as(alice);
    const seen = await getAgent(ctxOf(alice), relances);
    expect(seen?.autonomy).toMatchObject({ defaultLevel: "execute_with_approval", cap: "execute_with_approval", max: "execute_with_approval" });
    expect(seen?.appTools).toEqual(["apps.email", "apps.messages", "apps.files"]);
  });

  it("the company sets the maximum per role (agents scope), never above the app's ceiling", async () => {
    as(alice);
    expect(await saveAgentAutonomyAction({ agentId: annonces, levels: { member: "execute" } })).toEqual({ ok: false, error: "forbidden" });
    as(owner, "owner");
    expect(await saveAgentAutonomyAction({ agentId: relances, levels: { owner: "execute" } })).toEqual({ ok: false, error: "autonomy_above_cap" });
    expect(await saveAgentAutonomyAction({ agentId: annonces, levels: { owner: "execute", member: "draft" } })).toEqual({ ok: true });
    const [settings] = await sql<{ autonomy: Record<string, string> }>("select autonomy from public.company_agent_settings where company_id = $1 and agent_id = $2", [company, annonces]);
    expect(settings.autonomy).toEqual({ owner: "execute", member: "draft" });
    const [logged] = await sql<{ metadata: unknown }>("select metadata from public.audit_log where company_id = $1 and action = 'agent.autonomy_updated' order by created_at desc limit 1", [company]);
    expect(logged.metadata).toEqual({ levels: { owner: "execute", member: "draft" } });
    as(alice);
    expect((await getAgent(ctxOf(alice), annonces))?.autonomy.max).toBe("draft");
    as(owner, "owner");
    expect((await getAgent(ctxOf(owner, "owner"), annonces))?.autonomy.max).toBe("execute");
  });

  it("a person cannot raise a level: not through the form, not through the database, not on a turn", async () => {
    as(alice);
    expect(await startRunAction({ agentId: annonces, values: { demande: "Bonjour" }, autonomy: "execute_with_approval" })).toEqual({ ok: false, error: "autonomy_too_high" });
    expect((await runConversation(alice, annonces, { agent_autonomy: "execute" })).error?.message).toBe("autonomy_too_high");
    // Lowering is fine; raising an existing run again is refused by the database.
    const lowered = await startRunAction({ agentId: annonces, values: { demande: "Bonjour" }, autonomy: "observe" });
    expect(lowered.ok).toBe(true);
    const id = lowered.ok ? lowered.data!.conversationId : "";
    const [row] = await sql<{ agent_autonomy: string | null }>("select agent_autonomy from public.conversations where id = $1", [id]);
    expect(row.agent_autonomy).toBe("observe");
    expect((await alice.client.from("conversations").update({ agent_autonomy: "execute_with_approval" }).eq("id", id)).error?.message).toBe("autonomy_too_high");
    expect((await alice.client.from("conversations").update({ agent_autonomy: "recommend" }).eq("id", id)).error).toBeNull();
    // A higher value written behind our back (here by our server's rights) still runs at her maximum.
    await sql("update public.conversations set agent_autonomy = 'execute' where id = $1", [id]);
    state.requests = [];
    await turn(alice, id, "Fais le point sur les fichiers [[plugin:sim_files.search]]");
    expect(state.requests.at(-1)!.system).toContain("Autonomy level: Draft.");
    expect((await storedRun(id)).report?.level).toBe("draft");
  });
});

describe("what a level lets a run do", () => {
  const post = (text: string) => `Publie l'annonce [[plugin:sim_chat.post {"channel":"C-general","text":"${text}"}]]`;

  it("at Draft a write is never executed: not offered, refused when asked, nothing stored, nothing sent", async () => {
    const { data } = await runConversation(alice, annonces);
    const sent = simulatedActivity().outbox.length;
    state.requests = [];
    state.results = [];
    const events = await turn(alice, data!.id, post("Lancement vendredi"));
    const request = state.requests.at(-1)!;
    expect(request.tools).toEqual(["use_app"]);
    expect(request.last).toContain("- sim_files.search · ");
    expect(request.last).not.toMatch(/^- sim_chat\.post · /m);
    // Mail is not among this app's tools: never offered, even though Alice has a mailbox connected.
    expect(request.last).not.toMatch(/^- sim_mail\./m);
    expect(state.results.at(-1)).toMatch(/^Not allowed: this app runs at a level that never writes/);
    expect(simulatedActivity().outbox.length).toBe(sent);
    expect(await actionsOf(data!.id)).toEqual([]);
    const done = doneOf(events)!;
    expect(done.pluginActions ?? []).toEqual([]);
    expect(done.agentRun).toMatchObject({ level: "draft", stopped: null, calls: [{ capability: "sim_chat.post", kind: "write", outcome: "refused_level" }] });
    expect((await storedRun(data!.id)).report?.calls[0].outcome).toBe("refused_level");
  });

  it("at Execute with approval a write becomes a card (in the conversation and in Aujourd'hui) and runs only once confirmed (scenario H)", async () => {
    // "Relances" for a member: its default, Execute with approval; Alice drafts a reply and the app proposes to send it.
    const { data } = await runConversation(alice, relances);
    const sent = simulatedActivity().outbox.length;
    state.results = [];
    const events = await turn(alice, data!.id, 'Réponds à Jeanne et envoie-le [[plugin:sim_mail.send {"to":["jeanne.martin@example.com"],"subject":"Devis","body":"Bonjour Jeanne, voici le devis validé."}]]');
    const done = doneOf(events)!;
    const [card] = done.pluginActions ?? [];
    expect(card).toMatchObject({ status: "pending", capability: "sim_mail.send", sensitivity: "external_message" });
    expect(state.results.at(-1)).toMatch(/^Proposed, NOT sent/);
    expect(done.agentRun).toMatchObject({ level: "execute_with_approval", calls: [{ capability: "sim_mail.send", outcome: "proposed" }] });
    expect(simulatedActivity().outbox.length).toBe(sent);
    // Where approvals already appear: the home's "Aujourd'hui" lists it for Alice (her own session).
    as(alice);
    expect((await myPendingPluginActions(ctxOf(alice))).map((a) => a.id)).toContain(card.id);
    // Bob cannot decide it; Alice confirms: sent once.
    as(bob);
    expect(await decidePluginActionAction({ actionId: card.id, decision: "confirm" })).toEqual({ ok: false, error: "not_found" });
    as(alice);
    expect(await decidePluginActionAction({ actionId: card.id, decision: "confirm" })).toMatchObject({ ok: true, data: { changed: true, action: { status: "done" } } });
    expect(simulatedActivity().outbox.length).toBe(sent + 1);
    expect(simulatedActivity().outbox.at(-1)).toMatchObject({ capability: "sim_mail.send", input: { to: ["jeanne.martin@example.com"] } });
  });

  it("at Execute a post in the company's channel runs at once, through the same door, and shows as done", async () => {
    const { data } = await runConversation(owner, annonces);
    const sent = simulatedActivity().outbox.length;
    state.results = [];
    const done = doneOf(await turn(owner, data!.id, post("Nouveau catalogue en ligne"), "owner"))!;
    expect(state.results.at(-1)).toMatch(/^Done through /);
    expect(simulatedActivity().outbox.length).toBe(sent + 1);
    expect(done.pluginActions?.[0]).toMatchObject({ status: "done", capability: "sim_chat.post" });
    expect(await actionsOf(data!.id)).toEqual([{ status: "done", capability: "sim_chat.post" }]);
    expect(done.agentRun).toMatchObject({ level: "execute", calls: [{ capability: "sim_chat.post", outcome: "done" }] });
    const [used] = await sql<{ metadata: Record<string, unknown> }>("select metadata from public.audit_log where company_id = $1 and action = 'integration.used' order by created_at desc limit 1", [company]);
    expect(used.metadata).toEqual({ provider: "simulated", capability: "sim_chat.post" });
  });
});

describe("limits of a run (scenario L)", () => {
  it("a loop of app calls stops at its call limit, said in the run's report; what was read is delimited as data", async () => {
    const { data } = await runConversation(alice, annonces);
    state.results = [];
    const events = await turn(alice, data!.id, `Cherche partout ${"[[plugin:sim_files.search]] ".repeat(9)}`);
    const run = doneOf(events)!.agentRun!;
    expect(run.stopped).toBe("steps");
    expect(run.calls.filter((c) => c.outcome === "read")).toHaveLength(run.maxCalls);
    expect(run.calls.at(-1)).toMatchObject({ outcome: "limit" });
    expect(state.results[0]).toMatch(/^<data source="app" app="Test files" capability="sim_files.search">/);
    expect(state.results.at(-1)).toMatch(/^Limit of app calls/);
  });

  it("the budget stops a run before the step that would go past it; what was done is kept and charged", async () => {
    const [before] = await sql<{ agent_run_credits: string }>("select agent_run_credits from public.platform_settings where id");
    const credits = async (conversationId: string) =>
      Number((await sql<{ credits: string }>("select coalesce(sum(credits), 0) as credits from public.usage_events where conversation_id = $1", [conversationId]))[0].credits);
    try {
      // One app call and its answer, measured on the most expensive model (two steps: the call, then the answer).
      await sql("update public.platform_settings set agent_run_credits = 1000 where id");
      const { data: probe } = await runConversation(alice, annonces, { model_choice: "gpt-6-astra" });
      await turn(alice, probe!.id, "Cherche [[plugin:sim_files.search]]");
      const twoSteps = await credits(probe!.id);
      expect(twoSteps).toBeGreaterThan(0);
      // A budget a bit above those two steps: the first steps fit, a loop of six calls cannot.
      const budget = Math.ceil(twoSteps * 1.3 * 100) / 100;
      await sql("update public.platform_settings set agent_run_credits = $1 where id", [budget]);
      const { data } = await runConversation(alice, annonces, { model_choice: "gpt-6-astra" });
      const events = await turn(alice, data!.id, `Cherche ${"[[plugin:sim_files.search]] ".repeat(6)}`);
      const done = doneOf(events)!;
      expect(done.agentRun).toMatchObject({ stopped: "budget", budget });
      expect(done.agentRun!.calls.length).toBeGreaterThan(0);
      expect(done.agentRun!.calls.length).toBeLessThan(6);
      expect(done.agentRun!.credits).toBeLessThanOrEqual(budget);
      expect(events.at(-1)).toEqual({ type: "error", code: "budget_exceeded", retryable: false });
      expect(await storedRun(data!.id)).toMatchObject({ status: "error", errorCode: "budget_exceeded", report: { stopped: "budget" } });
      // Charged for what ran, never past the budget.
      const used = await credits(data!.id);
      expect(used).toBeGreaterThan(0);
      expect(used).toBeLessThanOrEqual(budget);
      // A budget too small for even the first step: nothing is sent, nothing charged, and the run says why.
      await sql("update public.platform_settings set agent_run_credits = 0.01 where id");
      const { data: tiny } = await runConversation(alice, annonces, { model_choice: "gpt-6-astra" });
      const refused = await turn(alice, tiny!.id, "Cherche [[plugin:sim_files.search]]");
      expect(refused.at(-1)).toEqual({ type: "error", code: "budget_exceeded", retryable: false });
      expect(await credits(tiny!.id)).toBe(0);
      expect((await storedRun(tiny!.id)).report).toMatchObject({ stopped: "budget", calls: [] });
    } finally {
      await sql("update public.platform_settings set agent_run_credits = $1 where id", [before.agent_run_credits]);
    }
  });
});

describe("rights", () => {
  it("in a group, nobody's own connection is used; the company's shared ones are", async () => {
    const { data } = await runConversation(alice, relances);
    as(alice);
    expect((await alice.client.rpc("add_conversation_participants", { p_conversation: data!.id, p_users: [bob.id] })).error).toBeNull();
    state.requests = [];
    state.results = [];
    const done = doneOf(await turn(alice, data!.id, "@IA fais le point [[plugin:sim_mail.search]] [[plugin:sim_files.search]]"))!;
    expect(state.requests.at(-1)!.last).not.toContain("- sim_mail.search · ");
    expect(state.results[0]).toMatch(/is not available to this person here/);
    expect(done.agentRun!.calls.map((c) => c.outcome)).toEqual(["unavailable", "read"]);
    expect(done.pluginSources?.[0]).toMatchObject({ app: "sim_files", account: "test@cendr.local" });
  });

  it("another company sets nothing, sees nothing and cannot run these apps", async () => {
    as(eve, "owner", eveCompany);
    expect(await saveAgentAutonomyAction({ agentId: annonces, levels: { member: "execute" } })).toEqual({ ok: false, error: "not_found" });
    expect((await eve.client.rpc("admin_set_agent_autonomy", { p_company: company, p_agent: annonces, p_levels: {} })).error?.message).toBe("forbidden");
    expect((await eve.client.from("company_agent_settings").select("agent_id").eq("company_id", company)).data).toEqual([]);
    expect((await eve.client.from("agents").select("id").in("id", [relances, annonces])).data).toEqual([]);
    expect((await eve.client.from("conversations").insert({ company_id: eveCompany, agent_id: annonces }).select("id")).error).not.toBeNull();
    expect(await getAgent(ctxOf(eve, "owner", eveCompany), annonces)).toBeNull();
  });

  it("our team (platform admin) reads nothing: no levels, no runs, no reports, no cards", async () => {
    expect((await pat.client.from("company_agent_settings").select("agent_id")).data).toEqual([]);
    expect((await pat.client.from("conversations").select("id, agent_autonomy").eq("company_id", company)).data).toEqual([]);
    expect((await pat.client.from("messages").select("id, context_meta").limit(5)).data ?? []).toEqual([]);
    expect((await pat.client.from("chat_plugin_actions").select("id")).data).toEqual([]);
    expect((await pat.client.rpc("admin_set_agent_autonomy", { p_company: company, p_agent: annonces, p_levels: {} })).error?.message).toBe("forbidden");
  });
});

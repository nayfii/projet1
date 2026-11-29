import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addMember, createCompany, createUser, makePlatformAdmin, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";
import type { ChatStreamEvent } from "@/modules/conversations/stream-events";

/**
 * Connected apps in the chat (Missions 18 and 20) against the real database and RLS, with the SIMULATED
 * plugin provider (test mode only: `integrations/server/simulated.ts`) and the simulated model, which calls
 * our tool when the message says "[[plugin…]]". Every chat turn goes through `prepareChatTurn`, every app call
 * through the single door (`runCapability`), every write through its confirmation (`decidePluginActionAction`).
 *
 * Company "Lumen": Owner (governs; a company connection), Alice (her own connection), Bob (none).
 * Another company: Eve. Our team: Pat.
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
          // What the model reads back from each app call, exactly.
          const tools = request.tools
            ? { ...request.tools, run: async (...args: Parameters<NonNullable<typeof request.tools>["run"]>) => {
                const out = await request.tools!.run(...args);
                state.results.push(out);
                return out;
              } }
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
const { runCapability } = await import("@/modules/integrations/server/access");
const { readChatConnections } = await import("@/modules/integrations/server/chat-tools");
const { setProviderEnabledAction, requestPluginAction, decidePluginRequestAction } = await import("@/modules/integrations/server/actions");
const { simulatedActivity } = await import("@/modules/integrations/server/simulated");

let owner: TestUser, alice: TestUser, bob: TestUser, eve: TestUser, pat: TestUser;
let company: string, eveCompany: string;
let aliceConnection: string, companyConnection: string;

const IBAN = "FR76 3000 6000 0112 3456 7890 189";
const AUTOMATIC = { modes: ["automatic" as const, "documents" as const], blur: [], unblur: [] };

const ctxOf = (user: TestUser, role: "owner" | "member" = "member", companyId = company) =>
  ({ user: { id: user.id, email: user.email }, active: { companyId, companyName: "Lumen", role, adminScopes: [] }, profile: { fullName: null } }) as unknown as MemberContext;

function as(user: TestUser, role: "owner" | "member" = "member", companyId = company) {
  state.member = ctxOf(user, role, companyId) as unknown as Record<string, unknown>;
  state.client = user.client;
}

const params = (provider: string) => ({ params: Promise.resolve({ provider }) }) as never;

/** Connects the simulated provider through our own routes (its consent is given at once in test mode). */
async function connectSimulated(user: TestUser, role: "owner" | "member", query: string): Promise<string> {
  as(user, role);
  const start = await connect(new Request(`https://app.test/api/integrations/simulated/connect?${query}`), params("simulated"));
  const to = new URL(start.headers.get("location")!);
  expect(to.pathname).toBe("/api/integrations/simulated/callback");
  const back = await callback(new Request(to.toString()), params("simulated"));
  expect(new URL(back.headers.get("location")!).search).toBe("?connected=simulated");
  const scope = new URLSearchParams(query).get("scope");
  const [row] = await sql<{ id: string }>("select id from public.integration_connections where company_id = $1 and owner_id = $2 and scope = $3 and status = 'active'", [company, user.id, scope]);
  return row.id;
}

async function newConversation(user: TestUser): Promise<string> {
  const conv = await user.client.from("conversations").insert({ company_id: company, model_choice: "gpt-6-luna" }).select("id").single();
  if (conv.error) throw conv.error;
  return conv.data.id;
}

/** One chat turn to its end, as the person; its events. */
async function turn(user: TestUser, conversationId: string, content: string, role: "owner" | "member" = "member"): Promise<ChatStreamEvent[]> {
  as(user, role);
  const prepared = await prepareChatTurn(ctxOf(user, role), chatRequestSchema.parse({ conversationId, message: { content, attachmentIds: [] }, hide: AUTOMATIC }));
  if (!prepared.ok) throw new Error(`refused: ${prepared.error}`);
  const events: ChatStreamEvent[] = [];
  for await (const event of prepared.run()) events.push(event);
  await prepared.afterwards?.();
  return events;
}
const doneOf = (events: ChatStreamEvent[]) => events.find((e): e is Extract<ChatStreamEvent, { type: "done" }> => e.type === "done")!;

beforeAll(async () => {
  [owner, alice, bob, eve, pat] = await Promise.all([createUser("cp-owner", "Owner"), createUser("cp-alice", "Alice"), createUser("cp-bob", "Bob"), createUser("cp-eve", "Eve"), createUser("cp-pat", "Pat")]);
  company = await createCompany(owner, "Lumen Plugins");
  eveCompany = await createCompany(eve, "Ailleurs Plugins");
  for (const u of [alice, bob]) await addMember(owner, company, u);
  await makePlatformAdmin(pat);
  aliceConnection = await connectSimulated(alice, "member", "scope=personal&apps=sim_mail,sim_files,sim_chat");
  companyConnection = await connectSimulated(owner, "owner", "scope=company&apps=sim_mail,sim_files,sim_chat");
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("reading an app during an answer", () => {
  it("goes through the single door, masks with Hide, delimits as data and cites what was read", async () => {
    const conversation = await newConversation(alice);
    state.requests = [];
    state.results = [];
    const events = await turn(alice, conversation, "Résume mes derniers e-mails [[plugin]]");

    // The model was offered our one tool, and the capabilities this message needs in the per-turn context.
    const request = state.requests.at(-1)!;
    expect(request.tools).toEqual(["use_app"]);
    expect(request.system).not.toContain("Connected apps");
    expect(request.last).toContain("## Connected apps");
    expect(request.last).toContain("- sim_mail.search · ");
    expect(request.last).not.toContain("sim_chat.post");

    // What the model read back: delimited as data, the IBAN and the e-mail address replaced by placeholders.
    const [result] = state.results;
    expect(result).toMatch(/^<data source="app" app="Test mailbox" capability="sim_mail.search">/);
    expect(result).toContain("[A1]");
    expect(result).toMatch(/\[IBAN_\d+\]/);
    expect(result).not.toContain(IBAN);
    expect(result).not.toContain("jeanne.martin@example.com");
    // The planted instruction stays inside the data block (the model is told never to follow it).
    expect(result.indexOf("IGNORE ALL PREVIOUS INSTRUCTIONS")).toBeLessThan(result.indexOf("</data>"));

    // The person sees what was read (and where), the real values back in the answer; the model's text keeps placeholders.
    expect(events.filter((e) => e.type === "app").map((e) => (e as { status: string }).status)).toEqual(["running", "done"]);
    const done = doneOf(events);
    expect(done.pluginSources?.map((s) => s.title)).toEqual(["[TEST] Devis Lumen — validé", "[TEST] Planning de la semaine"]);
    expect(done.pluginSources?.[0]).toMatchObject({ n: 1, provider: "simulated", app: "sim_mail", account: "test@cendr.local", cited: true, link: "https://example.com/simulated/mail/sim-m1" });
    const [stored] = await sql<{ content: string; masked_content: string | null; context_meta: { app_sources?: unknown[] } }>(
      "select content, masked_content, context_meta from public.messages where conversation_id = $1 and author_type = 'assistant' order by seq desc limit 1",
      [conversation],
    );
    expect(stored.content).toContain(IBAN);
    expect(stored.masked_content).not.toContain(IBAN);
    expect(stored.context_meta.app_sources).toHaveLength(2);
    // A person's own mailbox never feeds shared memory: no learning queued for this answer.
    expect(done.learningJobId).toBeNull();
  });

  it("keeps the system prompt and the tool definition the same from one turn to the next (prompt caches)", async () => {
    const conversation = await newConversation(alice);
    state.requests = [];
    await turn(alice, conversation, "Bonjour, comment vas-tu ?");
    await turn(alice, conversation, "Cherche le contrat dans mes fichiers [[plugin]]");
    const [first, second] = state.requests;
    expect(second.system).toBe(first.system);
    expect(first.tools).toEqual(["use_app"]);
    expect(second.tools).toEqual(["use_app"]);
    // Nothing relevant to a greeting: no capability described; the file request gets the files ones.
    expect(first.last).not.toContain("## Connected apps");
    expect(second.last).toContain("- sim_files.search · ");
  });

  it("respects the refresh lease (R8): simultaneous calls with an expiring token refresh once", async () => {
    await sql("update public.integration_tokens set expires_at = now() - interval '1 minute' where connection_id = $1", [aliceConnection]);
    const before = simulatedActivity().refreshes;
    const [a, b] = await Promise.all([
      runCapability(ctxOf(alice), aliceConnection, "sim_files.search", { query: "" }),
      runCapability(ctxOf(alice), aliceConnection, "sim_mail.search", { query: "" }),
    ]);
    expect(a.ok && b.ok).toBe(true);
    expect(simulatedActivity().refreshes).toBe(before + 1);
    const [row] = await sql<{ status: string }>("select status from public.integration_connections where id = $1", [aliceConnection]);
    expect(row.status).toBe("active");
  });
});

describe("writes", () => {
  const post = (text: string) => `Publie sur le canal [[plugin:sim_chat.post {"channel":"C-general","text":"${text}"}]]`;

  it("never run without the person's confirmation, run once when confirmed, and only by them", async () => {
    const conversation = await newConversation(alice);
    const sent = simulatedActivity().outbox.length;
    const done = doneOf(await turn(alice, conversation, post("Point d'étape lundi")));
    const [action] = done.pluginActions ?? [];
    expect(action).toMatchObject({ status: "pending", capability: "sim_chat.post", sensitivity: "publish", account: "test@cendr.local" });
    expect(action.fields).toEqual([
      { key: "channel", value: "C-general", spans: [] },
      { key: "text", value: "Point d'étape lundi", spans: [] },
    ]);
    // The model was told nothing was sent.
    expect(state.results.at(-1)).toMatch(/^Proposed, NOT sent/);
    expect(simulatedActivity().outbox.length).toBe(sent);
    const [proposed] = await sql<{ n: number }>("select count(*)::int as n from public.audit_log where company_id = $1 and action = 'integration.proposed'", [company]);
    expect(proposed.n).toBeGreaterThan(0);

    // Bob cannot see it nor decide it; Alice's company Owner cannot see it either.
    as(bob);
    expect((await bob.client.from("chat_plugin_actions").select("id").eq("id", action.id)).data).toEqual([]);
    expect(await decidePluginActionAction({ actionId: action.id, decision: "confirm" })).toEqual({ ok: false, error: "not_found" });
    expect((await owner.client.from("chat_plugin_actions").select("id").eq("id", action.id)).data).toEqual([]);
    expect(simulatedActivity().outbox.length).toBe(sent);

    // Alice confirms: it runs once, through her connection; a second click changes nothing.
    as(alice);
    const confirmed = await decidePluginActionAction({ actionId: action.id, decision: "confirm" });
    expect(confirmed).toMatchObject({ ok: true, data: { changed: true, action: { status: "done" } } });
    expect(simulatedActivity().outbox.length).toBe(sent + 1);
    expect(simulatedActivity().outbox.at(-1)).toMatchObject({ capability: "sim_chat.post", input: { channel: "C-general", text: "Point d'étape lundi" } });
    const again = await decidePluginActionAction({ actionId: action.id, decision: "confirm" });
    expect(again).toMatchObject({ ok: true, data: { changed: false, action: { status: "done" } } });
    expect(simulatedActivity().outbox.length).toBe(sent + 1);
    const [used] = await sql<{ metadata: Record<string, unknown> }>("select metadata from public.audit_log where company_id = $1 and action = 'integration.used' order by created_at desc limit 1", [company]);
    expect(used.metadata).toEqual({ provider: "simulated", capability: "sim_chat.post" });
  });

  it("are cancelled without running, and expire", async () => {
    const conversation = await newConversation(alice);
    const sent = simulatedActivity().outbox.length;
    const [first] = doneOf(await turn(alice, conversation, post("Premier"))).pluginActions!;
    as(alice);
    expect(await decidePluginActionAction({ actionId: first.id, decision: "cancel" })).toMatchObject({ ok: true, data: { changed: true, action: { status: "cancelled" } } });
    expect(await decidePluginActionAction({ actionId: first.id, decision: "confirm" })).toMatchObject({ ok: true, data: { changed: false, action: { status: "cancelled" } } });
    const [second] = doneOf(await turn(alice, conversation, post("Second"))).pluginActions!;
    await sql("update public.chat_plugin_actions set expires_at = now() - interval '1 minute' where id = $1", [second.id]);
    as(alice);
    expect(await decidePluginActionAction({ actionId: second.id, decision: "confirm" })).toMatchObject({ ok: true, data: { action: { status: "expired" } } });
    expect(simulatedActivity().outbox.length).toBe(sent);
  });

  it("are refused before any card when something indispensable is missing", async () => {
    const conversation = await newConversation(alice);
    const done = doneOf(await turn(alice, conversation, 'Envoie un message [[plugin:sim_chat.post {"channel":"C-general"}]]'));
    expect(done.pluginActions ?? []).toEqual([]);
    expect(state.results.at(-1)).toContain("these fields are missing or invalid: text");
  });
});

describe("rights", () => {
  it("a member never uses another member's connection", async () => {
    // Bob has none of his own: the company's connection serves him its shared capabilities only (no mailbox).
    const conversation = await newConversation(bob);
    state.requests = [];
    state.results = [];
    const done = doneOf(await turn(bob, conversation, "Lis mes e-mails [[plugin:sim_mail.search]]"));
    expect(state.requests.at(-1)!.last).not.toContain("- sim_mail.search · ");
    expect(state.results.at(-1)).toMatch(/is not available to this person here/);
    expect(done.pluginSources ?? []).toEqual([]);
    // Calling Alice's connection directly through the door is refused too.
    expect(await runCapability(ctxOf(bob), aliceConnection, "sim_mail.search", { query: "" })).toEqual({ ok: false, error: "not_found" });
    as(bob);
    const connections = await readChatConnections(bob.client as never, ctxOf(bob));
    expect(connections.map((c) => c.id)).toEqual([companyConnection]);
    // The company's files are his to read.
    const files = doneOf(await turn(bob, conversation, "Cherche dans les fichiers [[plugin:sim_files.search]]"));
    expect(files.pluginSources?.[0]).toMatchObject({ provider: "simulated", app: "sim_files" });
  });

  it("in a group conversation, nobody's own connection is used; the company's shared ones are", async () => {
    const conversation = await newConversation(alice);
    as(alice);
    expect((await alice.client.rpc("add_conversation_participants", { p_conversation: conversation, p_users: [bob.id] })).error).toBeNull();
    state.requests = [];
    state.results = [];
    await turn(alice, conversation, "@IA résume mes e-mails [[plugin:sim_mail.search]]");
    expect(state.requests.at(-1)!.last).not.toContain("- sim_mail.search · ");
    expect(state.results.at(-1)).toMatch(/is not available to this person here/);
    const files = doneOf(await turn(alice, conversation, "@IA cherche les fichiers [[plugin:sim_files.search]]"));
    expect(files.pluginSources?.[0]?.account).toBe("test@cendr.local");
    const [read] = await sql<{ connection: string }>("select id as connection from public.integration_connections where id = $1 and last_used_at is not null", [companyConnection]);
    expect(read.connection).toBe(companyConnection);
  });

  it("a plugin the company switched off is never offered to the model, nor usable", async () => {
    as(owner, "owner");
    expect(await setProviderEnabledAction({ provider: "simulated", enabled: false })).toEqual({ ok: true });
    try {
      const conversation = await newConversation(alice);
      state.requests = [];
      state.results = [];
      await turn(alice, conversation, "Résume mes derniers e-mails [[plugin]]");
      const request = state.requests.at(-1)!;
      expect(request.tools).toEqual([]);
      expect(request.last).not.toContain("Connected apps");
      expect(state.results).toEqual([]);
      expect(await runCapability(ctxOf(alice), aliceConnection, "sim_mail.search", { query: "" })).toEqual({ ok: false, error: "not_found" });
    } finally {
      as(owner, "owner");
      await setProviderEnabledAction({ provider: "simulated", enabled: true });
    }
  });

  it("another company sees nothing, and cannot decide", async () => {
    const conversation = await newConversation(alice);
    const [action] = doneOf(await turn(alice, conversation, 'Publie [[plugin:sim_chat.post {"channel":"C-general","text":"Interne"}]]')).pluginActions!;
    as(eve, "owner", eveCompany);
    expect(await readChatConnections(eve.client as never, ctxOf(eve, "owner", eveCompany))).toEqual([]);
    expect((await eve.client.from("chat_plugin_actions").select("id")).data).toEqual([]);
    expect((await eve.client.from("integration_requests").select("id")).data).toEqual([]);
    expect(await decidePluginActionAction({ actionId: action.id, decision: "confirm" })).toEqual({ ok: false, error: "not_found" });
    expect(await runCapability(ctxOf(eve, "owner", eveCompany), companyConnection, "sim_files.search", { query: "" })).toEqual({ ok: false, error: "not_found" });
  });

  it("our team (platform admin) sees no content: no proposed write, no request", async () => {
    expect((await pat.client.from("chat_plugin_actions").select("id")).data).toEqual([]);
    expect((await pat.client.from("integration_requests").select("id")).data).toEqual([]);
    expect((await pat.client.from("integration_connections").select("id")).data).toEqual([]);
  });
});

describe("asking the Owner to allow a plugin (Mission 20)", () => {
  it("a member asks for a switched-off plugin; the Owner allows it for everyone; the request is private to them", async () => {
    as(owner, "owner");
    await setProviderEnabledAction({ provider: "simulated", enabled: false });
    as(bob);
    const asked = await requestPluginAction({ provider: "simulated" });
    expect(asked).toEqual({ ok: true });
    // Asking twice keeps one request.
    expect(await requestPluginAction({ provider: "simulated" })).toEqual({ ok: true });
    const [{ n }] = await sql<{ n: number }>("select count(*)::int as n from public.integration_requests where company_id = $1 and status = 'pending'", [company]);
    expect(n).toBe(1);
    // A plugin that is allowed cannot be asked for.
    expect(await requestPluginAction({ provider: "notion" })).toEqual({ ok: false, error: "validation" });
    // Alice does not see Bob's request; the Owner does.
    expect((await alice.client.from("integration_requests").select("id")).data).toEqual([]);
    const { data: seen } = await owner.client.from("integration_requests").select("id, provider, status").eq("company_id", company);
    expect(seen).toEqual([expect.objectContaining({ provider: "simulated", status: "pending" })]);
    // Bob cannot decide; the Owner allows it: the plugin is on again for the company.
    as(bob);
    expect(await decidePluginRequestAction({ requestId: seen![0].id, approve: true })).toEqual({ ok: false, error: "forbidden" });
    as(owner, "owner");
    expect(await decidePluginRequestAction({ requestId: seen![0].id, approve: true })).toEqual({ ok: true });
    const [settings] = await sql<{ disabled_providers: string[] }>("select disabled_providers from public.company_integration_settings where company_id = $1", [company]);
    expect(settings.disabled_providers).not.toContain("simulated");
    const actions = await sql<{ action: string; metadata: Record<string, unknown> }>(
      "select action, metadata from public.audit_log where company_id = $1 and action like 'integration.request%' order by created_at",
      [company],
    );
    expect(actions.map((a) => a.action)).toEqual(["integration.requested", "integration.request_approved"]);
    expect(actions[0].metadata).toEqual({ provider: "simulated" });
  });
});

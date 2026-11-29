import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addMember, createClientRecord, createCompany, createUser, makePlatformAdmin, serviceClient, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";
import type { ChatStreamEvent } from "@/modules/conversations/stream-events";
import type { ChatRequest } from "@/modules/providers/types";

/**
 * Missions 09 (Model Gateway) and 10 (routing and token optimisation), against the real local database with
 * real users and RLS and the simulated provider (every request recorded):
 * - failover: an outage before the first character makes another allowed model answer — Auto always, an
 *   explicit choice only if the company allows it — with a second `meta` event, the answer row and the
 *   timeline saying who stood in for whom, one usage row per attempt, never a provider a memory is kept away
 *   from, never outside an app's models;
 * - observed health: the database's counts per model (router and our console), the circuit in memory;
 * - prompt caching: the system prompt is the same from one turn to the next, this turn's passages and
 *   colleagues come with the message, Source Proof and Who Can Help work as before, cached tokens are recorded;
 * - the summary of a long conversation: computed after the answer, used by the next turn, deleted when a
 *   message it covers changes, never used for a newcomer to a group;
 * - an app's credit budget refuses what it cannot pay for.
 */

vi.stubEnv("AI_FAKE_PROVIDER", "true");
const state = vi.hoisted(() => ({
  member: null as null | Record<string, unknown>,
  client: null as unknown,
  calls: [] as { provider: string; request: ChatRequest }[],
  after: [] as Promise<unknown>[],
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => void state.after.push(Promise.resolve().then(task)),
}));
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
          state.calls.push({ provider: id, request });
          return provider.stream(request, signal);
        },
      };
    },
  };
});

const { POST: chat } = await import("@/app/api/chat/route");
const { getConversation } = await import("@/modules/conversations/server/queries");
const { indexEntry } = await import("@/modules/memory/server/indexer");
const { refreshModelHealth, resetModelHealth, modelHealth } = await import("@/modules/providers/server/health");
const { SUMMARY_TITLE } = await import("@/modules/conversations/context");
const { TURN_CONTEXT_TITLE } = await import("@/modules/conversations/system-prompt");
const { ensureBuiltinAgents } = await import("@/modules/agents/server/builtin-sync");

let owner: TestUser, nathalie: TestUser, pat: TestUser;
let company: string, atlas: string, atlasSpace: string, companySpace: string;

const ctxOf = (user: TestUser) =>
  ({ user: { id: user.id, email: user.email }, active: { companyId: company, companyName: "Gateway Co", role: "owner", adminScopes: [] }, profile: { fullName: user === owner ? "Owner" : "Nathalie Martin" } }) as unknown as MemberContext;
function as(user: TestUser) {
  state.member = ctxOf(user) as unknown as Record<string, unknown>;
  state.client = user.client;
}
const NO_HIDE = { modes: [] as never[], blur: [], unblur: [] };
const chatCalls = () => state.calls.filter((c) => !c.request.system.startsWith("Task:"));
const textOf = (request: ChatRequest) => request.messages.flatMap((m) => m.content).map((p) => (p.type === "text" ? p.text : "")).join("\n");

async function newConversation(clientId: string | null, modelChoice = "claude-sonnet-5-5", user = owner) {
  const { data, error } = await user.client.from("conversations").insert({ company_id: company, client_id: clientId, model_choice: modelChoice }).select("id").single();
  if (error) throw error;
  return data.id;
}

/** One turn through the real route, its deferred work included. */
async function post(user: TestUser, body: Record<string, unknown>): Promise<{ status: number; events: ChatStreamEvent[]; json: Record<string, unknown> | null }> {
  as(user);
  const response = await chat(new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({ hide: NO_HIDE, ...body }), headers: { "content-type": "application/json" } }));
  const text = response.body ? await response.text() : "";
  await Promise.all(state.after.splice(0));
  if (response.status !== 200) return { status: response.status, events: [], json: text ? JSON.parse(text) : null };
  return { status: 200, events: text.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as ChatStreamEvent), json: null };
}
const metas = (events: ChatStreamEvent[]) => events.filter((e): e is Extract<ChatStreamEvent, { type: "meta" }> => e.type === "meta");

async function setFallback(on: boolean) {
  const { error } = await owner.client.rpc("admin_set_ai_features", { p_company: company, p_model_fallback: on });
  if (error) throw error;
}

beforeAll(async () => {
  [owner, nathalie, pat] = await Promise.all([createUser("gw-owner", "Owner"), createUser("gw-nathalie", "Nathalie Martin"), createUser("gw-pat")]);
  company = await createCompany(owner, "Gateway Co");
  await addMember(owner, company, nathalie, "member", [], ["finance", "facturation"]);
  await makePlatformAdmin(pat);
  atlas = await createClientRecord(owner, company, "Atlas", "open");
  await ensureBuiltinAgents();
  [{ id: atlasSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [atlas]);
  [{ id: companySpace }] = await sql<{ id: string }>("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [company]);
  as(owner);
  for (const [space, title, content] of [
    [companySpace, "Remboursements", "Les frais sont remboursés sous 10 jours sur justificatif, avant le 5 du mois."],
    [atlasSpace, "Facturation Atlas", "Atlas est facturé à 30 jours fin de mois, acompte de 30 % au-delà de 20 000 €."],
  ] as const) {
    const { data, error } = await owner.client.from("memory_entries").insert({ space_id: space, title, content }).select("id").single();
    if (error) throw error;
    await indexEntry(owner.client as unknown as UserClient, ctxOf(owner), { id: data.id, title, content });
  }
});

beforeEach(() => {
  state.calls = [];
  resetModelHealth();
});

afterAll(async () => {
  // A success after the outages this file caused, so no other test sees these models as down.
  resetModelHealth();
  for (const choice of ["claude-sonnet-5-5", "gpt-6.1-sol", "gemini-flash"]) {
    await post(owner, { conversationId: await newConversation(null, choice), message: { content: "Bonjour", attachmentIds: [] } });
  }
});

describe("failover (Mission 09)", () => {
  it("an explicit choice is NOT replaced unless the company allows it: the outage is explained as before", async () => {
    await setFallback(false);
    const conversationId = await newConversation(null);
    const { events } = await post(owner, { conversationId, message: { content: "[[fail:unavailable@anthropic]] Bonjour", attachmentIds: [] } });
    expect(metas(events)).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ type: "error", code: "unavailable" });
    expect(chatCalls().map((c) => c.provider)).toEqual(["anthropic"]);
  });

  it("allowed: another provider answers; the answer, its usage rows and the timeline say who stood in", async () => {
    await setFallback(true);
    const conversationId = await newConversation(null);
    const { events } = await post(owner, { conversationId, message: { content: "[[fail:unavailable@anthropic]] Rédige un mot de bienvenue", attachmentIds: [] } });
    expect(events.at(-1)?.type).toBe("done");
    const [first, second] = metas(events);
    expect(first.model).toMatchObject({ id: "claude-sonnet-5-5", provider: "anthropic" });
    expect(second.assistantMessage.id).toBe(first.assistantMessage.id);
    expect(second.model.provider).not.toBe("anthropic");
    expect(second.model.fallbackFrom).toEqual({ provider: "anthropic", label: "Claude Sonnet 5.5" });
    // An explicit choice keeps no Auto reason: the note under the answer says what happened.
    expect(second.routing).toBeNull();
    expect(chatCalls().map((c) => c.provider)).toEqual(["anthropic", second.model.provider]);

    const id = first.assistantMessage.id;
    const [row] = await sql<{ provider: string; model_id: string; status: string; context_meta: { fallback_from?: Record<string, string> } }>(
      "select provider, model_id, status, context_meta from public.messages where id = $1",
      [id],
    );
    expect(row).toMatchObject({ provider: second.model.provider, model_id: second.model.id, status: "complete" });
    expect(row.context_meta.fallback_from).toMatchObject({ provider: "anthropic", model_id: "claude-sonnet-5-5", code: "unavailable" });
    const usage = await sql<{ model_id: string; status: string; error_code: string | null; credits: string }>("select model_id, status, error_code, credits from public.usage_events where message_id = $1 order by created_at", [id]);
    expect(usage.map((u) => [u.model_id, u.status, u.error_code])).toEqual([
      ["claude-sonnet-5-5", "error", "unavailable"],
      [second.model.id, "ok", null],
    ]);
    expect(Number(usage[0].credits)).toBe(0);

    as(owner);
    const shown = (await getConversation(conversationId))!.messages.find((m) => m.id === id)!;
    expect(shown.model).toMatchObject({ id: second.model.id, fallbackFrom: { provider: "anthropic", label: "Claude Sonnet 5.5" } });
  });

  it("Auto: always fails over, says it in its reason, and a second outage is passed too", async () => {
    await setFallback(false);
    const conversationId = await newConversation(null, "auto");
    const { events } = await post(owner, {
      conversationId,
      message: { content: "[[fail:unavailable@anthropic]] [[fail:unavailable@openai]] Rédige un court message de remerciement", attachmentIds: [] },
    });
    expect(events.at(-1)?.type).toBe("done");
    const last = metas(events).at(-1)!;
    expect(last.model.provider).toBe("google");
    expect(last.model.fallbackFrom).toBeDefined();
    // The reason stays Auto's own, for the model that really answered.
    expect(last.routing).toMatchObject({ mode: "auto", task: "writing" });
    expect(chatCalls().map((c) => c.provider).at(-1)).toBe("google");
  });

  it("never to a provider a memory given to the model is kept away from", async () => {
    await setFallback(true);
    await sql("update public.memory_spaces set blocked_providers = '{openai}' where id = $1", [atlasSpace]);
    try {
      const conversationId = await newConversation(atlas);
      const { events } = await post(owner, { conversationId, message: { content: "[[fail:unavailable@anthropic]] Quelles sont les conditions de facturation Atlas ?", attachmentIds: [] } });
      expect(events.at(-1)?.type).toBe("done");
      // Atlas's memory was given (Claude may read it), so the stand-in cannot be OpenAI.
      const done = events.at(-1) as Extract<ChatStreamEvent, { type: "done" }>;
      expect(done.memory?.used.some((u) => u.s === atlasSpace)).toBe(true);
      expect(metas(events).at(-1)!.model.provider).toBe("google");
      expect(chatCalls().map((c) => c.provider)).not.toContain("openai");
    } finally {
      await sql("update public.memory_spaces set blocked_providers = '{}' where id = $1", [atlasSpace]);
    }
  });

  it("an app keeps to its own models: no stand-in outside them", async () => {
    await setFallback(true);
    const { data: tool, error } = await owner.client.rpc("save_tool", {
      p_company: company,
      p_id: null as unknown as string,
      p_tool: { name: "Outil Claude", description: "Seulement Claude", department: "sales", input_fields: [], instructions: "Réponds.", allowed_models: ["claude-sonnet-5-5"], default_model: "claude-sonnet-5-5", tools: [], memory_scope: "none", output_format: "text" },
      p_visibility: "private",
    });
    if (error) throw error;
    const { data: conv } = await owner.client.from("conversations").insert({ company_id: company, model_choice: "claude-sonnet-5-5", agent_id: tool as unknown as string }).select("id").single();
    const { events } = await post(owner, { conversationId: conv!.id, message: { content: "[[fail:unavailable@anthropic]] Bonjour", attachmentIds: [] } });
    expect(events.at(-1)).toMatchObject({ type: "error", code: "unavailable" });
    expect(chatCalls().map((c) => c.provider)).toEqual(["anthropic"]);
  });

  it("a circuit opened by repeated outages makes Auto skip the model at once (no doomed call)", async () => {
    await setFallback(false);
    for (let i = 0; i < 3; i++) await post(owner, { conversationId: await newConversation(null), message: { content: "[[fail:unavailable@anthropic]] Bonjour", attachmentIds: [] } });
    expect(modelHealth().get("claude-sonnet-5-5")?.down).toBe(true);
    state.calls = [];
    const conversationId = await newConversation(null, "auto");
    const { events } = await post(owner, { conversationId, message: { content: "Rédige un mot d'accueil pour un nouveau client", attachmentIds: [] } });
    expect(events.at(-1)?.type).toBe("done");
    expect(chatCalls().map((c) => c.request.apiModelId)).not.toContain("claude-sonnet-5-5");
  });
});

describe("observed health (Mission 09)", () => {
  it("the database counts requests, outages and first characters per model; our console sees them, nobody else", async () => {
    const ghost = `m09-ghost-${Date.now()}`;
    await sql(
      `insert into public.usage_events (company_id, user_id, feature, provider, model_id, api_model_id, status, error_code, latency_ms, first_token_ms, input_tokens, output_tokens, credits, estimated_cost_usd, auto_routed, tokens_estimated, cached_input_tokens)
       select $1, $2, 'chat', 'openai', $3, $3, s, e, 900, ft, 100, 10, 0, 0, false, false, 40
       from (values ('ok', null, 300), ('ok', null, 500), ('error', 'unavailable', null), ('error', 'rate_limited', null), ('error', 'content_filtered', null)) v(s, e, ft)`,
      [company, owner.id, ghost],
    );
    const { data: snapshot, error } = await serviceClient().rpc("model_health_snapshot", { p_minutes: 15 });
    expect(error).toBeNull();
    const row = (snapshot as { model_id: string }[]).find((r) => r.model_id === ghost);
    expect(row).toMatchObject({ requests: 5, ok: 2, outages: 2, first_token_p50_ms: 400 });
    // Read in the background by the router's view.
    await refreshModelHealth();
    expect(modelHealth().get(ghost)).toMatchObject({ outageRate: 0.4, firstTokenMs: 400, down: false });

    // Only our server may read the snapshot; our console's per-model view is for platform admins.
    expect((await owner.client.rpc("model_health_snapshot", { p_minutes: 15 })).error).not.toBeNull();
    const { data: health } = await pat.client.rpc("platform_provider_health", { p_hours: 24 });
    const model = (health as { models: { model_id: string; outages: number; requests: number; cached_input_tokens: number }[] }).models.find((m) => m.model_id === ghost);
    expect(model).toMatchObject({ requests: 5, outages: 2, cached_input_tokens: 200 });
    expect((await owner.client.rpc("platform_provider_health", { p_hours: 24 })).error?.message).toBe("forbidden");
  });
});

describe("prompt caching (Mission 10, R7)", () => {
  it("the system prompt is the same at the next turn; passages and colleagues come with the message; Source Proof and Who Can Help as before", async () => {
    await setFallback(false);
    const conversationId = await newConversation(atlas);
    const one = await post(owner, { conversationId, message: { content: "Quelles sont les conditions de facturation Atlas ?", attachmentIds: [] } });
    const first = chatCalls().at(-1)!.request;
    const two = await post(owner, { conversationId, message: { content: "Et pour les remboursements de frais, qui peut m'aider sur la facturation ?", attachmentIds: [] } });
    const second = chatCalls().at(-1)!.request;

    expect(second.system).toBe(first.system);
    expect(first.cacheSystem).toBe(true);
    for (const request of [first, second]) {
      expect(request.system).not.toMatch(/^\[S\d+\] /m);
      expect(request.system).not.toContain("## Colleagues who can help");
      const last = request.messages.at(-1)!;
      const parts = last.content.map((p) => (p.type === "text" ? p.text : ""));
      expect(parts[0].startsWith(TURN_CONTEXT_TITLE)).toBe(true);
      expect(parts[0]).toMatch(/^\[S1\] /m);
      expect(parts[0]).toMatch(/^- Nathalie Martin: (finance, facturation|facturation, finance)$/m);
    }
    // The second request starts with everything the first one had before its new message (cacheable), marked.
    const firstHistory = first.messages.slice(0, -1);
    expect(second.messages.slice(0, firstHistory.length).map((m) => m.content)).toEqual(firstHistory.map((m) => m.content));
    expect(second.messages.at(-2)!.cacheMark).toBe(true);
    // The person's words: unchanged, last.
    expect((second.messages.at(-1)!.content.at(-1) as { text: string }).text).toBe("Et pour les remboursements de frais, qui peut m'aider sur la facturation ?");

    for (const turn of [one, two]) {
      const done = turn.events.at(-1) as Extract<ChatStreamEvent, { type: "done" }>;
      expect(done.type).toBe("done");
      expect(done.sources.length).toBeGreaterThan(0);
    }
    expect((two.events.at(-1) as Extract<ChatStreamEvent, { type: "done" }>).suggestedColleagues.map((c) => c.name)).toEqual(["Nathalie Martin"]);
    // The simulated provider imitates Anthropic's cache: the stable beginning is read from it on the second turn.
    const ids = metas([...one.events, ...two.events]).map((m) => m.assistantMessage.id);
    const usage = await sql<{ cached_input_tokens: number; input_tokens: number }>("select cached_input_tokens, input_tokens from public.usage_events where message_id = any($1) and feature = 'chat' order by created_at", [ids]);
    expect(usage[1].cached_input_tokens).toBeGreaterThan(1024);
    expect(usage[1].cached_input_tokens).toBeLessThan(usage[1].input_tokens);
  });
});

describe("summary of a long conversation (Mission 10)", () => {
  let conversationId: string;
  const seed = async (id: string, count: number) =>
    sql(
      `insert into public.messages (conversation_id, company_id, author_type, author_id, content, status, provider, model_id, model_label, created_at)
       select $1, $2, case when g % 2 = 1 then 'user' else 'assistant' end, case when g % 2 = 1 then $3::uuid else null end,
         case when g % 2 = 1 then 'Question ' || g || ' sur le lot ' || g else 'Réponse ' || g || ' : ' || repeat('Le lot avance, le budget tient, deux points restent ouverts. ', 8) end,
         'complete', case when g % 2 = 1 then null else 'anthropic'::public.ai_provider end, case when g % 2 = 1 then null else 'claude-sonnet-5-5' end,
         case when g % 2 = 1 then null else 'Claude Sonnet 5.5' end, now() - interval '2 days' + g * interval '1 second'
       from generate_series(1, $4::int) g`,
      [id, company, owner.id, count],
    );

  beforeAll(async () => {
    conversationId = await newConversation(null);
    // ≈ 330,000 characters: beyond what one answer's budget holds (60,000 tokens).
    await seed(conversationId, 1_200);
  });

  it("a turn past the budget answers at once, then summarises the older part in the background (light model, same provider)", async () => {
    const { events } = await post(owner, { conversationId, message: { content: "Où en est-on ?", attachmentIds: [] } });
    expect(events.at(-1)?.type).toBe("done");
    const meta = metas(events)[0];
    expect(meta.omittedMessages).toBeGreaterThan(0);
    const [summary] = await sql<{ from_seq: number; through_seq: number; message_count: number; content: string; model_id: string }>(
      "select from_seq, through_seq, message_count, content, model_id from public.conversation_summaries where conversation_id = $1",
      [conversationId],
    );
    expect(summary).toMatchObject({ from_seq: 1, model_id: "claude-haiku-5-5" });
    expect(summary.through_seq).toBeGreaterThan(50);
    expect(summary.content).toContain("[TEST] Résumé");
    const [usage] = await sql<{ provider: string; model_id: string; status: string }>("select provider, model_id, status from public.usage_events where conversation_id = $1 and feature = 'summary'", [conversationId]);
    expect(usage).toMatchObject({ provider: "anthropic", model_id: "claude-haiku-5-5", status: "ok" });
    // The summary call came after the answer's.
    const calls = state.calls.map((c) => (c.request.system.startsWith("Task: summarise a conversation.") ? "summary" : c.request.system.startsWith("Task:") ? "task" : "answer"));
    expect(calls.indexOf("answer")).toBeLessThan(calls.indexOf("summary"));
  });

  it("the next turn starts with the summary, then the messages after it; the note counts only the gap", async () => {
    const [{ through_seq: through }] = await sql<{ through_seq: number }>("select through_seq from public.conversation_summaries where conversation_id = $1", [conversationId]);
    await post(owner, { conversationId, message: { content: "Et ensuite ?", attachmentIds: [] } });
    const request = chatCalls().at(-1)!.request;
    const first = (request.messages[0].content[0] as { text: string }).text;
    expect(first.startsWith(SUMMARY_TITLE)).toBe(true);
    expect(first).toContain("[TEST] Résumé");
    // No message the summary covers is sent again in full.
    const text = textOf(request);
    expect(text).not.toContain(`Question ${through - 1} sur le lot`);
    expect(text).not.toMatch(new RegExp(`Réponse ${through} :`));
  });

  it("a covered message that changes deletes the summary (its text would be stale)", async () => {
    const [{ id }] = await sql<{ id: string }>("select id from public.messages where conversation_id = $1 and seq = 5", [conversationId]);
    await sql("update public.messages set content = 'Question corrigée' where id = $1", [id]);
    expect(await sql("select 1 from public.conversation_summaries where conversation_id = $1", [conversationId])).toHaveLength(0);
    // And a deleted one too, once made again.
    await post(owner, { conversationId, message: { content: "Résume la suite", attachmentIds: [] } });
    expect(await sql("select 1 from public.conversation_summaries where conversation_id = $1", [conversationId])).toHaveLength(1);
    await sql("delete from public.messages where conversation_id = $1 and seq = 7", [conversationId]);
    expect(await sql("select 1 from public.conversation_summaries where conversation_id = $1", [conversationId])).toHaveLength(0);
  });

  it("no participant can read or write a summary; a newcomer's turn never uses one made before their arrival", async () => {
    await post(owner, { conversationId, message: { content: "Point d'étape", attachmentIds: [] } });
    expect(await sql("select 1 from public.conversation_summaries where conversation_id = $1", [conversationId])).toHaveLength(1);
    expect((await owner.client.from("conversation_summaries").select("content").eq("conversation_id", conversationId)).data).toEqual([]);
    const forged = await owner.client.from("conversation_summaries").insert({ conversation_id: conversationId, company_id: company, from_seq: 1, through_seq: 2, message_count: 2, content: "faux" });
    expect(forged.error).not.toBeNull();
    expect((await owner.client.rpc("save_conversation_summary", { p_conversation: conversationId, p_from: 1, p_through: 2, p_count: 2, p_fingerprint: "x", p_content: "faux", p_model: "x" })).error).not.toBeNull();

    // Nathalie joins and sees only the latest messages: the group's shared history starts there.
    const [{ max }] = await sql<{ max: number }>("select max(seq) as max from public.messages where conversation_id = $1", [conversationId]);
    await sql("insert into public.conversation_participants (conversation_id, company_id, user_id, added_by, visible_from_seq) values ($1, $2, $3, $4, $5)", [conversationId, company, nathalie.id, owner.id, max - 3]);
    state.calls = [];
    await post(owner, { conversationId, message: { content: "@Claude un point pour Nathalie ?", attachmentIds: [] } });
    const request = chatCalls().at(-1)!.request;
    expect(textOf(request)).not.toContain(SUMMARY_TITLE);
    expect(textOf(request)).not.toContain("[TEST] Résumé");
  });
});

describe("credit budget of an app (Mission 10)", () => {
  it("an answer its budget cannot pay for is not sent, and says why", async () => {
    const { data: agent } = await owner.client.from("agents").select("id").eq("builtin_key", "email_responder").is("company_id", null).maybeSingle();
    expect(agent).not.toBeNull();
    const settings = (budget: string) => ({ enabled: true, enabled_roles: ["owner", "admin", "manager", "member"], instructions_addition: "", tone: "", default_model: "", memory_scope: "", credit_budget: budget });
    expect((await owner.client.rpc("admin_set_agent_settings", { p_company: company, p_agent: agent!.id, p_settings: settings("0.001") })).error).toBeNull();
    const { data: conv } = await owner.client.from("conversations").insert({ company_id: company, model_choice: "claude-sonnet-5-5", agent_id: agent!.id }).select("id").single();
    const { events } = await post(owner, { conversationId: conv!.id, message: { content: "Réponds à ce client qui demande un délai.", attachmentIds: [] } });
    expect(events.at(-1)).toMatchObject({ type: "error", code: "budget_exceeded", retryable: false });
    expect(chatCalls()).toHaveLength(0);
    const id = metas(events)[0].assistantMessage.id;
    expect(await sql("select status, error_code from public.messages where id = $1", [id])).toEqual([{ status: "error", error_code: "budget_exceeded" }]);
    expect(await sql("select 1 from public.usage_events where message_id = $1", [id])).toHaveLength(0);

    // A budget that fits: answered as usual.
    expect((await owner.client.rpc("admin_set_agent_settings", { p_company: company, p_agent: agent!.id, p_settings: settings("500") })).error).toBeNull();
    const ok = await post(owner, { conversationId: conv!.id, message: { content: "Réponds à ce client qui demande un délai.", attachmentIds: [] } });
    expect(ok.events.at(-1)?.type).toBe("done");
    // Out of range, refused by the database.
    expect((await owner.client.rpc("admin_set_agent_settings", { p_company: company, p_agent: agent!.id, p_settings: settings("-1") })).error?.message).toBe("validation");
  });
});

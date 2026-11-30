import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addMember, createClientRecord, createCompany, createUser, makePlatformAdmin, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";
import type { ChatStreamEvent } from "@/modules/conversations/stream-events";
import { artifactsIn } from "@/modules/artifacts/parse";

/**
 * Deep research (docs/CHAT_PARITY.md 17.4) through the real chat turn (`prepareChatTurn`) and the plan's action, with real
 * users, RLS and the simulated provider, every provider call recorded (which provider, what it received): one usage row
 * per call, the credit budget that stops a run, no search holding a value Hide protects, a memory kept away from a
 * provider, the per-person limit, and a group's research reading only what every participant may read.
 */
vi.stubEnv("AI_FAKE_PROVIDER", "true");
vi.stubEnv("HIDE_ENCRYPTION_KEY", "test-only-hide-key-0123456789abcdefghijklmnop");
const state = vi.hoisted(() => ({ member: null as null | Record<string, unknown>, client: null as unknown, calls: [] as { provider: string; model: string; system: string; text: string; webSearch: boolean }[] }));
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
          state.calls.push({
            provider: id,
            model: request.apiModelId,
            system: request.system,
            text: request.messages.map((m) => m.content.map((p) => (p.type === "text" ? p.text : "")).join("")).join("\n"),
            webSearch: Boolean(request.webSearch),
          });
          return provider.stream(request, signal);
        },
      };
    },
  };
});
const { chatRequestSchema, prepareChatTurn } = await import("@/modules/conversations/server/chat-service");
const { planResearchAction } = await import("@/modules/research/server/actions");
const { RATE_LIMITS } = await import("@/modules/usage/rate-limits");

const IBAN = "FR76 3000 6000 0112 3456 7890 189";
const EMAIL = "paul.leroy@exemple.fr";
const CLIENT = "Boulangerie Martin";
const AUTOMATIC = { modes: ["automatic" as const], blur: [], unblur: [] };
const MODEL = "claude-sonnet-5-5";

let company: string;
let owner: TestUser, colleague: TestUser, limited: TestUser;
let researchCredits: number;
const ctxOf = (user: TestUser) =>
  ({ user: { id: user.id, email: user.email }, active: { companyId: company, companyName: "Recherche Co", role: "owner", adminScopes: [] }, profile: { fullName: "Owner" } }) as unknown as MemberContext;
function as(user: TestUser) {
  state.member = ctxOf(user) as unknown as Record<string, unknown>;
  state.client = user.client;
}

/** One chat turn to its end, as the person; its events (a refusal is returned as such). */
async function turn(user: TestUser, input: Parameters<typeof prepareChatTurn>[1]) {
  as(user);
  const prepared = await prepareChatTurn(ctxOf(user), chatRequestSchema.parse(input));
  if (!prepared.ok) return { refused: prepared, events: [] as ChatStreamEvent[] };
  const events: ChatStreamEvent[] = [];
  for await (const event of prepared.run()) events.push(event);
  return { refused: null, events, kind: prepared.kind };
}

/** The plan (as the dialog gets it), then the research run with it (edited when `edit` says so). */
async function research(user: TestUser, conversationId: string, question: string, edit: (plan: { title: string; steps: string[] }) => { title: string; steps: string[] } = (p) => p) {
  as(user);
  const proposal = await planResearchAction({ conversationId, question, modelChoice: MODEL, hide: AUTOMATIC });
  if (!proposal.ok) throw new Error(`plan refused: ${proposal.reason}`);
  const plan = edit(proposal.plan);
  const run = await turn(user, { conversationId, modelChoice: MODEL, message: { content: question, attachmentIds: [] }, research: plan, hide: AUTOMATIC });
  return { proposal, plan, ...run };
}

const newConversation = async (user: TestUser, clientId: string | null = null) => {
  const { data, error } = await user.client.from("conversations").insert({ company_id: company, client_id: clientId, model_choice: MODEL }).select("id").single();
  if (error) throw error;
  return data.id;
};
const lastAnswer = async (conversation: string) =>
  (
    await sql<{ id: string; content: string; masked_content: string | null; status: string; error_code: string | null; context_meta: Record<string, unknown> | null }>(
      "select id, content, masked_content, status, error_code, context_meta from public.messages where conversation_id = $1 and author_type = 'assistant' order by seq desc limit 1",
      [conversation],
    )
  )[0];
const usage = (conversation: string) =>
  sql<{ message_id: string | null; model_id: string; credits: string; web_searches: number; feature: string }>(
    "select message_id, model_id, credits::text, web_searches, feature from public.usage_events where conversation_id = $1 and feature = 'research' order by created_at",
    [conversation],
  );
const searchCalls = () => state.calls.filter((c) => c.system.startsWith("Task: search the web for one research step."));
const planCalls = () => state.calls.filter((c) => c.system.startsWith("Task: plan a web research."));
const reportCalls = () => state.calls.filter((c) => c.text.includes("[Deep research: write the report]"));
const setBudget = (credits: number) => sql("update public.platform_settings set research_credits = $1 where id", [credits]);

beforeAll(async () => {
  [owner, colleague, limited] = await Promise.all([createUser("research-owner", "Owner"), createUser("research-colleague", "Colleague"), createUser("research-limited", "Limited")]);
  company = await createCompany(owner, "Recherche Co");
  await addMember(owner, company, colleague);
  await addMember(owner, company, limited);
  // A client of the company: Hide's automatic mode masks its name wherever a person writes it.
  await createClientRecord(owner, company, CLIENT, "open");
  [{ research_credits: researchCredits }] = await sql<{ research_credits: number }>("select research_credits::float as research_credits from public.platform_settings");
});
afterAll(async () => {
  await setBudget(researchCredits);
});

describe("a deep research: plan, searches side by side, a report in the workspace", () => {
  let conversation: string;
  let result: Awaited<ReturnType<typeof research>>;

  beforeAll(async () => {
    conversation = await newConversation(owner);
    state.calls = [];
    result = await research(owner, conversation, `Quels concurrents pour ${CLIENT} ? Virement prévu sur ${IBAN}`, (plan) => ({
      title: plan.title,
      // The person adds a search of their own, with a value Hide protects.
      steps: [...plan.steps, `Avis sur ${CLIENT}, contact ${EMAIL}`],
    }));
  });

  it("the plan is written by the light model of the chosen provider and comes back with the person's real values", () => {
    const [plan] = planCalls();
    expect(plan.provider).toBe("anthropic");
    expect(plan.model).toBe("claude-haiku-5-5");
    expect(result.proposal.ok && result.proposal.light.id).toBe("claude-haiku-5-5");
    expect(result.proposal.ok && result.proposal.model.id).toBe(MODEL);
    expect(result.plan.steps[0]).toContain(CLIENT);
    expect(result.plan.steps[0]).toContain(IBAN);
    expect(result.proposal.ok && result.proposal.cost.budget).toBe(researchCredits);
  });

  it("no search, nor the plan, nor the report holds a value Hide protects", () => {
    expect(searchCalls()).toHaveLength(4);
    for (const call of [...planCalls(), ...searchCalls(), ...reportCalls()]) {
      expect(call.text).not.toContain(CLIENT);
      expect(call.text).not.toContain(IBAN);
      expect(call.text).not.toContain(EMAIL);
    }
    expect(planCalls()[0].text).toMatch(/\[CLIENT_\d+\]/);
    expect(searchCalls().some((c) => /This step:\nAvis sur \[CLIENT_\d+\], contact \[EMAIL_\d+\]/.test(c.text))).toBe(true);
    // Searches read only the masked question and their step, with their provider's web search; never the memory or history.
    expect(searchCalls().every((c) => c.webSearch && c.provider === "anthropic" && c.model === "claude-haiku-5-5" && c.text.startsWith("Research question:\n"))).toBe(true);
  });

  it("streams progress like Confronter, then the report as a document artifact with its pages; the person sees their values", async () => {
    const types = result.events.map((e) => e.type);
    expect(types[0]).toBe("meta");
    expect(types[1]).toBe("research");
    expect(types.at(-1)).toBe("done");
    const progress = result.events.filter((e): e is Extract<ChatStreamEvent, { type: "research" }> => e.type === "research");
    expect(progress.filter((e) => e.stage === "search" && e.status === "running").map((e) => e.index).sort()).toEqual([0, 1, 2, 3]);
    expect(progress.filter((e) => e.stage === "search" && e.status === "complete")).toHaveLength(4);
    expect(progress.slice(-1)[0]).toMatchObject({ stage: "report", status: "complete" });
    const done = result.events.at(-1) as Extract<ChatStreamEvent, { type: "done" }>;
    // One page shared by every search, one of each: merged into five, each once.
    expect(done.webSources).toHaveLength(5);
    expect(done.webSources.filter((s) => s.url === "https://example.com/research/common")).toHaveLength(1);

    const answer = await lastAnswer(conversation);
    expect(answer.status).toBe("complete");
    const [doc] = artifactsIn(answer.content);
    expect(doc.kind).toBe("document");
    expect(doc.key).toBe(`recherche-${answer.id.replace(/-/g, "").slice(0, 8)}`);
    expect(doc.body).toContain("## Synthèse");
    expect(doc.body).toContain("- **[W1]** [&#91;TEST&#93; Page commune](<https://example.com/research/common>) — example.com");
    expect(answer.content).toContain(CLIENT);
    expect(answer.masked_content).toMatch(/\[CLIENT_\d+\]/);
    expect(answer.masked_content).not.toContain(CLIENT);
    expect((answer.context_meta?.web_sources as unknown[]).length).toBe(5);
    expect(answer.context_meta?.research).toEqual({ steps: 4, searched: 4, skipped: 0 });
  });

  it("one usage row per model call, each counted as research", async () => {
    const rows = await usage(conversation);
    expect(rows).toHaveLength(state.calls.length);
    expect(rows).toHaveLength(1 + 4 + 1);
    const answer = await lastAnswer(conversation);
    expect(rows[0]).toMatchObject({ message_id: null, model_id: "claude-haiku-5-5" });
    expect(rows.filter((r) => r.message_id === answer.id && r.model_id === "claude-haiku-5-5")).toHaveLength(4);
    expect(rows.filter((r) => r.web_searches === 1)).toHaveLength(4);
    expect(rows.at(-1)).toMatchObject({ message_id: answer.id, model_id: MODEL, web_searches: 0 });
  });

  it("refuses a research mixed with another kind of message, or a plan out of bounds", () => {
    const base = { conversationId: conversation, message: { content: "Question", attachmentIds: [] } };
    const plan = { title: "Titre", steps: ["Une recherche"] };
    expect(chatRequestSchema.safeParse({ ...base, research: plan }).success).toBe(true);
    for (const extra of [{ silent: true }, { image: true }, { result: { of: "quiz", summary: "1" } }]) {
      expect(chatRequestSchema.safeParse({ ...base, ...extra, research: plan }).success).toBe(false);
    }
    expect(chatRequestSchema.safeParse({ conversationId: conversation, research: plan }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ ...base, research: { title: "T", steps: [] } }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ ...base, research: { title: "T", steps: Array(7).fill("x") } }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ ...base, research: { title: "T", steps: ["x".repeat(301)] } }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ ...base, research: { ...plan, model: MODEL } }).success).toBe(true);
    expect(chatRequestSchema.safeParse({ ...base, research: { ...plan, model: "Pas un modèle" } }).success).toBe(false);
  });

  it("runs with the model its plan named, even when the conversation is on Auto (the gate checks it again)", async () => {
    const conversation = await newConversation(owner);
    await sql("update public.conversations set model_choice = 'auto' where id = $1", [conversation]);
    state.calls = [];
    const { events } = await turn(owner, {
      conversationId: conversation,
      message: { content: "Le marché des trottinettes", attachmentIds: [] },
      research: { title: "Trottinettes", steps: ["Taille du marché"], model: "gemini-flash" },
      hide: AUTOMATIC,
    });
    expect(events.find((e) => e.type === "meta")).toMatchObject({ model: { id: "gemini-flash" }, routing: null });
    expect(reportCalls().map((c) => c.provider)).toEqual(["google"]);
    expect(searchCalls().every((c) => c.provider === "google")).toBe(true);
    // The conversation stays on Auto.
    expect((await sql<{ model_choice: string }>("select model_choice from public.conversations where id = $1", [conversation]))[0].model_choice).toBe("auto");
    // A model the company does not allow is refused before anything is saved.
    const refused = await turn(owner, { conversationId: conversation, message: { content: "Encore", attachmentIds: [] }, research: { title: "T", steps: ["x"], model: "inconnu-1" }, hide: AUTOMATIC });
    expect(refused.refused).toMatchObject({ error: "model_not_allowed" });
  });
});

describe("the credit budget of a research", () => {
  afterAll(async () => {
    await setBudget(researchCredits);
  });

  it("stops the searches that no longer fit with the report, and the report says what was not searched", async () => {
    const conversation = await newConversation(owner);
    as(owner);
    const proposal = await planResearchAction({ conversationId: conversation, question: "Le marché des vélos cargo", modelChoice: MODEL, hide: AUTOMATIC });
    if (!proposal.ok) throw new Error(proposal.reason);
    // Room for the report and one and a half searches: the first search starts, the next ones do not fit.
    await setBudget(Math.ceil(proposal.cost.base + proposal.cost.perStep * 1.5));
    state.calls = [];
    const { events } = await turn(owner, { conversationId: conversation, modelChoice: MODEL, message: { content: "Le marché des vélos cargo", attachmentIds: [] }, research: proposal.plan, hide: AUTOMATIC });
    const searches = events.filter((e): e is Extract<ChatStreamEvent, { type: "research" }> => e.type === "research" && e.stage === "search");
    expect(searches.filter((e) => e.status === "skipped").map((e) => e.index)).toEqual([1, 2]);
    expect(searchCalls()).toHaveLength(1);
    expect(reportCalls()).toHaveLength(1);
    expect(reportCalls()[0].text).toContain("(Not searched: the credit budget or the time ran out.)");
    const answer = await lastAnswer(conversation);
    expect(answer.status).toBe("complete");
    expect(answer.content).toContain("2 recherches du plan n'ont pas été faites");
    const rows = (await usage(conversation)).filter((r) => r.message_id === answer.id);
    expect(rows).toHaveLength(2);
    const [{ research_credits: budget }] = await sql<{ research_credits: number }>("select research_credits::float as research_credits from public.platform_settings");
    expect(rows.reduce((n, r) => n + Number(r.credits), 0)).toBeLessThanOrEqual(budget);
  });

  it("a budget that holds nothing: no model is called, the answer says the budget stopped it", async () => {
    const conversation = await newConversation(owner);
    await setBudget(1);
    state.calls = [];
    const { events } = await turn(owner, { conversationId: conversation, modelChoice: MODEL, message: { content: "Le marché des vélos cargo", attachmentIds: [] }, research: { title: "Vélos", steps: ["Taille du marché", "Prix"] }, hide: AUTOMATIC });
    expect(state.calls).toEqual([]);
    expect(events.at(-1)).toEqual({ type: "error", code: "research_budget", retryable: false });
    expect(await lastAnswer(conversation)).toMatchObject({ status: "error", error_code: "research_budget", content: "" });
    expect(await usage(conversation)).toEqual([]);
  });
});

describe("a memory kept away from a provider (blocked_providers)", () => {
  let atlas: string, atlasSpace: string;
  const FACT = "format-mensuel-confidentiel";

  beforeAll(async () => {
    atlas = await createClientRecord(owner, company, "Atlas", "open");
    [{ id: atlasSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [atlas]);
    await sql("insert into public.memory_entries (space_id, company_id, title, content, source_type, author_id) values ($1, $2, 'Rapports', $3, 'manual', $4)", [
      atlasSpace,
      company,
      `Atlas veut le ${FACT} pour ses rapports budget.`,
      owner.id,
    ]);
  });
  afterAll(async () => {
    await owner.client.rpc("set_memory_provider_policy", { p_space: atlasSpace, p_blocked: [] });
  });

  it("is given to the report when the provider may read it, never when it is kept away from it; searches never read it", async () => {
    const question = "Que disent les rapports budget de ce client ?";
    const conversation = await newConversation(owner, atlas);
    state.calls = [];
    const allowed = await research(owner, conversation, question);
    expect(reportCalls()[0].text).toContain(FACT);
    expect(searchCalls().every((c) => !c.text.includes(FACT))).toBe(true);
    const done = allowed.events.at(-1) as Extract<ChatStreamEvent, { type: "done" }>;
    expect(done.memory?.used.length).toBeGreaterThan(0);

    expect((await owner.client.rpc("set_memory_provider_policy", { p_space: atlasSpace, p_blocked: ["anthropic"] })).error).toBeNull();
    state.calls = [];
    const blocked = await research(owner, await newConversation(owner, atlas), question);
    expect(state.calls.length).toBeGreaterThan(0);
    expect(state.calls.every((c) => c.provider === "anthropic")).toBe(true);
    expect(state.calls.every((c) => !c.text.includes(FACT))).toBe(true);
    const blockedDone = blocked.events.at(-1) as Extract<ChatStreamEvent, { type: "done" }>;
    expect(blockedDone.memory?.blocked).toEqual([{ spaceId: atlasSpace, kind: "client", clientName: "Atlas" }]);
  });
});

describe("the budget per research is our team's setting", () => {
  it("only a platform admin sets it, within bounds; it is logged without content", async () => {
    const team = await createUser("research-platform", "Platform");
    await makePlatformAdmin(team);
    expect((await owner.client.rpc("platform_set_research_rate", { p_credits: 10 })).error?.message).toBe("forbidden");
    expect((await team.client.rpc("platform_set_research_rate", { p_credits: 0 })).error?.message).toBe("validation");
    expect((await team.client.rpc("platform_set_research_rate", { p_credits: 250 })).error).toBeNull();
    const [{ research_credits }] = await sql<{ research_credits: number }>("select research_credits::float as research_credits from public.platform_settings");
    expect(research_credits).toBe(250);
    const [log] = await sql<{ metadata: Record<string, unknown> }>("select metadata from public.audit_log where action = 'settings.research_rate' and actor_id = $1", [team.id]);
    expect(log.metadata).toEqual({ credits: 250 });
    await setBudget(researchCredits);
  });
});

describe("the per-person limit on research", () => {
  async function fill(user: TestUser) {
    const { max, windowSeconds } = RATE_LIMITS.research;
    await sql(
      `insert into public.rate_limit_counters (user_id, bucket, window_start, hits)
       values ($1, 'research', to_timestamp(floor(extract(epoch from now()) / $2) * $2), $3)
       on conflict (user_id, bucket) do update set window_start = excluded.window_start, hits = excluded.hits`,
      [user.id, windowSeconds, max],
    );
  }
  afterAll(async () => {
    await sql("delete from public.rate_limit_counters where user_id = $1 and bucket = 'research'", [limited.id]);
  });

  it("refuses the plan and the run once the limit is reached, with the seconds to wait; nothing reaches a provider", async () => {
    const conversation = await newConversation(limited);
    await fill(limited);
    state.calls = [];
    as(limited);
    const proposal = await planResearchAction({ conversationId: conversation, question: "Le marché", modelChoice: MODEL, hide: AUTOMATIC });
    expect(proposal).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(proposal.ok === false && proposal.retryAfter).toBeGreaterThan(0);
    const { refused } = await turn(limited, { conversationId: conversation, modelChoice: MODEL, message: { content: "Le marché", attachmentIds: [] }, research: { title: "Marché", steps: ["Taille"] }, hide: AUTOMATIC });
    expect(refused).toMatchObject({ ok: false, error: "rate_limited", status: 429 });
    expect(refused!.retryAfter).toBeGreaterThan(0);
    expect(state.calls).toEqual([]);
    // Nothing was saved either.
    expect(await sql("select id from public.messages where conversation_id = $1", [conversation])).toEqual([]);
  });
});

describe("a research in a group conversation", () => {
  let vega: string;
  const SECRET = "reserve-quarante-mille";

  beforeAll(async () => {
    // A restricted client only the owner may read: the colleague has no access to its memory.
    vega = await createClientRecord(owner, company, "Vega", "restricted");
    const { error } = await owner.client.from("client_assignments").insert({ client_id: vega, company_id: company, user_id: owner.id });
    if (error) throw error;
    const [{ id: space }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [vega]);
    await sql("insert into public.memory_entries (space_id, company_id, title, content, source_type, author_id) values ($1, $2, 'Budget', $3, 'manual', $4)", [
      space,
      company,
      `La ${SECRET} pour les rapports budget de Vega est de 40 000.`,
      owner.id,
    ]);
  });

  it("uses only the history and the memories every participant may read, and says the context was limited", async () => {
    const question = "Que disent les rapports budget de Vega ?";
    const conversation = await newConversation(owner);
    const earlier = "Note privée d'avant l'arrivée du collègue : fournisseur-historique-zeta";
    await turn(owner, { conversationId: conversation, modelChoice: MODEL, message: { content: earlier, attachmentIds: [] }, hide: AUTOMATIC });

    // Alone: the owner's research reads Vega's memory and their earlier message.
    state.calls = [];
    await research(owner, conversation, question);
    expect(reportCalls()[0].text).toContain(SECRET);
    expect(reportCalls()[0].text).toContain("fournisseur-historique-zeta");

    // The colleague joins (from now on): the group's research reads neither.
    const { error } = await owner.client.rpc("add_conversation_participants", { p_conversation: conversation, p_users: [colleague.id] });
    expect(error).toBeNull();
    state.calls = [];
    const group = await research(owner, conversation, question);
    expect(group.kind).toBe("research");
    const [report] = reportCalls();
    expect(report.text).not.toContain(SECRET);
    expect(report.text).not.toContain("fournisseur-historique-zeta");
    expect(state.calls.every((c) => !c.text.includes(SECRET))).toBe(true);
    const meta = group.events.find((e): e is Extract<ChatStreamEvent, { type: "meta" }> => e.type === "meta");
    expect(meta?.contextLimited).toBe(true);
    // The colleague reads the report (a message of the conversation from their arrival).
    const { data } = await colleague.client.from("messages").select("id").eq("conversation_id", conversation).eq("author_type", "assistant");
    expect((data ?? []).map((m) => m.id)).toContain((await lastAnswer(conversation)).id);
  });
});

describe("a company that switched web search off", () => {
  it("gets no plan and no research: nothing is sent, nothing is saved", async () => {
    const boss = await createUser("research-noweb", "Boss");
    const other = await createCompany(boss, "Sans Web Co");
    const { error } = await boss.client.rpc("admin_set_ai_features", { p_company: other, p_web_search: false });
    expect(error).toBeNull();
    const { data: conv } = await boss.client.from("conversations").insert({ company_id: other, model_choice: MODEL }).select("id").single();
    const ctx = { user: { id: boss.id, email: boss.email }, active: { companyId: other, companyName: "Sans Web Co", role: "owner", adminScopes: [] }, profile: { fullName: "Boss" } } as unknown as MemberContext;
    state.member = ctx as unknown as Record<string, unknown>;
    state.client = boss.client;
    state.calls = [];
    expect(await planResearchAction({ conversationId: conv!.id, question: "Le marché", modelChoice: MODEL, hide: AUTOMATIC })).toEqual({ ok: false, reason: "web_search_off" });
    const prepared = await prepareChatTurn(ctx, chatRequestSchema.parse({ conversationId: conv!.id, modelChoice: MODEL, message: { content: "Le marché", attachmentIds: [] }, research: { title: "Marché", steps: ["Taille"] }, hide: AUTOMATIC }));
    expect(prepared).toMatchObject({ ok: false, error: "research_unavailable", status: 409 });
    expect(state.calls).toEqual([]);
    expect(await sql("select id from public.messages where conversation_id = $1", [conv!.id])).toEqual([]);
  });
});

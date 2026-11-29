import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { addMember, createClientRecord, createCompany, createUser, makePlatformAdmin, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";
import type { ChatStreamEvent } from "@/modules/conversations/stream-events";

/**
 * Mission 08 (Cendr Intelligence Engine), against the real local database with real users and RLS and the
 * simulated AI provider (every provider call recorded):
 * - a chat turn runs as named stages; its usage row keeps the stage timings and the time to the first
 *   character, its log line has them too (codes and numbers only), and our console's operations function
 *   shows the latency by stage;
 * - every former copy of the AI-call sequence now charges each call exactly once (chat, Confronter's seven
 *   calls, one-shot tasks);
 * - a greeting in a client's conversation no longer waits for another conversation's learning (R6), a
 *   question still does.
 */

vi.stubEnv("AI_FAKE_PROVIDER", "true");
const state = vi.hoisted(() => ({
  member: null as null | Record<string, unknown>,
  client: null as unknown,
  calls: [] as { provider: string; system: string }[],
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
          state.calls.push({ provider: id, system: request.system });
          return provider.stream(request, signal);
        },
      };
    },
  };
});

const { POST: chat } = await import("@/app/api/chat/route");
const { runMemoryTask } = await import("@/modules/memory/server/ai-tasks");
const { buildMemoryContext } = await import("@/modules/memory/server/gateway");

let owner: TestUser, alice: TestUser, pat: TestUser;
let company: string, atlas: string;

const ctxOf = (user: TestUser) =>
  ({ user: { id: user.id, email: user.email }, active: { companyId: company, companyName: "Engine Co", role: "owner", adminScopes: [] }, profile: { fullName: "Owner" } }) as unknown as MemberContext;
function as(user: TestUser) {
  state.member = ctxOf(user) as unknown as Record<string, unknown>;
  state.client = user.client;
}
const NO_HIDE = { modes: [] as never[], blur: [], unblur: [] };

async function newConversation(user: TestUser, clientId: string | null = null) {
  const { data, error } = await user.client.from("conversations").insert({ company_id: company, client_id: clientId, model_choice: "claude-sonnet-5-5" }).select("id").single();
  if (error) throw error;
  return data.id;
}

/** One turn through the real route (its clock, its log line); returns the events and the log lines written. */
async function post(user: TestUser, body: Record<string, unknown>): Promise<{ status: number; events: ChatStreamEvent[]; lines: Record<string, unknown>[] }> {
  as(user);
  const lines: Record<string, unknown>[] = [];
  const capture = (value: unknown) => {
    try {
      const parsed = JSON.parse(String(value));
      if (parsed && typeof parsed === "object" && "event" in parsed) lines.push(parsed);
    } catch {
      // Not one of our structured lines.
    }
  };
  const log = vi.spyOn(console, "log").mockImplementation(capture);
  const warn = vi.spyOn(console, "warn").mockImplementation(capture);
  try {
    const response = await chat(new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    const text = response.body ? await response.text() : "";
    await Promise.all(state.after.splice(0));
    const events = response.status === 200 ? text.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as ChatStreamEvent) : [];
    return { status: response.status, events, lines };
  } finally {
    log.mockRestore();
    warn.mockRestore();
  }
}

const STAGES = ["scope", "intent", "model", "context", "tools", "first_token", "execution", "total"];

beforeAll(async () => {
  [owner, alice, pat] = await Promise.all([createUser("eng-owner", "Owner"), createUser("eng-alice", "Alice"), createUser("eng-pat")]);
  company = await createCompany(owner, "Engine Co");
  await addMember(owner, company, alice);
  await makePlatformAdmin(pat);
  atlas = await createClientRecord(owner, company, "Atlas", "open");
});

afterEach(() => {
  state.calls = [];
});

describe("a chat turn runs as named stages, timed", () => {
  it("stores the stage timings and the first character's time with the answer's usage row, and logs them without content", async () => {
    const conversationId = await newConversation(owner);
    const { status, events, lines } = await post(owner, { conversationId, message: { content: "Prépare un mail de relance pour le devis Atlas", attachmentIds: [] }, hide: NO_HIDE });
    expect(status).toBe(200);
    expect(events.at(-1)?.type).toBe("done");
    const answer = events.find((e) => e.type === "meta") as Extract<ChatStreamEvent, { type: "meta" }>;
    const [row] = await sql<{ status: string; feature: string; stages: Record<string, number>; first_token_ms: number | null; latency_ms: number }>(
      "select status, feature, stages, first_token_ms, latency_ms from public.usage_events where message_id = $1",
      [answer.assistantMessage.id],
    );
    expect(row).toMatchObject({ status: "ok", feature: "chat" });
    for (const stage of STAGES) expect(typeof row.stages[stage], stage).toBe("number");
    // Consecutive stages: they add up to (at most) the turn so far.
    const sum = ["scope", "intent", "model", "context", "tools", "execution"].reduce((n, s) => n + row.stages[s], 0);
    expect(sum).toBeLessThanOrEqual(row.stages.total + 6);
    expect(row.stages.first_token).toBeLessThanOrEqual(row.stages.total);
    expect(row.first_token_ms).not.toBeNull();

    // The turn's log line: every stage, how it ended, which provider — never what was written.
    const turn = lines.find((l) => l.event === "chat.turn")!;
    expect(turn).toMatchObject({ kind: "answer", status: "ok", provider: "anthropic", auto: false });
    for (const stage of [...STAGES, "verification", "usage", "memory"]) expect(typeof turn[`${stage}_ms`], stage).toBe("number");
    const call = lines.find((l) => l.event === "ai.call")!;
    expect(call).toMatchObject({ feature: "chat", provider: "anthropic", status: "ok" });
    const all = JSON.stringify(lines);
    expect(all).not.toContain("relance");
    expect(all).not.toContain("Atlas");
  });

  it("a refused turn logs its code and the stages it went through", async () => {
    const conversationId = await newConversation(owner);
    const { status, lines } = await post(owner, { conversationId, modelChoice: "mistral-large", message: { content: "Bonjour", attachmentIds: [] }, hide: NO_HIDE });
    expect(status).toBe(409);
    expect(lines.find((l) => l.event === "chat.turn")).toMatchObject({ kind: "refused", status: "refused", code: "model_not_allowed" });
  });

  it("a message posted in a group without a mention is logged as posted, without any model call", async () => {
    const conversationId = await newConversation(owner);
    expect((await owner.client.rpc("add_conversation_participants", { p_conversation: conversationId, p_users: [alice.id] })).error).toBeNull();
    const { status, events, lines } = await post(owner, { conversationId, message: { content: "Je regarde ça demain", attachmentIds: [] }, hide: NO_HIDE });
    expect(status).toBe(200);
    expect(events.map((e) => e.type)).toEqual(["posted"]);
    expect(state.calls).toHaveLength(0);
    expect(lines.find((l) => l.event === "chat.turn")).toMatchObject({ kind: "post", status: "posted" });
  });

  it("our console's operations function shows the latency by stage of chat turns (numbers only)", async () => {
    const { data, error } = await pat.client.rpc("platform_operations_health", { p_hours: 24 });
    expect(error).toBeNull();
    const stages = (data as { stages: { stage: string; requests: number; p50_ms: number; p95_ms: number }[] }).stages;
    expect(stages.map((s) => s.stage)).toEqual(STAGES);
    for (const s of stages) {
      expect(Number(s.requests)).toBeGreaterThanOrEqual(1);
      expect(Number(s.p50_ms)).toBeGreaterThanOrEqual(0);
    }
    const chatLatency = (data as { latency: { feature: string; first_token_p50_ms: number | null }[] }).latency.find((l) => l.feature === "chat");
    expect(chatLatency?.first_token_p50_ms).not.toBeNull();
  });
});

describe("every former copy of the AI call now charges each call once", () => {
  it("Confronter: three answers, three critiques, one synthesis — seven calls, seven usage rows", async () => {
    const conversationId = await newConversation(owner);
    const first = await post(owner, { conversationId, message: { content: "Quel délai proposer pour le devis ?", attachmentIds: [] }, hide: NO_HIDE });
    const question = (first.events.find((e) => e.type === "meta") as Extract<ChatStreamEvent, { type: "meta" }>).userMessage!.id;
    state.calls = [];
    const { status, events, lines } = await post(owner, { conversationId, confront: { messageId: question }, hide: NO_HIDE });
    expect(status).toBe(200);
    expect(events.at(-1)?.type).toBe("done");
    const meta = events.find((e) => e.type === "meta") as Extract<ChatStreamEvent, { type: "meta" }>;
    const rows = await sql<{ provider: string; status: string }>("select provider::text as provider, status from public.usage_events where message_id = $1 and feature = 'confronter'", [meta.assistantMessage.id]);
    expect(state.calls).toHaveLength(7);
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.status === "ok")).toBe(true);
    expect(lines.filter((l) => l.event === "ai.call" && l.feature === "confronter")).toHaveLength(7);
    expect(lines.find((l) => l.event === "chat.turn")).toMatchObject({ kind: "confront", status: "ok" });
  });

  it("a one-shot task: one call, one usage row with its first character's time", async () => {
    as(owner);
    const before = (await sql<{ n: string }>("select count(*)::text as n from public.usage_events where company_id = $1 and feature = 'title'", [company]))[0].n;
    const result = await runMemoryTask(owner.client as unknown as UserClient, ctxOf(owner), { system: "Task: title a conversation.", user: "Current title: (none)\n1. Relance du devis", feature: "title" });
    expect(result).toMatchObject({ ok: true });
    const rows = await sql<{ first_token_ms: number | null; status: string }>("select first_token_ms, status from public.usage_events where company_id = $1 and feature = 'title' order by id desc", [company]);
    expect(rows.length - Number(before)).toBe(1);
    expect(rows[0]).toMatchObject({ status: "ok" });
    expect(rows[0].first_token_ms).not.toBeNull();
  });
});

describe("time to first token (R6): the wait for another conversation's learning only when the memory is needed", () => {
  it("a greeting does not wait; a question still waits for the learning in progress", async () => {
    // A learning still running in Atlas's memory, from another conversation.
    const other = await newConversation(alice, atlas);
    const q = await alice.client.from("messages").insert({ conversation_id: other, content: "Le budget Atlas est de 12 000 €." }).select("id").single();
    expect(q.error).toBeNull();
    const [a] = await sql<{ id: string }>(
      "insert into public.messages (conversation_id, company_id, author_type, content, provider, model_id, status) values ($1, $2, 'assistant', 'Noté.', 'anthropic', 'claude-sonnet-5-5', 'complete') returning id",
      [other, company],
    );
    const { data: job, error } = await alice.client.rpc("enqueue_memory_job", { p_message: a.id });
    expect(error).toBeNull();
    expect(job).toBeTruthy();

    const here = await newConversation(owner, atlas);
    const ask = (query: string) =>
      buildMemoryContext(owner.client as unknown as UserClient, ctxOf(owner), { conversationId: here, clientId: atlas, query, providers: ["anthropic"], ownRecent: true });
    const started = Date.now();
    const greeting = await ask("merci");
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(greeting.trace).toMatchObject({ waitedMs: 0, pending: 0 });
    const question = await ask("Quel est le budget d'Atlas ?");
    expect(question.trace.waitedMs).toBeGreaterThan(0);
    expect(question.trace.pending).toBe(1);
  });
});

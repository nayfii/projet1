import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  addMember,
  createClientRecord,
  createCompany,
  createUser,
  makePlatformAdmin,
  serviceClient,
  sql,
  type TestUser,
} from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";
import type { ChatStreamEvent } from "@/modules/conversations/stream-events";
import { artifactsIn, collectArtifacts as collectParse } from "@/modules/artifacts/parse";

// Scenario A (below): real chat turns through `prepareChatTurn` with the simulated provider, recording what each
// provider receives. The rest of the file talks to the database directly and uses none of these modules.
vi.stubEnv("AI_FAKE_PROVIDER", "true");
vi.stubEnv("HIDE_ENCRYPTION_KEY", "test-only-hide-key-0123456789abcdefghijklmnop");
const state = vi.hoisted(() => ({ member: null as null | Record<string, unknown>, client: null as unknown, calls: [] as { provider: string; system: string; text: string }[] }));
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
          state.calls.push({ provider: id, system: request.system, text: request.messages.map((m) => m.content.map((p) => (p.type === "text" ? p.text : "")).join("")).join("\n") });
          return provider.stream(request, signal);
        },
      };
    },
  };
});
const { chatRequestSchema, prepareChatTurn } = await import("@/modules/conversations/server/chat-service");

/**
 * Step 2 security rules, with real users and real JWTs through the public API:
 * private conversations, restricted clients, AI answers and usage that users cannot forge,
 * quotas, model settings, search and attachment storage, platform admin without content.
 */
let ownerA: TestUser, olivier: TestUser, nathalie: TestUser, usageAdmin: TestUser, modelsAdmin: TestUser;
let ownerB: TestUser, platform: TestUser;
let companyA: string, companyB: string, clientA: string, clientB: string;
let olivierConversation: string, olivierMessage: string, clientConversation: string;

beforeAll(async () => {
  [ownerA, olivier, nathalie, usageAdmin, modelsAdmin, ownerB, platform] = await Promise.all([
    createUser("chat-owner-a", "Owner A"),
    createUser("chat-olivier", "Olivier"),
    createUser("chat-nathalie", "Nathalie"),
    createUser("chat-usage-admin", "Usage Admin"),
    createUser("chat-models-admin", "Models Admin"),
    createUser("chat-owner-b", "Owner B"),
    createUser("chat-platform", "Platform"),
  ]);
  await makePlatformAdmin(platform);
  companyA = await createCompany(ownerA, "Chat Co A");
  companyB = await createCompany(ownerB, "Chat Co B");
  await addMember(ownerA, companyA, olivier);
  await addMember(ownerA, companyA, nathalie);
  await addMember(ownerA, companyA, usageAdmin, "admin", ["usage", "quotas"]);
  await addMember(ownerA, companyA, modelsAdmin, "admin", ["models"]);
  clientA = await createClientRecord(ownerA, companyA, "Client A", "restricted");
  clientB = await createClientRecord(ownerB, companyB, "Client B", "open");
  const assign = await ownerA.client.from("client_assignments").insert({ client_id: clientA, company_id: companyA, user_id: olivier.id });
  if (assign.error) throw assign.error;

  const conv = await olivier.client.from("conversations").insert({ company_id: companyA, model_choice: "auto" }).select("id").single();
  if (conv.error) throw conv.error;
  olivierConversation = conv.data.id;
  const msg = await olivier.client
    .from("messages")
    .insert({ conversation_id: olivierConversation, content: "Prépare la relance du devis Dupont, budget confidentiel" })
    .select("id, seq, author_type, company_id")
    .single();
  if (msg.error) throw msg.error;
  olivierMessage = msg.data.id;

  const withClient = await olivier.client.from("conversations").insert({ company_id: companyA, client_id: clientA }).select("id").single();
  if (withClient.error) throw withClient.error;
  clientConversation = withClient.data.id;
  await olivier.client.from("messages").insert({ conversation_id: clientConversation, content: "Note sur Client A" });
});

const ids = (rows: { id: string }[] | null) => (rows ?? []).map((r) => r.id);

describe("conversations are private to their participants", () => {
  it("sets the sequence number, company and title on the server side", async () => {
    const { data } = await olivier.client.from("messages").select("seq, author_type, author_id, company_id").eq("id", olivierMessage).single();
    expect(data).toMatchObject({ seq: 1, author_type: "user", author_id: olivier.id, company_id: companyA });
    const { data: conv } = await olivier.client.from("conversations").select("title, owner_id").eq("id", olivierConversation).single();
    expect(conv).toEqual({ title: "Prépare la relance du devis Dupont, budget confidentiel", owner_id: olivier.id });
  });

  it("hides a member's conversation from colleagues, the Owner included, and from other companies", async () => {
    for (const other of [nathalie, ownerA, usageAdmin, ownerB]) {
      expect(ids((await other.client.from("conversations").select("id").eq("id", olivierConversation)).data)).toEqual([]);
      expect((await other.client.from("messages").select("id").eq("conversation_id", olivierConversation)).data).toEqual([]);
      expect((await other.client.from("conversation_participants").select("user_id").eq("conversation_id", olivierConversation)).data).toEqual([]);
    }
  });

  it("does not let anyone write into someone else's conversation", async () => {
    const intrusion = await nathalie.client.from("messages").insert({ conversation_id: olivierConversation, content: "coucou" });
    expect(intrusion.error).not.toBeNull();
    const rename = await nathalie.client.from("conversations").update({ title: "hacked" }).eq("id", olivierConversation);
    expect(rename.error).toBeNull();
    const [row] = await sql<{ title: string }>("select title from public.conversations where id = $1", [olivierConversation]);
    expect(row.title).not.toBe("hacked");
    await nathalie.client.from("conversations").delete().eq("id", olivierConversation);
    expect((await sql("select 1 from public.conversations where id = $1", [olivierConversation])).length).toBe(1);
  });

  it("does not let a user create a conversation in another company or for someone else", async () => {
    expect((await ownerB.client.from("conversations").insert({ company_id: companyA })).error).not.toBeNull();
    // owner_id cannot be chosen: the column is not writable by users.
    const forged = await nathalie.client.from("conversations").insert({ company_id: companyA, owner_id: olivier.id } as never);
    expect(forged.error).not.toBeNull();
  });

  it("does not find other people's conversations through search", async () => {
    const mine = await olivier.client.rpc("search_conversations", { p_company: companyA, p_query: "Dupont" });
    expect((mine.data ?? []).map((r) => r.conversation_id)).toContain(olivierConversation);
    for (const other of [nathalie, ownerA, ownerB]) {
      const { data } = await other.client.rpc("search_conversations", { p_company: companyA, p_query: "Dupont" });
      expect(data ?? []).toEqual([]);
    }
  });
});

describe("AI answers can only come from the server", () => {
  it("refuses an assistant message or model fields written by a user", async () => {
    const asAssistant = await olivier.client.from("messages").insert({ conversation_id: olivierConversation, content: "fake", author_type: "assistant" } as never);
    expect(asAssistant.error).not.toBeNull();
    const withModel = await olivier.client.from("messages").insert({ conversation_id: olivierConversation, content: "fake", model_id: "claude-sonnet-5-5" } as never);
    expect(withModel.error).not.toBeNull();
    const asOther = await olivier.client.from("messages").insert({ conversation_id: olivierConversation, content: "fake", author_id: nathalie.id } as never);
    expect(asOther.error).not.toBeNull();
  });

  it("does not let users edit or delete messages", async () => {
    await olivier.client.from("messages").update({ content: "edited" } as never).eq("id", olivierMessage);
    await olivier.client.from("messages").delete().eq("id", olivierMessage);
    const [row] = await sql<{ content: string }>("select content from public.messages where id = $1", [olivierMessage]);
    expect(row.content).toContain("Dupont");
  });

  it("lets the server write an answer, which the participant then sees", async () => {
    const { data, error } = await serviceClient()
      .from("messages")
      .insert({ conversation_id: olivierConversation, author_type: "assistant", author_id: null, content: "Voici la relance.", provider: "anthropic", model_id: "claude-sonnet-5-5", model_label: "Claude Sonnet 5.5" })
      .select("id, seq, company_id")
      .single();
    expect(error).toBeNull();
    expect(data).toMatchObject({ seq: 2, company_id: companyA });
    const seen = await olivier.client.from("messages").select("author_type, model_id").eq("id", data!.id).single();
    expect(seen.data).toEqual({ author_type: "assistant", model_id: "claude-sonnet-5-5" });
  });
});

describe("conversations about a restricted client follow the client's access", () => {
  it("refuses to link a conversation to a restricted client one cannot access, or to another company's client", async () => {
    expect((await nathalie.client.from("conversations").insert({ company_id: companyA, client_id: clientA })).error).not.toBeNull();
    expect((await olivier.client.from("conversations").insert({ company_id: companyA, client_id: clientB })).error).not.toBeNull();
    const relink = await olivier.client.from("conversations").update({ client_id: clientB }).eq("id", olivierConversation);
    expect(relink.error).not.toBeNull();
  });

  it("removes access to the client's conversations when the person loses access to the client", async () => {
    expect(ids((await olivier.client.from("conversations").select("id").eq("id", clientConversation)).data)).toEqual([clientConversation]);
    await ownerA.client.from("client_assignments").delete().eq("client_id", clientA).eq("user_id", olivier.id);
    expect((await olivier.client.from("conversations").select("id").eq("id", clientConversation)).data).toEqual([]);
    expect((await olivier.client.from("messages").select("id").eq("conversation_id", clientConversation)).data).toEqual([]);
    expect((await olivier.client.from("messages").insert({ conversation_id: clientConversation, content: "still here?" })).error).not.toBeNull();
    await ownerA.client.from("client_assignments").insert({ client_id: clientA, company_id: companyA, user_id: olivier.id });
    expect(ids((await olivier.client.from("conversations").select("id").eq("id", clientConversation)).data)).toEqual([clientConversation]);
  });
});

describe("attachments", () => {
  let path: string;

  it("stores files in a private bucket readable only by the conversation's participants", async () => {
    path = `${olivierConversation}/notes.txt`;
    const upload = await olivier.client.storage.from("chat-attachments").upload(path, new Blob(["Budget 2027"], { type: "text/plain" }));
    expect(upload.error).toBeNull();
    const row = await olivier.client
      .from("conversation_attachments")
      .insert({ conversation_id: olivierConversation, filename: "notes.txt", mime_type: "text/plain", size_bytes: 11, storage_path: path, kind: "document", extracted_text: "Budget 2027" })
      .select("id, company_id")
      .single();
    expect(row.error).toBeNull();
    expect(row.data!.company_id).toBe(companyA);

    expect((await olivier.client.storage.from("chat-attachments").download(path)).error).toBeNull();
    for (const other of [nathalie, ownerA, ownerB, platform]) {
      expect((await other.client.storage.from("chat-attachments").download(path)).data).toBeNull();
      expect((await other.client.from("conversation_attachments").select("id").eq("conversation_id", olivierConversation)).data).toEqual([]);
    }
  });

  it("refuses uploads into someone else's conversation", async () => {
    const upload = await nathalie.client.storage.from("chat-attachments").upload(`${olivierConversation}/intrusion.txt`, new Blob(["x"], { type: "text/plain" }));
    expect(upload.error).not.toBeNull();
    const row = await nathalie.client.from("conversation_attachments").insert({
      conversation_id: olivierConversation,
      filename: "x.txt",
      mime_type: "text/plain",
      size_bytes: 1,
      storage_path: `${olivierConversation}/x.txt`,
      kind: "document",
    });
    expect(row.error).not.toBeNull();
  });
});

describe("usage cannot be forged and is visible only to the right people", () => {
  beforeAll(async () => {
    const { error } = await serviceClient().from("usage_events").insert([
      { company_id: companyA, user_id: olivier.id, feature: "chat", provider: "anthropic", model_id: "claude-sonnet-5-5", input_tokens: 1000, output_tokens: 500, credits: 7, estimated_cost_usd: 0.007, status: "ok" },
      { company_id: companyA, user_id: nathalie.id, feature: "chat", provider: "openai", model_id: "gpt-6-luna", input_tokens: 100, output_tokens: 50, credits: 0.035, estimated_cost_usd: 0.00004, status: "ok" },
    ]);
    if (error) throw error;
  });

  it("does not let a user write usage rows", async () => {
    const insert = await olivier.client.from("usage_events").insert({ company_id: companyA, user_id: olivier.id, feature: "chat", credits: 0, status: "ok" } as never);
    expect(insert.error).not.toBeNull();
    await olivier.client.from("usage_events").delete().eq("company_id", companyA);
    expect((await sql("select 1 from public.usage_events where company_id = $1", [companyA])).length).toBeGreaterThanOrEqual(2);
  });

  it("shows members their own usage only; the usage scope sees everyone's", async () => {
    const own = await nathalie.client.from("usage_events").select("user_id").eq("company_id", companyA);
    expect((own.data ?? []).every((r) => r.user_id === nathalie.id)).toBe(true);
    const all = await usageAdmin.client.from("usage_events").select("user_id").eq("company_id", companyA);
    expect(new Set((all.data ?? []).map((r) => r.user_id))).toEqual(new Set([olivier.id, nathalie.id]));
    expect((await modelsAdmin.client.from("usage_events").select("id").neq("user_id", modelsAdmin.id)).data).toEqual([]);
    expect((await ownerB.client.from("usage_events").select("id").eq("company_id", companyA)).data).toEqual([]);
  });

  it("serves the usage dashboard to the usage scope only", async () => {
    const ok = await usageAdmin.client.rpc("company_usage_summary", { p_company: companyA, p_from: "2000-01-01T00:00:00Z", p_to: "2100-01-01T00:00:00Z" });
    expect(ok.error).toBeNull();
    const summary = ok.data as { totals: { requests: number; credits: number }; by_model: { model_id: string }[] };
    expect(Number(summary.totals.requests)).toBeGreaterThanOrEqual(2);
    expect(summary.by_model.map((m) => m.model_id)).toContain("claude-sonnet-5-5");
    for (const other of [nathalie, modelsAdmin, ownerB]) {
      const refused = await other.client.rpc("company_usage_summary", { p_company: companyA, p_from: "2000-01-01T00:00:00Z", p_to: "2100-01-01T00:00:00Z" });
      expect(refused.error?.message).toBe("forbidden");
    }
  });
});

describe("quotas: company limit (plan + extra credits) and personal limits", () => {
  let quotaOwner: TestUser, quotaMember: TestUser, quotaCompany: string;

  beforeAll(async () => {
    [quotaOwner, quotaMember] = await Promise.all([createUser("quota-owner"), createUser("quota-member")]);
    quotaCompany = await createCompany(quotaOwner, "Quota Co");
    await addMember(quotaOwner, quotaCompany, quotaMember);
    const [plan] = await sql<{ id: string }>("insert into public.plans (name, monthly_credits) values ('Quota plan', 100) returning id");
    await sql("update public.companies set plan_id = $1 where id = $2", [plan.id, quotaCompany]);
  });

  const status = async (user: TestUser) => {
    const { data, error } = await user.client.rpc("my_quota_status", { p_company: quotaCompany });
    if (error) throw error;
    return data![0];
  };
  const spend = (user: TestUser, credits: number) =>
    serviceClient().from("usage_events").insert({ company_id: quotaCompany, user_id: user.id, feature: "chat", credits, status: "ok" });

  it("starts from the plan's monthly credits", async () => {
    expect(await status(quotaMember)).toMatchObject({ company_limit: 100, company_used: 0, user_limit: null, user_used: 0 });
  });

  it("counts everyone's credits for the company and each person's own", async () => {
    await spend(quotaMember, 50);
    await spend(quotaOwner, 35);
    expect(await status(quotaMember)).toMatchObject({ company_used: 85, user_used: 50 });
  });

  it("lets only the quotas scope set personal limits, and applies them", async () => {
    expect((await quotaMember.client.rpc("admin_set_member_quota", { p_company: quotaCompany, p_user: quotaMember.id, p_credits: 1000 })).error?.message).toBe("forbidden");
    expect((await quotaOwner.client.rpc("admin_set_default_user_quota", { p_company: quotaCompany, p_credits: 40 })).error).toBeNull();
    expect(await status(quotaMember)).toMatchObject({ user_limit: 40, user_used: 50 });
    expect((await quotaOwner.client.rpc("admin_set_member_quota", { p_company: quotaCompany, p_user: quotaMember.id, p_credits: 60 })).error).toBeNull();
    expect(await status(quotaMember)).toMatchObject({ user_limit: 60 });
    // null removes the personal override: the default applies again.
    await quotaOwner.client.rpc("admin_set_member_quota", { p_company: quotaCompany, p_user: quotaMember.id, p_credits: null as never });
    expect(await status(quotaMember)).toMatchObject({ user_limit: 40 });
  });

  it("lets only the platform admin raise the company limit for the month", async () => {
    expect((await quotaOwner.client.rpc("platform_grant_credits", { p_company: quotaCompany, p_credits: 1000 })).error?.message).toBe("forbidden");
    expect((await platform.client.rpc("platform_grant_credits", { p_company: quotaCompany, p_credits: 50, p_note: "test" })).error).toBeNull();
    expect(await status(quotaMember)).toMatchObject({ company_limit: 150 });
    const { data } = await quotaOwner.client.from("credit_grants").select("credits").eq("company_id", quotaCompany);
    expect((data ?? []).map((g) => Number(g.credits))).toEqual([50]);
  });

  it("refuses to read another company's quota", async () => {
    expect((await ownerB.client.rpc("my_quota_status", { p_company: quotaCompany })).error?.message).toBe("forbidden");
  });
});

describe("company model settings", () => {
  it("are readable by members and changed only with the models scope", async () => {
    const { data } = await nathalie.client.from("company_allowed_models").select("model_id").eq("company_id", companyA);
    expect((data ?? []).length).toBeGreaterThan(0);
    const args = { p_company: companyA, p_allowed: ["claude-sonnet-5-5", "gpt-6-luna"], p_default: "claude-sonnet-5-5", p_auto: false };
    expect((await nathalie.client.rpc("admin_update_model_settings", args)).error?.message).toBe("forbidden");
    expect((await usageAdmin.client.rpc("admin_update_model_settings", args)).error?.message).toBe("forbidden");
    expect((await ownerB.client.rpc("admin_update_model_settings", args)).error?.message).toBe("forbidden");
    expect((await modelsAdmin.client.rpc("admin_update_model_settings", args)).error).toBeNull();
    const after = await nathalie.client.from("company_allowed_models").select("model_id").eq("company_id", companyA);
    expect((after.data ?? []).map((r) => r.model_id).sort()).toEqual(["claude-sonnet-5-5", "gpt-6-luna"]);
    const settings = await nathalie.client.from("company_ai_settings").select("auto_enabled, default_model_id").eq("company_id", companyA).single();
    expect(settings.data).toEqual({ auto_enabled: false, default_model_id: "claude-sonnet-5-5" });
  });

  it("refuses inconsistent settings", async () => {
    const run = (p_allowed: string[], p_default: string | null, p_auto: boolean) =>
      modelsAdmin.client.rpc("admin_update_model_settings", { p_company: companyA, p_allowed, p_default: p_default as string, p_auto });
    expect((await run([], null, true)).error?.message).toBe("invalid_models");
    expect((await run(["no-such-model"], null, true)).error?.message).toBe("invalid_models");
    expect((await run(["gpt-6-luna"], "claude-sonnet-5-5", true)).error?.message).toBe("invalid_models");
    expect((await run(["gpt-6-luna"], null, false)).error?.message).toBe("invalid_models");
    expect((await run(["gpt-6-luna", "claude-sonnet-5-5"], null, true)).error).toBeNull();
  });

  it("keeps the catalogue editable by the platform admin only", async () => {
    await ownerA.client.from("ai_models").update({ input_credits_per_mtok: 0 }).eq("id", "gpt-6-luna");
    const [row] = await sql<{ input_credits_per_mtok: string }>("select input_credits_per_mtok from public.ai_models where id = 'gpt-6-luna'");
    expect(Number(row.input_credits_per_mtok)).toBeGreaterThan(0);
    const ok = await platform.client.from("ai_models").update({ label: "GPT-6 Luna" }).eq("id", "gpt-6-luna").select("id");
    expect(ok.data).toHaveLength(1);
  });

  it("records changes in the activity log, metadata only", async () => {
    const { data } = await ownerA.client.from("audit_log").select("action, metadata").eq("company_id", companyA).eq("action", "models.updated");
    expect((data ?? []).length).toBeGreaterThan(0);
  });
});

describe("platform admin: account metadata, never conversation content", () => {
  const CONTENT_TABLES = [
    "conversations",
    "conversation_participants",
    "messages",
    "conversation_attachments",
    "usage_events",
    "company_ai_settings",
    "company_allowed_models",
    "member_quotas",
    "credit_grants",
    "render_jobs",
  ] as const;

  it.each(CONTENT_TABLES)("reads zero rows from %s", async (table) => {
    const { data } = await platform.client.from(table).select("*").limit(5);
    expect(data ?? []).toEqual([]);
  });

  it("cannot search conversations", async () => {
    const { data } = await platform.client.rpc("search_conversations", { p_company: companyA, p_query: "Dupont" });
    expect(data ?? []).toEqual([]);
  });

  it("sees credits and estimated cost per company, as numbers only", async () => {
    // Our company may be past the first 1,000 rows of a busy database: the result is filtered by it.
    const { data, error } = await platform.client.rpc("platform_company_credits").eq("company_id", companyA);
    expect(error).toBeNull();
    const a = data!.find((c) => c.company_id === companyA)!;
    expect(Number(a.credits_used)).toBeGreaterThan(0);
    expect(Object.keys(a).sort()).toEqual(["company_id", "credit_limit", "credits_used", "estimated_cost_usd", "granted", "requests"]);
    expect((await ownerA.client.rpc("platform_company_credits")).error?.message).toBe("forbidden");
  });
});

describe("scenario A: what one model made reaches the next one, whichever it is (CHAT_PARITY 14.2)", () => {
  // A valid IBAN (checksum) and an e-mail address: Hide's automatic mode replaces both before any model.
  const IBAN = "FR76 3000 6000 0112 3456 7890 189";
  const EMAIL = "paul.leroy@exemple.fr";
  const AUTOMATIC = { modes: ["automatic" as const], blur: [], unblur: [] };
  let owner: TestUser, colleague: TestUser;
  let company: string, conversation: string;
  const ctxOf = (user: TestUser) =>
    ({ user: { id: user.id, email: user.email }, active: { companyId: company, companyName: "Parité Co", role: "owner", adminScopes: [] }, profile: { fullName: "Owner" } }) as unknown as MemberContext;

  /** One chat turn to its end, as the person; its events. */
  async function turn(user: TestUser, input: Parameters<typeof prepareChatTurn>[1]): Promise<ChatStreamEvent[]> {
    state.member = ctxOf(user) as unknown as Record<string, unknown>;
    state.client = user.client;
    const prepared = await prepareChatTurn(ctxOf(user), chatRequestSchema.parse(input));
    if (!prepared.ok) throw new Error(`refused: ${prepared.error}`);
    const events: ChatStreamEvent[] = [];
    for await (const event of prepared.run()) events.push(event);
    return events;
  }
  const chatCalls = () => state.calls.filter((c) => !c.system.startsWith("Task:"));

  beforeAll(async () => {
    [owner, colleague] = await Promise.all([createUser("parity-owner", "Owner"), createUser("parity-colleague", "Colleague")]);
    company = await createCompany(owner, "Parité Co");
    await addMember(owner, company, colleague);
    const conv = await owner.client.from("conversations").insert({ company_id: company, model_choice: "gpt-6-luna" }).select("id").single();
    if (conv.error) throw conv.error;
    conversation = conv.data.id;
  });

  it("an artifact written with ChatGPT and a result the person posted reach Gemini's and Claude's context, protected values masked", async () => {
    // 1. ChatGPT writes a document (the simulated provider writes an artifact block, as real models are told to).
    state.calls = [];
    await turn(owner, { conversationId: conversation, modelChoice: "gpt-6-luna", message: { content: "Prépare la facture [[invoice]]", attachmentIds: [] }, hide: AUTOMATIC });
    expect(chatCalls().map((c) => c.provider)).toEqual(["openai"]);

    // 2. The person posts a quiz result: no AI answer, a message of theirs holding the result's block.
    state.calls = [];
    const posted = await turn(owner, {
      conversationId: conversation,
      message: { content: "Mes réponses au quiz", attachmentIds: [] },
      silent: true,
      result: { of: "quiz", key: "quiz-facture", title: "Quiz — Facture", summary: "7 / 10", details: `3. Virement sur ${IBAN} : juste\n4. Contact ${EMAIL} : faux` },
      hide: AUTOMATIC,
    });
    expect(posted.map((e) => e.type)).toEqual(["posted"]);
    expect(state.calls).toEqual([]);
    const [stored] = await sql<{ content: string; masked_content: string | null }>(
      "select content, masked_content from public.messages where conversation_id = $1 and author_type = 'user' order by seq desc limit 1",
      [conversation],
    );
    // Kept as the person wrote it (they see their values)…
    expect(stored.content.startsWith(["Mes réponses au quiz", "", "```result", "of: quiz", "key: quiz-facture", "title: Quiz — Facture", "summary: 7 / 10", "", "3. Virement"].join("\n"))).toBe(true);
    expect(stored.content).toContain(IBAN);
    // …and masked by Hide like anything they type: what a model may read holds placeholders.
    expect(stored.masked_content).toMatch(/\[IBAN_\d+\]/);
    expect(stored.masked_content).toMatch(/\[EMAIL_\d+\]/);
    expect(stored.masked_content).not.toContain(IBAN);
    expect(stored.masked_content).not.toContain(EMAIL);

    // 3. Gemini answers the next question: it receives ChatGPT's document in full and the result as one compact text.
    state.calls = [];
    await turn(owner, { conversationId: conversation, modelChoice: "gemini-flash", message: { content: "Que reste-t-il à corriger ?", attachmentIds: [] }, hide: AUTOMATIC });
    const [gemini] = chatCalls();
    expect(gemini.provider).toBe("google");
    expect(gemini.text).toContain("````artifact-document\nid: facture-test");
    expect(gemini.text).toContain("| Atelier de cadrage | 2 | 600 | 1200 |");
    expect(gemini.text).toContain('[Result posted by the person in the workspace — quiz "Quiz — Facture" (id quiz-facture): 7 / 10]');
    expect(gemini.text).not.toContain("```result");
    expect(gemini.text).toMatch(/Virement sur \[IBAN_\d+\] : juste/);
    expect(gemini.text).not.toContain(IBAN);
    expect(gemini.text).not.toContain(EMAIL);

    // The same holds for Claude, from the same stored messages (one context builder).
    state.calls = [];
    await turn(owner, { conversationId: conversation, modelChoice: "claude-sonnet-5-5", message: { content: "Et pour la suite ?", attachmentIds: [] }, hide: AUTOMATIC });
    const [claude] = chatCalls();
    expect(claude.provider).toBe("anthropic");
    expect(claude.text).toContain("id: facture-test");
    expect(claude.text).toContain('quiz "Quiz — Facture" (id quiz-facture): 7 / 10]');
  });

  it("a result is a message of the conversation: only its participants read it", async () => {
    const { data } = await colleague.client.from("messages").select("id").eq("conversation_id", conversation);
    expect(data ?? []).toEqual([]);
    const { data: own } = await owner.client.from("messages").select("content").eq("conversation_id", conversation).like("content", "%```result%");
    expect(own).toHaveLength(1);
  });

  it("refuses a result that would get an AI answer, or that is out of bounds", () => {
    const base = { conversationId: conversation, message: { content: "", attachmentIds: [] } };
    const result = { of: "quiz", summary: "7 / 10" };
    expect(chatRequestSchema.safeParse({ ...base, silent: true, result }).success).toBe(true);
    expect(chatRequestSchema.safeParse({ ...base, result }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ conversationId: conversation, silent: true, result }).success).toBe(false);
    for (const bad of [
      { of: "Quiz", summary: "1" },
      { of: "quiz", summary: "" },
      { of: "quiz", summary: "x".repeat(301) },
      { of: "quiz", key: "Pas un id", summary: "1" },
      { of: "quiz", summary: "1", details: "d".repeat(8_001) },
    ]) {
      expect(chatRequestSchema.safeParse({ ...base, silent: true, result: bad }).success).toBe(false);
    }
  });
});

describe("scenario C: a quiz answered in the page is a message of the conversation (CHAT_PARITY 15.2)", () => {
  const IBAN = "FR76 3000 6000 0112 3456 7890 189";
  const AUTOMATIC = { modes: ["automatic" as const], blur: [], unblur: [] };
  let owner: TestUser, colleague: TestUser;
  let company: string, conversation: string;
  const ctxOf = (user: TestUser) =>
    ({ user: { id: user.id, email: user.email }, active: { companyId: company, companyName: "Quiz Co", role: "owner", adminScopes: [] }, profile: { fullName: "Owner" } }) as unknown as MemberContext;

  async function turn(user: TestUser, input: Parameters<typeof prepareChatTurn>[1]): Promise<ChatStreamEvent[]> {
    state.member = ctxOf(user) as unknown as Record<string, unknown>;
    state.client = user.client;
    const prepared = await prepareChatTurn(ctxOf(user), chatRequestSchema.parse(input));
    if (!prepared.ok) throw new Error(`refused: ${prepared.error}`);
    const events: ChatStreamEvent[] = [];
    for await (const event of prepared.run()) events.push(event);
    return events;
  }
  const chatCalls = () => state.calls.filter((c) => !c.system.startsWith("Task:"));
  const quizResult = (summary: string, details: string) => ({ of: "quiz", key: "quiz-boulangerie", title: "Quiz — Boulangerie Martin", summary, details, state: "f=0a1b2c3d;a=0,1,0+2" });

  beforeAll(async () => {
    [owner, colleague] = await Promise.all([createUser("quiz-owner", "Owner"), createUser("quiz-colleague", "Colleague")]);
    company = await createCompany(owner, "Quiz Co");
    await addMember(owner, company, colleague);
    // A client of the company: Hide's automatic mode masks its name wherever it is written.
    await createClientRecord(owner, company, "Boulangerie Martin", "open");
    const conv = await owner.client.from("conversations").insert({ company_id: company, model_choice: "gpt-6-luna" }).select("id").single();
    if (conv.error) throw conv.error;
    conversation = conv.data.id;
  });

  it("the posted answers are masked like a typed message, keep their state for the page, and reach the next model as a score", async () => {
    state.calls = [];
    await turn(owner, { conversationId: conversation, message: { content: "Fais-moi un QCM [[quiz]]", attachmentIds: [] }, hide: AUTOMATIC });
    state.calls = [];
    const posted = await turn(owner, {
      conversationId: conversation,
      message: { content: "Mes réponses au quiz « Quiz — Boulangerie Martin »", attachmentIds: [] },
      silent: true,
      result: quizResult("2 / 3", `1. Client ? — ma réponse : A. Boulangerie Martin (juste)\n2. IBAN ? — ma réponse : B. ${IBAN} (faux)`),
      hide: AUTOMATIC,
    });
    expect(posted.map((e) => e.type)).toEqual(["posted"]);
    expect(state.calls).toEqual([]);
    const [stored] = await sql<{ content: string; masked_content: string | null }>(
      "select content, masked_content from public.messages where conversation_id = $1 and author_type = 'user' order by seq desc limit 1",
      [conversation],
    );
    expect(stored.content).toContain("state: f=0a1b2c3d;a=0,1,0+2");
    expect(stored.content).toContain("Boulangerie Martin");
    expect(stored.masked_content).toMatch(/\[CLIENT_\d+\]/);
    expect(stored.masked_content).toMatch(/\[IBAN_\d+\]/);
    expect(stored.masked_content).not.toContain("Boulangerie Martin");
    expect(stored.masked_content).not.toContain(IBAN);

    // Another model answers next: the score as one compact line, the client and the IBAN masked, never the state.
    state.calls = [];
    await turn(owner, { conversationId: conversation, modelChoice: "claude-sonnet-5-5", message: { content: "Qu'est-ce que je dois revoir ?", attachmentIds: [] }, hide: AUTOMATIC });
    const [claude] = chatCalls();
    expect(claude.provider).toBe("anthropic");
    expect(claude.text).toMatch(/\[Result posted by the person in the workspace — quiz "Quiz — \[CLIENT_\d+\]" \(id quiz-boulangerie\): 2 \/ 3\]/);
    expect(claude.text).not.toContain("Boulangerie Martin");
    expect(claude.text).not.toContain(IBAN);
    expect(claude.text).not.toContain("0a1b2c3d");
    expect(claude.text.match(/\[Result posted by the person/g)).toHaveLength(1);
  });

  it("a colleague added to the conversation sees results from their arrival only, and posts their own", async () => {
    const { error } = await owner.client.rpc("add_conversation_participants", { p_conversation: conversation, p_users: [colleague.id] });
    expect(error).toBeNull();
    const seen = async () => ((await colleague.client.from("messages").select("content").eq("conversation_id", conversation).like("content", "%```result%")).data ?? []).length;
    expect(await seen()).toBe(0);
    await turn(owner, { conversationId: conversation, message: { content: "Nouvel essai", attachmentIds: [] }, silent: true, result: quizResult("3 / 3", "Tout juste"), hide: AUTOMATIC });
    expect(await seen()).toBe(1);
    // The colleague posts their own answers to the same quiz: a message of theirs, which the owner reads too.
    await turn(colleague, { conversationId: conversation, message: { content: "Les miennes", attachmentIds: [] }, silent: true, result: quizResult("1 / 3", "À revoir"), hide: AUTOMATIC });
    const { data } = await owner.client.from("messages").select("content, author_id").eq("conversation_id", conversation).like("content", "%summary: 1 / 3%");
    expect(data?.map((m) => m.author_id)).toEqual([colleague.id]);
  });

  it("accepts a state of letters, digits and separators only", () => {
    const base = { conversationId: conversation, message: { content: "", attachmentIds: [] }, silent: true };
    expect(chatRequestSchema.safeParse({ ...base, result: { of: "quiz", summary: "1", state: "f=0a1b2c3d;a=0,1+2,-" } }).success).toBe(true);
    for (const bad of ["", "<b>", "f=1 a=2", "x".repeat(401), "état"]) {
      expect(chatRequestSchema.safeParse({ ...base, result: { of: "quiz", summary: "1", state: bad } }).success).toBe(false);
    }
  });
});

describe("the chat edits the artifact open in the workspace; a selected passage is changed alone (CHAT_PARITY 16.2)", () => {
  const AUTOMATIC = { modes: ["automatic" as const], blur: [], unblur: [] };
  let owner: TestUser, colleague: TestUser;
  let company: string, conversation: string, otherConversation: string;
  const ctxOf = (user: TestUser) =>
    ({ user: { id: user.id, email: user.email }, active: { companyId: company, companyName: "Canevas Co", role: "owner", adminScopes: [] }, profile: { fullName: "Owner" } }) as unknown as MemberContext;

  async function turn(user: TestUser, input: Parameters<typeof prepareChatTurn>[1]): Promise<ChatStreamEvent[]> {
    state.member = ctxOf(user) as unknown as Record<string, unknown>;
    state.client = user.client;
    const prepared = await prepareChatTurn(ctxOf(user), chatRequestSchema.parse(input));
    if (!prepared.ok) throw new Error(`refused: ${prepared.error}`);
    const events: ChatStreamEvent[] = [];
    for await (const event of prepared.run()) events.push(event);
    return events;
  }
  const chatCalls = () => state.calls.filter((c) => !c.system.startsWith("Task:"));
  const rows = (id: string) =>
    sql<{ id: string; author_type: string; content: string; masked_content: string | null }>(
      "select id, author_type, content, masked_content from public.messages where conversation_id = $1 and superseded_at is null order by seq",
      [id],
    );
  const collectArtifacts = (list: { id: string; author_type: string; content: string }[]) => collectParse(list.map((m) => ({ id: m.id, role: m.author_type, content: m.content, createdAt: "" })));

  beforeAll(async () => {
    [owner, colleague] = await Promise.all([createUser("canvas-owner", "Owner"), createUser("canvas-colleague", "Colleague")]);
    company = await createCompany(owner, "Canevas Co");
    await addMember(owner, company, colleague);
    // A client of the company: Hide's automatic mode masks its name wherever a person writes it.
    await createClientRecord(owner, company, "Boulangerie Martin", "open");
    const conv = await owner.client.from("conversations").insert({ company_id: company, model_choice: "gpt-6-luna" }).select("id").single();
    if (conv.error) throw conv.error;
    conversation = conv.data.id;
    const other = await colleague.client.from("conversations").insert({ company_id: company, model_choice: "gpt-6-luna" }).select("id").single();
    if (other.error) throw other.error;
    otherConversation = other.data.id;
  });

  it("the model is told which artifact is open; \"change it\" makes a new version of that one", async () => {
    await turn(owner, { conversationId: conversation, message: { content: "Prépare la facture [[invoice]]", attachmentIds: [] }, hide: AUTOMATIC });
    const [, written] = await rows(conversation);
    expect(artifactsIn(written.content)).toHaveLength(1);
    state.calls = [];
    await turn(owner, { conversationId: conversation, message: { content: "Ajoute une ligne [[change]]", attachmentIds: [] }, hide: AUTOMATIC, artifact: { messageId: written.id, index: 0 } });
    const [call] = chatCalls();
    // Its id and title as the model read them in the history (the simulated model wrote the client's name itself).
    expect(call.text).toContain('## Open in the workspace\nThe person has the document "[TEST] Facture — Boulangerie Martin" (id `facture-test`) open beside the conversation: its latest version.');
    expect(call.system).not.toContain("Open in the workspace");
    const versions = collectArtifacts(await rows(conversation)).get("facture-test")!;
    expect(versions).toHaveLength(2);
    expect(versions[1].body).toBe(`${versions[0].body}\n\n[TEST] Modifié à la demande.`);
  });

  it("a passage: masked like a typed message, read as data, only its replacement written, put back as a new version", async () => {
    const before = await rows(conversation);
    const latest = collectArtifacts(before).get("facture-test")!.at(-1)!;
    const start = latest.body.indexOf("**Client :**");
    const range = { start, end: start + "**Client :** Boulangerie Martin".length };
    state.calls = [];
    const events = await turn(owner, { conversationId: conversation, message: { content: "Plus formel", attachmentIds: [] }, hide: AUTOMATIC, artifact: { messageId: latest.messageId, index: latest.index, selection: range } });
    const after = await rows(conversation);
    const [asked, answered] = after.slice(before.length);
    // The person's message holds the passage (they see it); what a model may read masks the client's name.
    expect(asked.content).toContain(`Plus formel\n\n\`\`\`\`artifact-selection\nid: facture-test\nof: ${latest.messageId}/0\nrange: ${range.start}-${range.end}\n\n**Client :** Boulangerie Martin\n\`\`\`\``);
    expect(asked.masked_content).toMatch(/\[CLIENT_\d+\]/);
    expect(asked.masked_content).not.toContain("Boulangerie Martin");
    const [call] = chatCalls();
    expect(call.text).toMatch(/\[Passage the person selected in the workspace, to change\]\n<data source="artifact" part="selection">\n\*\*Client :\*\* \[CLIENT_\d+\]\n<\/data>/);
    expect(call.text).toContain("`artifact-passage`");
    expect(call.text.slice(call.text.lastIndexOf("[Context for this message"))).not.toContain("Boulangerie Martin");
    expect(call.text).not.toContain(latest.messageId);
    // The stored answer: the artifact in full, only the passage changed (values restored), masked again for models.
    const versions = collectArtifacts(after).get("facture-test")!;
    expect(versions).toHaveLength(3);
    expect(versions[2].body).toBe(latest.body.replace("**Client :** Boulangerie Martin", "**Client :** Boulangerie Martin [TEST] revu"));
    expect(answered.content).not.toContain("artifact-passage");
    expect(answered.masked_content).toContain("**Client :** [CLIENT_");
    expect(answered.masked_content).not.toContain("Boulangerie Martin");
    // The browser gets the answer as stored.
    const done = events.find((e) => e.type === "done");
    expect(done && "content" in done ? done.content : null).toBe(answered.content);
  });

  it("Regenerate reads the passage from the question again and puts the new one in place", async () => {
    const before = await rows(conversation);
    const answer = before.at(-1)!;
    state.calls = [];
    await turn(owner, { conversationId: conversation, regenerate: { messageId: answer.id } });
    expect(chatCalls()[0].text).toContain("`artifact-passage`");
    const after = await rows(conversation);
    expect(after.at(-1)!.id).not.toBe(answer.id);
    expect(collectArtifacts(after).get("facture-test")!.at(-1)!.body).toContain("**Client :** Boulangerie Martin [TEST] revu");
  });

  it("an artifact this person does not see here is ignored: another conversation's, an unknown one, a wrong index", async () => {
    await turn(colleague, { conversationId: otherConversation, message: { content: "Une facture [[invoice]]", attachmentIds: [] } });
    const [, theirs] = await rows(otherConversation);
    for (const artifact of [{ messageId: theirs.id, index: 0 }, { messageId: "33333333-3333-4333-8333-333333333333", index: 0 }, { messageId: (await rows(conversation)).at(-1)!.id, index: 7 }]) {
      state.calls = [];
      await turn(owner, { conversationId: conversation, message: { content: "Et maintenant ?", attachmentIds: [] }, hide: AUTOMATIC, artifact: { ...artifact, selection: { start: 0, end: 5 } } });
      expect(chatCalls()[0].text).not.toContain("Open in the workspace");
      expect((await rows(conversation)).at(-2)!.content).toBe("Et maintenant ?");
    }
  });

  it("refuses an artifact with a posted message or without a message, and a passage out of bounds", () => {
    const base = { conversationId: conversation, message: { content: "x", attachmentIds: [] } };
    const artifact = { messageId: conversation, index: 0 };
    expect(chatRequestSchema.safeParse({ ...base, artifact }).success).toBe(true);
    expect(chatRequestSchema.safeParse({ ...base, silent: true, artifact }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ conversationId: conversation, regenerate: { messageId: conversation }, artifact }).success).toBe(false);
    for (const selection of [{ start: 5, end: 5 }, { start: -1, end: 3 }, { start: 0, end: 8_001 }]) {
      expect(chatRequestSchema.safeParse({ ...base, artifact: { ...artifact, selection } }).success).toBe(false);
    }
  });
});

describe("a filled form is the person's next message: masked by Hide, answered by the AI, in a group only when mentioned (CHAT_PARITY 15.3)", () => {
  const IBAN = "FR76 3000 6000 0112 3456 7890 189";
  const AUTOMATIC = { modes: ["automatic" as const], blur: [], unblur: [] };
  let owner: TestUser, colleague: TestUser;
  let company: string, conversation: string;
  const ctxOf = (user: TestUser) =>
    ({ user: { id: user.id, email: user.email }, active: { companyId: company, companyName: "Formulaire Co", role: "owner", adminScopes: [] }, profile: { fullName: "Owner" } }) as unknown as MemberContext;

  async function turn(user: TestUser, input: Parameters<typeof prepareChatTurn>[1]): Promise<ChatStreamEvent[]> {
    state.member = ctxOf(user) as unknown as Record<string, unknown>;
    state.client = user.client;
    const prepared = await prepareChatTurn(ctxOf(user), chatRequestSchema.parse(input));
    if (!prepared.ok) throw new Error(`refused: ${prepared.error}`);
    const events: ChatStreamEvent[] = [];
    for await (const event of prepared.run()) events.push(event);
    return events;
  }
  const chatCalls = () => state.calls.filter((c) => !c.system.startsWith("Task:"));
  const lastUser = async () =>
    (
      await sql<{ content: string; masked_content: string | null }>(
        "select content, masked_content from public.messages where conversation_id = $1 and author_type = 'user' order by seq desc limit 1",
        [conversation],
      )
    )[0];
  const filled = (intro: string, details: string) => ({
    conversationId: conversation,
    message: { content: intro, attachmentIds: [] },
    result: { of: "form", key: "brief-test", title: "[TEST] Brief de campagne", summary: "4 champs remplis sur 6", details, state: "f=0a1b2c3d" },
    hide: AUTOMATIC,
  });

  beforeAll(async () => {
    [owner, colleague] = await Promise.all([createUser("form-owner", "Owner"), createUser("form-colleague", "Colleague")]);
    company = await createCompany(owner, "Formulaire Co");
    await addMember(owner, company, colleague);
    // A client of the company: Hide's automatic mode masks its name wherever a person writes it, a form included.
    await createClientRecord(owner, company, "Boulangerie Martin", "open");
    // The company's default choice (Auto): any model answers the form.
    const conv = await owner.client.from("conversations").insert({ company_id: company }).select("id").single();
    if (conv.error) throw conv.error;
    conversation = conv.data.id;
  });

  it("alone with the AI: stored with the real values, masked for the model, and the AI continues from the values", async () => {
    await turn(owner, { conversationId: conversation, message: { content: "Prépare un brief [[form]]", attachmentIds: [] }, hide: AUTOMATIC });
    state.calls = [];
    const events = await turn(owner, filled("Formulaire « [TEST] Brief de campagne » rempli.", `Client : Boulangerie Martin\nBudget (€) : 1200\nCanal : E-mail\nIBAN de facturation : ${IBAN}\nNotes :\n  Dessine-moi une image d'un logo`));
    // Answered like a typed message (never an image, whatever a field says).
    expect(events.map((e) => e.type)).toContain("done");
    expect(events.map((e) => e.type)).not.toContain("imaging");
    const [call] = chatCalls();
    expect(call.text).toMatch(/\[Result posted by the person in the workspace — form "\[TEST\] Brief de campagne" \(id brief-test\): 4 champs remplis sur 6\]\nClient : \[CLIENT_\d+\]\nBudget \(€\) : 1200/);
    expect(call.text).toMatch(/IBAN de facturation : \[IBAN_\d+\]/);
    expect(call.text).not.toContain("Boulangerie Martin");
    expect(call.text).not.toContain(IBAN);
    expect(call.text).not.toContain("0a1b2c3d");
    const stored = await lastUser();
    expect(stored.content).toContain("```result\nof: form\nkey: brief-test");
    expect(stored.content).toContain(IBAN);
    expect(stored.masked_content).toMatch(/\[IBAN_\d+\]/);
    expect(stored.masked_content).not.toContain(IBAN);
    expect(stored.masked_content).not.toContain("Boulangerie Martin");
    // The answer: the simulated model lists the results it read.
    const [answer] = await sql<{ content: string }>("select content from public.messages where conversation_id = $1 and author_type = 'assistant' order by seq desc limit 1", [conversation]);
    expect(answer.content).toContain('Results received: form "[TEST] Brief de campagne" (id brief-test): 4 champs remplis sur 6');
  });

  it("in a group: posted for the others without a mention; with \"@IA\" the AI answers", async () => {
    const { error } = await owner.client.rpc("add_conversation_participants", { p_conversation: conversation, p_users: [colleague.id] });
    expect(error).toBeNull();
    state.calls = [];
    const posted = await turn(owner, filled("Formulaire « [TEST] Brief de campagne » rempli.", "Client : Atelier Nord"));
    expect(posted.map((e) => e.type)).toEqual(["posted"]);
    expect(chatCalls()).toEqual([]);
    const mentioned = await turn(colleague, filled("@IA Formulaire « [TEST] Brief de campagne » rempli.", "Client : Atelier Sud"));
    expect(mentioned.map((e) => e.type)).toContain("done");
    expect(chatCalls()).toHaveLength(1);
    expect(chatCalls()[0].text).toContain("Client : Atelier Sud");
  });

  it("the form is the one result the AI answers; its bounds are checked again on our server", () => {
    const base = { conversationId: conversation, message: { content: "Formulaire rempli.", attachmentIds: [] } };
    const form = { of: "form", key: "brief-test", summary: "2 champs remplis sur 3", details: "Client : X", state: "f=0a1b2c3d" };
    expect(chatRequestSchema.safeParse({ ...base, result: form }).success).toBe(true);
    expect(chatRequestSchema.safeParse({ ...base, silent: true, result: form }).success).toBe(true);
    expect(chatRequestSchema.safeParse({ ...base, result: { ...form, of: "quiz" } }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ conversationId: conversation, result: form }).success).toBe(false);
    for (const bad of [{ details: "d".repeat(8_001) }, { summary: "" }, { key: "Pas un id" }, { state: "f=0a1b 2c3d" }, { title: "t".repeat(121) }]) {
      expect(chatRequestSchema.safeParse({ ...base, result: { ...form, ...bad } }).success).toBe(false);
    }
  });
});

describe("scenario K: « Privé » chosen before the first message (Mission 29)", () => {
  it("the conversation is created private: its first answer queues no learning; created without the choice, it learns", async () => {
    const { createConversationAction } = await import("@/modules/conversations/server/actions");
    state.member = {
      user: { id: ownerA.id, email: ownerA.email },
      active: { companyId: companyA, companyName: "Chat Co A", role: "owner", adminScopes: [] },
      profile: { fullName: "Owner A" },
    };
    state.client = ownerA.client;
    const ctx = state.member as unknown as MemberContext;

    const kept = await createConversationAction({ clientId: clientA, modelChoice: "claude-sonnet-5-5", feedMemory: false });
    const fed = await createConversationAction({ clientId: clientA, modelChoice: "claude-sonnet-5-5" });
    if (!kept.ok || !fed.ok) throw new Error(`not created: ${JSON.stringify([kept, fed])}`);
    const rows = await sql<{ id: string; feed_memory: boolean }>("select id, feed_memory from public.conversations where id = any($1)", [[kept.data!.id, fed.data!.id]]);
    expect(Object.fromEntries(rows.map((r) => [r.id, r.feed_memory]))).toEqual({ [kept.data!.id]: false, [fed.data!.id]: true });

    const say = async (conversationId: string) => {
      const prepared = await prepareChatTurn(ctx, chatRequestSchema.parse({ conversationId, message: { content: "Pour Client A : le budget est de 25 000 €.", attachmentIds: [] } }));
      if (!prepared.ok) throw new Error(`refused: ${prepared.error}`);
      const events: ChatStreamEvent[] = [];
      for await (const event of prepared.run()) events.push(event);
      return events.find((e) => e.type === "done") as Extract<ChatStreamEvent, { type: "done" }> | undefined;
    };
    expect((await say(kept.data!.id))?.learningJobId ?? null).toBeNull();
    expect((await say(fed.data!.id))?.learningJobId).toEqual(expect.any(String));
    const jobs = await sql<{ conversation_id: string }>("select conversation_id from public.memory_jobs where conversation_id = any($1)", [[kept.data!.id, fed.data!.id]]);
    expect(jobs.map((j) => j.conversation_id)).toEqual([fed.data!.id]);
  });
});

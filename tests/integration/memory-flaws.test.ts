import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addMember, createClientRecord, createCompany, createUser, serviceClient, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";
import type { ChatStreamEvent } from "@/modules/conversations/stream-events";

/**
 * The flaws an independent review of the memory found (docs/CONSCIOUSNESS.md §11, 2026-12-23), each with the way in
 * that was open: real local database, real users and RLS; the one-shot model is played here, the chat's provider calls
 * are recorded.
 *
 * Company "Orion": Owner; Alice on the restricted client Atlas; Bob on nothing restricted.
 */

vi.stubEnv("AI_FAKE_PROVIDER", "true");
type Task = { system: string; user: string; modelChoice?: string; blockedProviders?: readonly string[] };
const state = vi.hoisted(() => ({
  member: null as null | Record<string, unknown>,
  client: null as unknown,
  tasks: [] as { system: string; user: string; modelChoice?: string; blockedProviders?: readonly string[] }[],
  answer: "[]" as string | ((task: { user: string }) => string),
  error: null as null | ((task: { blockedProviders?: readonly string[] }) => string | null),
  calls: [] as { provider: string; text: string }[],
  embedded: [] as string[],
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member }));
vi.mock("@/i18n/request", () => ({ resolveLocale: async () => "fr", default: () => ({}) }));
vi.mock("@/modules/memory/server/ai-tasks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/memory/server/ai-tasks")>()),
  runMemoryTask: vi.fn(async (_s: unknown, _c: unknown, task: Task) => {
    state.tasks.push(task);
    const error = state.error?.(task);
    return error ? { ok: false, error } : { ok: true, text: typeof state.answer === "string" ? state.answer : state.answer(task) };
  }),
}));
vi.mock("@/modules/providers/server/embeddings", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/providers/server/embeddings")>();
  return { ...real, embedTexts: (texts: string[], ...rest: unknown[]) => (state.embedded.push(...texts), (real.embedTexts as (...a: unknown[]) => unknown)(texts, ...rest)) };
});
vi.mock("@/modules/providers/server/registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/providers/server/registry")>();
  return {
    ...real,
    getProvider: (id: Parameters<typeof real.getProvider>[0]) => {
      const provider = real.getProvider(id);
      return {
        ...provider,
        stream: (request: Parameters<typeof provider.stream>[0], signal: AbortSignal) => {
          state.calls.push({ provider: id, text: `${request.system}\n${request.messages.map((m) => m.content.map((p) => (p.type === "text" ? p.text : "")).join("")).join("\n")}` });
          return provider.stream(request, signal);
        },
      };
    },
  };
});

const { runLearningJob } = await import("@/modules/memory/server/learning");
const { askConscienceAction } = await import("@/modules/memory/server/assistant-actions");
const { deleteEntryAction, suggestFromConversationAction, updateEntryAction } = await import("@/modules/memory/server/actions");
const { usedMemoryAction, learnedFactsAction } = await import("@/modules/memory/server/consciousness-actions");
const { consciousnessOverview } = await import("@/modules/memory/server/knowledge");
const { listMemorySpaces } = await import("@/modules/memory/server/queries");
const { prepareChatTurn } = await import("@/modules/conversations/server/chat-service");
const { getConversation } = await import("@/modules/conversations/server/queries");
const { draftConversationHandover } = await import("@/modules/collaboration/server/handover");

let owner: TestUser, alice: TestUser, bob: TestUser;
let company: string, atlas: string, atlasSpace: string, companySpace: string;

const ctxOf = (user: TestUser) =>
  ({ user: { id: user.id, email: user.email }, active: { companyId: company, companyName: "Orion", role: "member", adminScopes: [] }, profile: { fullName: user.email } }) as unknown as MemberContext;
const db = (user: TestUser) => user.client as unknown as UserClient;
function as(user: TestUser) {
  state.member = ctxOf(user) as unknown as Record<string, unknown>;
  state.client = user.client;
}
type Exchange = Parameters<typeof askConscienceAction>[0]["history"];
async function conscience(user: TestUser, message: string, history: Exchange = []) {
  as(user);
  const result = await askConscienceAction({ message, history });
  if (!result.ok) throw new Error(result.error);
  return result.turn;
}
const entry = async (space: string, content: string, over: Record<string, unknown> = {}) => {
  const row = { title: content.slice(0, 60), subject_key: null, attributes: {}, author_id: owner.id, updated_at: new Date().toISOString(), ...over } as Record<string, unknown>;
  const [{ id }] = await sql<{ id: string }>(
    "insert into public.memory_entries (space_id, title, content, kind, subject_key, attributes, source_type, author_id, updated_at) values ($1,$2,$3,'fact',$4,$5,'manual',$6,$7) returning id",
    [space, row.title, content, row.subject_key, JSON.stringify(row.attributes), row.author_id, row.updated_at],
  );
  return id;
};
/** One value after another on a subject: each replaces the one before. */
async function versions(space: string, key: string, contents: string[]) {
  const ids: string[] = [];
  for (const content of contents) ids.push(await entry(space, content, { subject_key: key }));
  for (let i = 0; i < ids.length - 1; i++) await sql("update public.memory_entries set status = 'superseded', superseded_by = $2, superseded_at = now() where id = $1", [ids[i], ids[i + 1]]);
  return ids;
}
const active = async (space: string, key: string) => (await sql<{ content: string }>("select content from public.memory_entries where space_id = $1 and subject_key = $2 and status = 'active' order by created_at", [space, key])).map((r) => r.content);
const conversation = async (user: TestUser, clientId: string | null, model = "claude-sonnet-5-5") => {
  const { data, error } = await user.client.from("conversations").insert({ company_id: company, client_id: clientId, model_choice: model }).select("id").single();
  if (error) throw error;
  return data.id;
};
async function exchange(user: TestUser, conversationId: string, text: string, meta: object = {}) {
  const q = await user.client.from("messages").insert({ conversation_id: conversationId, content: text }).select("id").single();
  if (q.error) throw q.error;
  const a = await serviceClient()
    .from("messages")
    .insert({ conversation_id: conversationId, author_type: "assistant", content: "Noté.", provider: "anthropic", model_id: "claude-sonnet-5-5", status: "complete", context_meta: meta as never })
    .select("id")
    .single();
  if (a.error) throw a.error;
  return { question: q.data.id, answer: a.data.id };
}
async function learn(user: TestUser, answerId: string, facts: unknown[]) {
  const { data: jobId, error } = await user.client.rpc("enqueue_memory_job", { p_message: answerId });
  if (error) throw error;
  state.answer = JSON.stringify(facts);
  return { jobId: jobId!, outcome: jobId ? await runLearningJob(db(user), ctxOf(user), jobId) : null };
}
const learned = (o: Record<string, unknown>) => ({ kind: "fact", stated_by: "user", about: "client", confidence: 0.9, attributes: {}, title: "Budget", key: "budget", ...o });
const filed = (o: Record<string, unknown>) => ({ memory: null, replaces: null, kind: "fact", key: "subject", title: "Titre", content: "", confidence: 0.95, attributes: {}, ...o });
const block = (space: string, providers: string[]) => sql("update public.memory_spaces set blocked_providers = $2 where id = $1", [space, `{${providers.join(",")}}`]);
async function turn(user: TestUser, input: Parameters<typeof prepareChatTurn>[1]) {
  as(user);
  const prepared = await prepareChatTurn(ctxOf(user), input);
  if (!prepared.ok) throw new Error(`refused: ${prepared.error}`);
  const events: ChatStreamEvent[] = [];
  for await (const event of prepared.run()) events.push(event);
  return events;
}
const NO_HIDE = { modes: [] as never[], blur: [], unblur: [] };

beforeAll(async () => {
  [owner, alice, bob] = await Promise.all(["owner", "alice", "bob"].map((n) => createUser(`mf-${n}`, n)));
  company = await createCompany(owner, "Orion");
  for (const u of [alice, bob]) await addMember(owner, company, u);
  atlas = await createClientRecord(owner, company, "Atlas Conseil", "restricted");
  const { error } = await owner.client.from("client_assignments").insert({ client_id: atlas, company_id: company, user_id: alice.id });
  if (error) throw error;
  [{ id: atlasSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [atlas]);
  [{ id: companySpace }] = await sql<{ id: string }>("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [company]);
  await sql("insert into public.company_hide_settings (company_id, default_modes, auto_categories) values ($1, '{}', '{}') on conflict (company_id) do update set default_modes = '{}'", [company]);
});
beforeEach(() => {
  state.tasks = [];
  state.calls = [];
  state.embedded = [];
  state.answer = "[]";
  state.error = null;
});

describe("the history of a fact when versions are deleted", () => {
  it("deleting a version already replaced leaves the current value alone: the oldest does not come back beside it", async () => {
    const [first, second, third] = await versions(atlasSpace, "gate", ["Portail : 1111", "Portail : 2222", "Portail : 3333"]);
    as(alice);
    expect(await deleteEntryAction({ entryId: second })).toEqual({ ok: true });
    expect(await active(atlasSpace, "gate")).toEqual(["Portail : 3333"]);
    // The history closes over it: undoing the current value brings the first one back.
    expect((await sql<{ superseded_by: string }>("select superseded_by from public.memory_entries where id = $1", [first]))[0].superseded_by).toBe(third);
    expect(await deleteEntryAction({ entryId: third })).toEqual({ ok: true });
    expect(await active(atlasSpace, "gate")).toEqual(["Portail : 1111"]);
  });

  it("several versions deleted at once (an earlier message edited, a memory forgotten) bring back what came before them", async () => {
    const conv = await conversation(alice, atlas);
    await versions(atlasSpace, "budget", ["Le budget est de 10 000 €."]);
    const one = await exchange(alice, conv, "Le budget passe à 20 000 €");
    await learn(alice, one.answer, [learned({ content: "Le budget est de 20 000 €.", attributes: { amount: 20000 } })]);
    const two = await exchange(alice, conv, "Le budget passe à 30 000 €");
    await learn(alice, two.answer, [learned({ content: "Le budget est de 30 000 €.", attributes: { amount: 30000 } })]);
    expect(await active(atlasSpace, "budget")).toEqual(["Le budget est de 30 000 €."]);
    expect((await alice.client.rpc("rewind_conversation", { p_message: one.question })).error).toBeNull();
    expect(await active(atlasSpace, "budget")).toEqual(["Le budget est de 10 000 €."]);
  });

  it("a client and a project whose memory holds a replaced fact can be deleted for good", async () => {
    const gone = await createClientRecord(owner, company, "Client parti", "open");
    const [{ id: space }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [gone]);
    await versions(space, "budget", ["Budget : 1 000 €", "Budget : 2 000 €", "Budget : 3 000 €"]);
    await owner.client.from("clients").update({ archived_at: new Date().toISOString() }).eq("id", gone);
    expect((await owner.client.rpc("delete_client", { p_client: gone, p_confirm_name: "Client parti" })).error).toBeNull();
    expect(await sql("select id from public.memory_entries where space_id = $1", [space])).toEqual([]);
  });
});

describe("what other people learn from an answer", () => {
  it("the name of a memory left out of an answer never reaches someone who may not know it", async () => {
    await entry(atlasSpace, "Atlas prépare un rachat confidentiel.");
    await block(atlasSpace, ["openai"]);
    try {
      const conv = await conversation(alice, null, "gpt-6-luna");
      const events = await turn(alice, { conversationId: conv, message: { content: "Quelle est notre politique de congés ?", attachmentIds: [] }, hide: NO_HIDE });
      const done = events.at(-1) as Extract<ChatStreamEvent, { type: "done" }>;
      expect(done.memory?.blocked).toEqual([{ spaceId: atlasSpace, kind: "client" }]);
      const [{ id: answer }] = await sql<{ id: string }>("select id from public.messages where conversation_id = $1 and author_type = 'assistant'", [conv]);
      // An answer written before kept the name: it is not sent to the page either.
      await sql("update public.messages set context_meta = jsonb_set(context_meta, '{memory,blocked,0,clientName}', '\"Atlas Conseil\"') where id = $1", [answer]);
      const { error } = await alice.client.rpc("add_conversation_participants", { p_conversation: conv, p_users: [bob.id], p_from_seq: 1 });
      expect(error).toBeNull();
      as(bob);
      const page = await getConversation(conv);
      expect(page!.messages.some((m) => m.role === "assistant")).toBe(true);
      expect(JSON.stringify(page)).not.toContain("Atlas");
      expect((await usedMemoryAction({ messageId: answer }))!.blocked).toEqual([]);
      as(alice);
      expect((await usedMemoryAction({ messageId: answer }))!.blocked).toEqual([{ kind: "client", clientName: "Atlas Conseil" }]);
    } finally {
      await block(atlasSpace, []);
    }
  });

  it("a client's facts never go to the company's memory because the person may not write in the client's", async () => {
    const conv = await conversation(owner, atlas);
    await exchange(owner, conv, "Atlas veut une remise de 20 %");
    state.answer = JSON.stringify([{ title: "Remise", content: "Atlas veut une remise de 20 %." }]);
    as(owner);
    expect(await suggestFromConversationAction({ conversationId: conv })).toMatchObject({ ok: true, where: { kind: "client", name: "Atlas Conseil" }, suggestions: [{ spaceId: atlasSpace }] });
    const reader = await conversation(alice, atlas);
    await exchange(alice, reader, "Atlas veut une remise de 20 %");
    vi.spyOn(alice.client, "rpc").mockImplementationOnce(((name: string, args: object) => {
      vi.mocked(alice.client.rpc).mockRestore();
      const query = alice.client.rpc(name as never, args as never) as unknown as { order: (c: string) => { range: (a: number, b: number) => Promise<{ data: Record<string, unknown>[] }> } };
      // Alice as someone who reads Atlas and writes in the company's memory only.
      return { order: (c: string) => ({ range: async (a: number, b: number) => ({ data: (await query.order(c).range(a, b)).data.map((r) => ({ ...r, can_write: r.kind === "company" })), error: null }) }) };
    }) as never);
    as(alice);
    expect(await suggestFromConversationAction({ conversationId: reader })).toEqual({ ok: false, error: "no_target" });
  });
});

describe("a memory kept away from an AI provider stays away", () => {
  it("also when an earlier answer of Conscience quoted it and the next question is about something else", async () => {
    await entry(atlasSpace, "Le code interne d'Atlas est ZX-81.");
    await block(atlasSpace, ["openai"]);
    try {
      state.answer = JSON.stringify({ reply: "Le code interne est ZX-81 [S1].", facts: [], forget: [] });
      const first = await conscience(alice, "Quel est le code interne d'Atlas ?");
      expect(first.read).toEqual([atlasSpace]);
      const history = [{ message: "Quel est le code interne d'Atlas ?", reply: first.reply, read: first.read }];
      state.answer = JSON.stringify({ reply: "Je ne sais pas.", facts: [], forget: [] });
      await conscience(alice, "Autre sujet : combien de jours de congés avons-nous chaque année dans la société ?", history);
      expect(state.tasks.at(-1)!.user).toContain("ZX-81");
      expect(state.tasks.at(-1)!.blockedProviders).toEqual(["openai"]);
      // No other model available: that exchange is left out.
      state.error = (task) => (task.blockedProviders?.length ? "provider_restricted" : null);
      await conscience(alice, "Autre sujet : combien de jours de congés avons-nous chaque année dans la société ?", history);
      expect(state.tasks.at(-1)!.user).not.toMatch(/ZX-81|Atlas/);
    } finally {
      await block(atlasSpace, []);
    }
  });

  it("what a person says about it is not sent either, to a model or to be searched by meaning", async () => {
    await block(atlasSpace, ["openai"]);
    try {
      state.error = (task) => (task.blockedProviders?.length ? "provider_restricted" : null);
      const said = await conscience(alice, "Retiens que le nouveau directeur d'Atlas s'appelle Hugo Valmont");
      expect(said).toMatchObject({ reply: null, outcomes: [], withheld: [{ spaceId: atlasSpace, name: "Atlas Conseil" }] });
      expect(state.tasks.every((task) => task.blockedProviders?.includes("openai"))).toBe(true);
      expect(state.embedded.join(" ")).not.toContain("Valmont");
    } finally {
      await block(atlasSpace, []);
    }
  });

  it("the titles colleagues wrote in the company's memory are left out like the memory itself, and only current ones are used", async () => {
    await entry(companySpace, "Le virement part le 5 du mois.", { title: "Virement des salaires le 5", author_id: bob.id });
    const [old] = await versions(companySpace, "vat", ["Taux de TVA appliqué : 19,6 %", "Taux de TVA appliqué : 20 %"]);
    await sql("update public.memory_entries set author_id = $2 where id = $1", [old, bob.id]);
    const ask = async (model: string) => {
      state.calls = [];
      await turn(alice, { conversationId: await conversation(alice, null, model), message: { content: "Comment rédiger une bonne annonce de recrutement pour un poste commercial ?", attachmentIds: [] }, hide: NO_HIDE });
      return state.calls.map((c) => c.text).join("\n");
    };
    const sent = await ask("gpt-6-luna");
    expect(sent).toContain("Virement des salaires le 5");
    expect(sent).not.toContain("19,6");
    await block(companySpace, ["openai"]);
    try {
      expect(await ask("gpt-6-luna")).not.toContain("Virement des salaires");
    } finally {
      await block(companySpace, []);
    }
  });

  it("a one-shot task over a conversation whose answers used it goes to an allowed model", async () => {
    const used = await entry(atlasSpace, "Atlas change d'adresse en mars.");
    const conv = await conversation(alice, atlas, "gpt-6-luna");
    await exchange(alice, conv, "Que sait-on d'Atlas ?", { memory: { used: [{ t: "e", id: used, s: atlasSpace, r: "search" }], recent: 0, waitedMs: 0, pending: 0, blocked: [], ms: 1 } });
    await block(atlasSpace, ["openai"]);
    try {
      as(alice);
      await suggestFromConversationAction({ conversationId: conv });
      await draftConversationHandover(db(alice), ctxOf(alice), conv);
      expect(state.tasks.map((task) => task.blockedProviders)).toEqual([["openai"], ["openai"]]);
    } finally {
      await block(atlasSpace, []);
    }
  });

  it("learning: another provider than the answer's never takes over with this memory's facts", async () => {
    await block(atlasSpace, ["openai", "anthropic"]);
    try {
      const conv = await conversation(alice, atlas);
      const { answer } = await exchange(alice, conv, "Atlas ferme en août");
      await learn(alice, answer, []);
      expect(state.tasks.at(-1)!.blockedProviders).toEqual(["openai"]);
    } finally {
      await block(atlasSpace, []);
    }
  });
});

describe("the write rules see the whole memory", () => {
  it("a new value replaces an old entry however many facts came since, learned or told to Conscience", async () => {
    const open = await createClientRecord(owner, company, "Maison Vega", "open");
    const [{ id: space }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [open]);
    const old = "2026-01-01T00:00:00Z";
    await entry(space, "Le budget de Vega est de 48 000 €.", { subject_key: "budget", attributes: { amount: 48000 }, updated_at: old });
    const phone = await entry(space, "Le standard de Vega répond de 9 h à 17 h.", { subject_key: "opening_hours", updated_at: old });
    await sql("insert into public.memory_entries (space_id, title, content, kind, subject_key, source_type, author_id) select $1, 'Note ' || i, 'Vega, dossier numéro ' || i || ' classé.', 'fact', 'note_' || i, 'manual', $2 from generate_series(1, 80) i", [space, owner.id]);
    const conv = await conversation(alice, open);
    const { answer } = await exchange(alice, conv, "Le budget de Vega passe à 52 000 €");
    const { outcome } = await learn(alice, answer, [learned({ content: "Le budget de Vega est de 52 000 €.", attributes: { amount: 52000 } })]);
    expect(outcome).toMatchObject({ learned: 1, superseded: 1 });
    expect(await active(space, "budget")).toEqual(["Le budget de Vega est de 52 000 €."]);

    // Conscience: the model points at the passage, under another key.
    state.answer = (task) => JSON.stringify({ facts: [filed({ replaces: /\[(S\d+)\]<data[^>]*>\n[^\n]*standard de Vega/.exec(task.user)?.[1], key: "switchboard", title: "Standard", content: "Le standard de Vega répond de 8 h à 18 h." })] });
    const said = await conscience(alice, "Le standard de Vega répond de 8 h à 18 h");
    expect(said.outcomes).toMatchObject([{ type: "filed", replaced: "Le standard de Vega répond de 9 h à 17 h." }]);
    expect((await sql<{ status: string }>("select status from public.memory_entries where id = $1", [phone]))[0].status).toBe("superseded");
  });

  it("a fact that names one memory and replaces another's asks where it goes", async () => {
    state.answer = "{}";
    await entry(companySpace, "Les factures sont envoyées par Atlas Conseil le 30.", { subject_key: "invoicing" });
    await conscience(owner, "Quand partent les factures d'Atlas ?");
    const { user, system } = state.tasks.at(-1)!;
    const ref = /\[(S\d+)\]<data[^>]*belongs_to="the company"[^>]*>\n[^\n]*factures/.exec(user)?.[1];
    const memory = /- (M\d+): client Atlas/.exec(system)?.[1];
    expect([ref, memory].every(Boolean)).toBe(true);
    state.answer = JSON.stringify({ facts: [filed({ memory, replaces: ref, key: "invoicing", content: "Les factures d'Atlas partent le 15." })] });
    expect((await conscience(owner, "Les factures d'Atlas partent le 15")).outcomes.map((o) => o.type)).toEqual(["where"]);
  });

  it("an entry edited by hand no longer hides its old amount: going back to it is a change", async () => {
    const id = await entry(atlasSpace, "Le devis est de 48 000 €.", { subject_key: "quote", attributes: { amount: 48000 } });
    as(alice);
    expect(await updateEntryAction({ entryId: id, title: "Devis", content: "Le devis est de 52 000 €." })).toEqual({ ok: true });
    const conv = await conversation(alice, atlas);
    const { answer } = await exchange(alice, conv, "Finalement le devis revient à 48 000 €");
    await learn(alice, answer, [learned({ key: "quote", title: "Devis", content: "Le devis est de 48 000 €.", attributes: { amount: 48000 } })]);
    expect(await active(atlasSpace, "quote")).toEqual(["Le devis est de 48 000 €."]);
  });

  it("a colleague's message answered again teaches nothing in the name of the person who clicked", async () => {
    const conv = await conversation(alice, atlas);
    const { question, answer } = await exchange(alice, conv, "Le contrat d'Atlas finit en juin");
    await sql("update public.messages set author_id = $2 where id = $1", [question, owner.id]);
    const { outcome } = await learn(alice, answer, [learned({ key: "contract_end", title: "Fin", content: "Le contrat d'Atlas finit en juin." })]);
    expect(outcome).toMatchObject({ status: "skipped", learned: 0 });
  });
});

describe("what is asked of a person", () => {
  it("an old proposal shows the newer value it would replace, on the page and under the answer", async () => {
    const conv = await conversation(alice, atlas);
    const { answer } = await exchange(alice, conv, "Le délai d'Atlas serait de 30 jours, à vérifier");
    const { jobId } = await learn(alice, answer, [learned({ key: "delay", title: "Délai", content: "Le délai d'Atlas est de 30 jours.", confidence: 0.4 })]);
    await entry(atlasSpace, "Le délai d'Atlas est de 45 jours.", { subject_key: "delay" });
    as(alice);
    const conflict = { content: "Le délai d'Atlas est de 45 jours.", sameSubject: true };
    expect((await consciousnessOverview(ctxOf(alice))).proposals.find((p) => p.content.includes("30 jours"))).toMatchObject({ canWrite: true, conflict });
    expect((await learnedFactsAction({ jobId }))!.proposed).toMatchObject([{ conflict }]);
  });

  it("nothing is asked, nor counted, that the person cannot answer", async () => {
    const { error } = await alice.client.from("memory_suggestions").insert({ space_id: companySpace, kind: "promotion", title: "Leçon", content: "Les clients aiment les rapports courts.", source_space_id: atlasSpace });
    expect(error).toBeNull();
    as(alice);
    const mine = (await consciousnessOverview(ctxOf(alice))).proposals.filter((p) => p.kind === "promotion");
    expect(mine).toMatchObject([{ canWrite: false }]);
    const counted = async (user: TestUser) => ((await user.client.rpc("memory_control_center", { p_company: company })).data as { levels: { level: string; to_confirm: number }[] }).levels.find((l) => l.level === "company")!.to_confirm;
    expect([await counted(alice), await counted(owner)]).toEqual([0, 1]);
    const waiting = async (user: TestUser) => ((await user.client.rpc("memory_decisions_waiting", { p_company: company })).data as { proposals: number }).proposals;
    const before = await waiting(owner);
    await sql("delete from public.memory_suggestions where space_id = $1 and kind = 'promotion'", [companySpace]);
    expect(await waiting(owner)).toBe(before - 1);
  });

  it("a project of an archived client is left alone like the client", async () => {
    const parked = await createClientRecord(owner, company, "Client en pause", "open");
    const [{ id: project }] = await sql<{ id: string }>("insert into public.projects (company_id, client_id, name, created_by) values ($1, $2, 'Refonte', $3) returning id", [company, parked, owner.id]);
    const archived = async () => {
      as(owner);
      return (await listMemorySpaces(ctxOf(owner))).find((s) => s.projectId === project)?.clientArchived;
    };
    expect(await archived()).toBe(false);
    await owner.client.from("clients").update({ archived_at: new Date().toISOString() }).eq("id", parked);
    expect(await archived()).toBe(true);
  });
});

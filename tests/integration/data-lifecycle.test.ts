import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addMember, createClientRecord, createCompany, createUser, serviceClient, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";
import type { ChatStreamEvent } from "@/modules/conversations/stream-events";

/**
 * Mission 07 part 1 (docs/ARCHITECTURE.md §A6.2 R2, R3; docs/CONSCIOUSNESS.md §4b), against the real
 * local database with real users and RLS and the simulated AI provider (every provider call recorded):
 * - a conversation longer than one database request (1,500 messages) answers with its LATEST messages,
 *   Regenerate works, the page shows the newest messages, and the other readers of a conversation (tool
 *   draft, handover, memory suggestions, Confronter's estimate) work on its end;
 * - lists past 1,000 rows on hot paths are read whole (Hide's lists, the memories one may read) or
 *   bounded on purpose (a memory's page);
 * - a document whose reading was interrupted is read again once its lease ran out;
 * - deleting a memory entry or a document removes its quotes, its index and the briefs made from it, and
 *   a later answer can no longer use it (scenario J);
 * - the retention rules already decided are applied by the clock.
 */

vi.stubEnv("AI_FAKE_PROVIDER", "true");
vi.stubEnv("CRON_SECRET", "test-cron-secret");
const state = vi.hoisted(() => ({
  member: null as null | Record<string, unknown>,
  client: null as unknown,
  calls: [] as { provider: string; system: string; text: string; last: string }[],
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
          const texts = request.messages.map((m) => m.content.map((p) => (p.type === "text" ? p.text : "")).join(""));
          state.calls.push({ provider: id, system: request.system, text: texts.join("\n"), last: texts.at(-1) ?? "" });
          return provider.stream(request, signal);
        },
      };
    },
  };
});

const { prepareChatTurn } = await import("@/modules/conversations/server/chat-service");
const { getConversation, getEarlierTimelineMessages, TIMELINE_PAGE } = await import("@/modules/conversations/server/queries");
const { loadEarlierMessagesAction } = await import("@/modules/conversations/server/actions");
const { draftToolAction } = await import("@/modules/agents/server/actions");
const { draftConversationHandover } = await import("@/modules/collaboration/server/handover");
const { suggestFromConversationAction } = await import("@/modules/memory/server/actions");
const { estimateConfrontationAction } = await import("@/modules/confronter/server/actions");
const { loadDetectionLists } = await import("@/modules/hide/server/masker");
const { myMemorySpaces, retrievePassages } = await import("@/modules/memory/server/retrieval");
const { listEntries, memoryTotals, MEMORY_LIST_LIMIT } = await import("@/modules/memory/server/queries");
const { recoverStuckDocuments, runMaintenance } = await import("@/modules/lifecycle/server/maintenance");
const { HISTORY_MAX_MESSAGES } = await import("@/modules/conversations/history-window");
const { GET: cron } = await import("@/app/api/cron/workflows/route");

let owner: TestUser, bob: TestUser;
let company: string, atlas: string, atlasSpace: string, companySpace: string;
let longConversation: string;
const SEEDED = 1_500;

const ctxOf = (user: TestUser, companyId = company) =>
  ({ user: { id: user.id, email: user.email }, active: { companyId, companyName: "Lifecycle Co", role: "owner", adminScopes: [] }, profile: { fullName: "Owner" } }) as unknown as MemberContext;
function as(user: TestUser, companyId = company) {
  state.member = ctxOf(user, companyId) as unknown as Record<string, unknown>;
  state.client = user.client;
}
const NO_HIDE = { modes: [] as never[], blur: [], unblur: [] };

/** Runs one chat turn to its end; returns its events. */
async function turn(user: TestUser, input: Parameters<typeof prepareChatTurn>[1]): Promise<ChatStreamEvent[]> {
  as(user);
  const prepared = await prepareChatTurn(ctxOf(user), input);
  if (!prepared.ok) throw new Error(`refused: ${prepared.error}`);
  const events: ChatStreamEvent[] = [];
  for await (const event of prepared.run()) events.push(event);
  return events;
}
const pad = (n: number) => String(n).padStart(4, "0");

/** `count` messages, questions and answers in turn, written straight into the database (oldest first). */
async function seedConversation(conversationId: string, authorId: string, count: number) {
  await sql(
    `insert into public.messages (conversation_id, company_id, author_type, author_id, content, status, provider, model_id, model_label, created_at)
     select $1, $2, case when g % 2 = 1 then 'user' else 'assistant' end, case when g % 2 = 1 then $3::uuid else null end,
       case when g % 2 = 1 then 'Q-' || lpad(g::text, 4, '0') else 'R-' || lpad(g::text, 4, '0') end, 'complete',
       case when g % 2 = 1 then null else 'openai'::public.ai_provider end, case when g % 2 = 1 then null else 'gpt-test' end,
       case when g % 2 = 1 then null else 'ChatGPT' end, now() - interval '2 days' + g * interval '1 second'
     from generate_series(1, $4::int) g`,
    [conversationId, company, authorId, count],
  );
}

beforeAll(async () => {
  [owner, bob] = await Promise.all([createUser("life-owner", "Owner"), createUser("life-bob", "Bob")]);
  company = await createCompany(owner, "Lifecycle Co");
  await addMember(owner, company, bob);
  atlas = await createClientRecord(owner, company, "Atlas", "open");
  [{ id: atlasSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [atlas]);
  [{ id: companySpace }] = await sql<{ id: string }>("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [company]);
  const conv = await owner.client.from("conversations").insert({ company_id: company }).select("id").single();
  if (conv.error) throw conv.error;
  longConversation = conv.data.id;
  await seedConversation(longConversation, owner.id, SEEDED);
});

beforeEach(() => {
  state.calls = [];
});

describe("a conversation longer than one database request (R2)", () => {
  let answerId: string;

  it("answers with its latest messages in context, and tells the model how many older ones were left out", async () => {
    const events = await turn(owner, { conversationId: longConversation, message: { content: "Question finale ZX", attachmentIds: [] }, hide: NO_HIDE });
    expect(events.some((e) => e.type === "done")).toBe(true);
    const call = state.calls.at(-1)!;
    expect(call.last).toContain("Question finale ZX");
    // The newest history reached the model; the oldest did not (an unranged read gave exactly the opposite).
    expect(call.text).toContain(`R-${pad(SEEDED)}`);
    expect(call.text).toContain(`Q-${pad(SEEDED - HISTORY_MAX_MESSAGES + 1)}`);
    expect(call.text).not.toContain("Q-0001");
    expect(call.text).not.toContain(`R-${pad(SEEDED - HISTORY_MAX_MESSAGES)}`);
    const left = SEEDED - HISTORY_MAX_MESSAGES;
    // Said with the newest message, so the system prompt stays the same from one turn to the next (Mission 10, R7).
    expect(call.last).toContain(`the ${left} oldest message(s) of this conversation were left out`);
    expect(call.system).not.toContain("were left out");
    const meta = events.find((e) => e.type === "meta") as Extract<ChatStreamEvent, { type: "meta" }>;
    expect(meta.omittedMessages).toBe(left);
    answerId = meta.assistantMessage.id;
    const [saved] = await sql<{ status: string; omitted: number }>("select status, (context_meta->>'omitted_messages')::int as omitted from public.messages where id = $1", [answerId]);
    expect(saved).toEqual({ status: "complete", omitted: left });
  });

  it("Regenerate finds the last answer and answers the same latest question again", async () => {
    const events = await turn(owner, { conversationId: longConversation, regenerate: { messageId: answerId } });
    const meta = events.find((e) => e.type === "meta") as Extract<ChatStreamEvent, { type: "meta" }>;
    expect(meta.replaces).toBe(answerId);
    expect(events.some((e) => e.type === "done")).toBe(true);
    expect(state.calls.at(-1)!.last).toContain("Question finale ZX");
    const [old] = await sql<{ superseded: boolean }>("select superseded_at is not null as superseded from public.messages where id = $1", [answerId]);
    expect(old.superseded).toBe(true);
    answerId = meta.assistantMessage.id;
  });

  it("the page shows the newest messages, with their sources, and counts the older ones", async () => {
    // A source under the newest answer (Source Proof): found although the conversation is long.
    const [{ id: entry }] = await sql<{ id: string }>(
      "insert into public.memory_entries (space_id, company_id, title, content, source_type, author_id) values ($1, $2, 'Ton', 'Toujours vouvoyer.', 'manual', $3) returning id",
      [companySpace, company, owner.id],
    );
    await sql(
      "insert into public.message_sources (message_id, conversation_id, position, source_type, space_id, entry_id, title, excerpt) values ($1, $2, 1, 'memory_entry', $3, $4, 'Ton', 'Toujours vouvoyer.')",
      [answerId, longConversation, companySpace, entry],
    );
    as(owner);
    const conversation = (await getConversation(longConversation))!;
    const [{ visible }] = await sql<{ visible: number }>("select count(*)::int as visible from public.messages where conversation_id = $1 and superseded_at is null", [longConversation]);
    expect(conversation.messages).toHaveLength(TIMELINE_PAGE);
    expect(conversation.messages.at(-1)!.id).toBe(answerId);
    expect(conversation.messages.at(-2)!.content).toBe("Question finale ZX");
    expect(conversation.olderNotLoaded).toBe(visible - TIMELINE_PAGE);
    // The count reveals nothing to someone who may not open the conversation.
    expect((await bob.client.rpc("conversation_older_messages", { p_conversation: longConversation, p_before: 100_000 })).data).toBe(0);
    expect((await owner.client.rpc("conversation_older_messages", { p_conversation: longConversation, p_before: 100_000 })).data).toBe(visible);
    expect(conversation.messages.at(-1)!.sources.map((s) => s.excerpt)).toEqual(["Toujours vouvoyer."]);
    // Oldest first on screen, no gap.
    const seqs = conversation.messages.map((m) => m.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it("earlier messages come page by page on request, right before the oldest one shown, until the first", async () => {
    as(owner);
    const [{ visible }] = await sql<{ visible: number }>("select count(*)::int as visible from public.messages where conversation_id = $1 and superseded_at is null", [longConversation]);
    const conversation = (await getConversation(longConversation))!;
    // A source on an answer of the second page is read with that page.
    const [{ id: older, seq: olderSeq }] = await sql<{ id: string; seq: number }>(
      "select id, seq from public.messages where conversation_id = $1 and superseded_at is null and author_type = 'assistant' and seq < $2 order by seq desc offset 10 limit 1",
      [longConversation, conversation.messages[0].seq],
    );
    const [{ id: oldEntry }] = await sql<{ id: string }>(
      "insert into public.memory_entries (space_id, company_id, title, content, source_type, author_id) values ($1, $2, 'Ancien', 'Une règle plus ancienne.', 'manual', $3) returning id",
      [companySpace, company, owner.id],
    );
    await sql(
      "insert into public.message_sources (message_id, conversation_id, position, source_type, space_id, entry_id, title, excerpt) values ($1, $2, 1, 'memory_entry', $3, $4, 'Ancien', 'Une règle plus ancienne.')",
      [older, longConversation, companySpace, oldEntry],
    );
    const pages = [conversation.messages];
    let left = conversation.olderNotLoaded;
    while (left > 0) {
      const page = (await loadEarlierMessagesAction({ conversationId: longConversation, before: pages[0][0].seq }))!;
      expect(page.messages.length).toBe(Math.min(TIMELINE_PAGE, left));
      expect(page.olderNotLoaded).toBe(left - page.messages.length);
      pages.unshift(page.messages);
      left = page.olderNotLoaded;
    }
    const all = pages.flat();
    expect(all).toHaveLength(visible);
    const seqs = all.map((m) => m.seq);
    expect(new Set(seqs).size).toBe(visible);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(all[0].content).toBe("Q-0001");
    expect(all.find((m) => m.id === older)!.sources.map((s) => s.excerpt)).toEqual(["Une règle plus ancienne."]);
    expect(all.find((m) => m.seq === olderSeq)!.id).toBe(older);
    // Before the first message: nothing.
    expect(await getEarlierTimelineMessages(longConversation, all[0].seq)).toEqual({ messages: [], olderNotLoaded: 0 });
  });

  it("a colleague who does not take part in the conversation gets nothing from it, page after page", async () => {
    as(bob);
    expect(await loadEarlierMessagesAction({ conversationId: longConversation, before: 100_000 })).toEqual({ messages: [], olderNotLoaded: 0 });
    expect(await getConversation(longConversation)).toBeNull();
    // Malformed input is refused.
    expect(await loadEarlierMessagesAction({ conversationId: "nope", before: 10 })).toBeNull();
    expect(await loadEarlierMessagesAction({ conversationId: longConversation, before: -1 })).toBeNull();
  });

  // The conversation's title is its first message ("Q-0001"): the oldest answer is the marker here.
  it("a tool draft, a handover and memory suggestions read the end of the conversation", async () => {
    as(owner);
    const draft = await draftToolAction({ conversationId: longConversation });
    expect(draft.ok).toBe(true);
    expect(state.calls.at(-1)!.text).toContain("Question finale ZX");
    expect(state.calls.at(-1)!.text).not.toContain("R-0002");

    const handover = await draftConversationHandover(owner.client as unknown as UserClient, ctxOf(owner), longConversation);
    expect(handover).not.toBeNull();
    expect(state.calls.at(-1)!.text).toContain("Question finale ZX");
    expect(state.calls.at(-1)!.text).not.toContain("R-0002");

    const suggested = await suggestFromConversationAction({ conversationId: longConversation });
    expect(suggested.ok).toBe(true);
    expect(state.calls.at(-1)!.text).toContain("Question finale ZX");
    expect(state.calls.at(-1)!.text).not.toContain("R-0002");
  });

  it("Confronter's estimate finds a recent question (it used to be past the rows read)", async () => {
    const [{ id: question }] = await sql<{ id: string }>("select id from public.messages where conversation_id = $1 and content = 'Question finale ZX'", [longConversation]);
    as(owner);
    const estimate = await estimateConfrontationAction({ conversationId: longConversation, messageId: question });
    expect(estimate.ok || estimate.reason !== "not_found").toBe(true);
    // An old question is still found too (its window ends with it).
    const [{ id: oldQuestion }] = await sql<{ id: string }>("select id from public.messages where conversation_id = $1 and content = 'Q-0003'", [longConversation]);
    const old = await estimateConfrontationAction({ conversationId: longConversation, messageId: oldQuestion });
    expect(old.ok || old.reason !== "not_found").toBe(true);
  });
});

describe("lists past 1,000 rows on hot paths", () => {
  let big: string;
  let bigOwner: TestUser;

  beforeAll(async () => {
    bigOwner = await createUser("life-big-owner", "Big Owner");
    big = await createCompany(bigOwner, "Big Clients Co");
    // 1,005 clients: one memory each, so more memories than one request returns.
    await sql(
      `insert into public.clients (id, company_id, name, visibility, created_by)
       select gen_random_uuid(), $1, 'Client-' || lpad(g::text, 4, '0'), 'open', $2 from generate_series(1, 1005) g`,
      [big, bigOwner.id],
    );
  });

  it("Hide masks every client's name, not only the first 1,000", async () => {
    const lists = await loadDetectionLists(bigOwner.client as unknown as UserClient, ctxOf(bigOwner, big));
    const clients = lists.terms.filter((t) => t.category === "client").map((t) => t.term);
    expect(clients).toHaveLength(1005);
    expect(clients).toContain("Client-1005");
  });

  it("the memories one may read include every client's memory", async () => {
    const spaces = await myMemorySpaces(bigOwner.client as unknown as UserClient, big);
    expect(spaces.filter((s) => s.kind === "client")).toHaveLength(1005);
    expect(spaces.some((s) => s.kind === "company")).toBe(true);
  });

  it("a memory's page shows its most recent entries and says how many there are in all", async () => {
    const [{ id: space }] = await sql<{ id: string }>("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [big]);
    await sql(
      `insert into public.memory_entries (space_id, company_id, title, content, source_type, author_id, created_at, updated_at)
       select $1, $2, 'Note ' || g, 'Contenu ' || g, 'manual', $3, now() - (600 - g) * interval '1 minute', now() - (600 - g) * interval '1 minute'
       from generate_series(1, $4::int) g`,
      [space, big, bigOwner.id, MEMORY_LIST_LIMIT + 10],
    );
    as(bigOwner, big);
    const entries = await listEntries(space);
    expect(entries).toHaveLength(MEMORY_LIST_LIMIT);
    expect(entries[0].title).toBe(`Note ${MEMORY_LIST_LIMIT + 10}`);
    expect(await memoryTotals(space, { entries: true, documents: true })).toEqual({ entries: MEMORY_LIST_LIMIT + 10, documents: 0 });
  });
});

describe("other lists past 1,000 rows", () => {
  it("deleting a conversation removes every one of its files from storage, not only the first 1,000", async () => {
    const conv = await bob.client.from("conversations").insert({ company_id: company }).select("id").single();
    const conversation = conv.data!.id;
    await sql(
      `insert into public.conversation_attachments (conversation_id, company_id, uploaded_by, filename, mime_type, size_bytes, storage_path, kind, bucket)
       select $1::uuid, $2, $3, 'f' || g || '.txt', 'text/plain', 10, $1::text || '/' || gen_random_uuid() || '.txt', 'document', 'chat-attachments' from generate_series(1, 1005) g`,
      [conversation, company, bob.id],
    );
    // The storage calls are counted on their way (the files themselves do not exist: removing is a no-op).
    const removed: number[] = [];
    const real = bob.client;
    state.client = new Proxy(real, {
      get(target, key, receiver) {
        if (key !== "storage") return Reflect.get(target, key, receiver);
        return {
          from: (bucket: string) => ({
            remove: (paths: string[]) => {
              removed.push(paths.length);
              return real.storage.from(bucket).remove(paths);
            },
          }),
        };
      },
    });
    state.member = ctxOf(bob) as unknown as Record<string, unknown>;
    const { deleteConversationAction } = await import("@/modules/conversations/server/actions");
    expect(await deleteConversationAction({ conversationId: conversation })).toEqual({ ok: true });
    expect(removed.reduce((n, x) => n + x, 0)).toBe(1005);
    expect(await sql("select 1 from public.conversation_attachments where conversation_id = $1", [conversation])).toHaveLength(0);
  });

  it("the import page counts every proposal waiting for review and lists one request's worth", async () => {
    const [{ id: imported }] = await sql<{ id: string }>(
      "insert into public.knowledge_imports (company_id, user_id, source, file_name, fingerprint, status) values ($1, $2, 'chatgpt', 'big.zip', 'fingerprint-big', 'review') returning id",
      [company, bob.id],
    );
    await sql(
      `insert into public.knowledge_import_items (import_id, company_id, user_id, category, level, title, content, content_hash)
       select $1, $2, $3, 'professional', 'company', 'Point ' || g, 'Contenu ' || g, 'hash-big-' || g from generate_series(1, 1005) g`,
      [imported, company, bob.id],
    );
    as(bob);
    const { importPageData } = await import("@/modules/knowledge-import/server/queries");
    const data = await importPageData(ctxOf(bob), imported);
    expect(data.history.find((h) => h.id === imported)?.pending).toBe(1005);
    expect(data.proposals).toHaveLength(1000);
    await sql("delete from public.knowledge_imports where id = $1", [imported]);
  });
});

describe("a document whose reading was interrupted (R3)", () => {
  const upload = async (text: string) => {
    const path = `${atlasSpace}/${randomUUID()}.txt`;
    const { error } = await serviceClient().storage.from("memory-documents").upload(path, new TextEncoder().encode(text), { contentType: "text/plain" });
    if (error) throw error;
    return path;
  };
  const insertDocument = async (path: string, minutesAgo: number, attempts = 0) =>
    (
      await sql<{ id: string }>(
        `insert into public.documents (space_id, company_id, filename, mime_type, size_bytes, storage_path, uploaded_by, created_at, processing_attempts)
         values ($1, $2, 'notes.txt', 'text/plain', 100, $3, $4, now() - make_interval(mins => $5::int), $6) returning id`,
        [atlasSpace, company, path, owner.id, minutesAgo, attempts],
      )
    )[0].id;
  const doc = async (id: string) =>
    (await sql<{ status: string; error_code: string | null; chunk_count: number | null; processing_attempts: number }>("select status, error_code, chunk_count, processing_attempts from public.documents where id = $1", [id]))[0];

  it("is claimed again once its lease ran out, its partial passages replaced, read and charged to its uploader", async () => {
    const stale = await insertDocument(await upload("Atlas préfère les réunions le mardi matin. Le budget de l'étude est validé."), 20);
    const fresh = await insertDocument(await upload("Document en cours de lecture."), 0);
    const tired = await insertDocument(await upload("Essayé trop souvent."), 30, 3);
    // What the interrupted reading had written before stopping.
    await sql("insert into public.document_chunks (document_id, space_id, company_id, chunk_index, content, char_start, char_end) values ($1, $2, $3, 0, 'partial', 0, 7)", [stale, atlasSpace, company]);
    const since = (await sql<{ now: string }>("select now()::text as now"))[0].now;

    // Two passes at the same moment: the document is taken once.
    await Promise.all([recoverStuckDocuments({ spaceId: atlasSpace }), recoverStuckDocuments({ spaceId: atlasSpace })]);

    expect(await doc(stale)).toMatchObject({ status: "ready", processing_attempts: 1 });
    expect((await doc(stale)).chunk_count).toBeGreaterThan(0);
    const chunks = await sql<{ content: string }>("select content from public.document_chunks where document_id = $1", [stale]);
    expect(chunks.map((c) => c.content).join(" ")).toContain("mardi matin");
    expect(chunks.some((c) => c.content === "partial")).toBe(false);
    // A reading that just started is left alone; one tried three times is given up, visibly.
    expect(await doc(fresh)).toMatchObject({ status: "processing", processing_attempts: 0 });
    expect(await doc(tired)).toMatchObject({ status: "failed", error_code: "processing_interrupted" });
    const usage = await sql<{ user_id: string }>("select user_id from public.usage_events where company_id = $1 and feature = 'embedding' and created_at >= $2", [company, since]);
    expect(usage.map((u) => u.user_id)).toEqual([owner.id]);
    // Its passages are now found by search.
    as(owner);
    const found = await retrievePassages(owner.client as unknown as UserClient, ctxOf(owner), { clientId: atlas, query: "réunions mardi" });
    expect(found.some((p) => p.documentId === stale)).toBe(true);
    await sql("delete from public.documents where id = any($1::uuid[])", [[fresh]]);
  });

  it("our clock does it too, without anyone opening the page", async () => {
    const stale = await insertDocument(await upload("Le contact principal chez Atlas est la direction financière."), 15);
    const response = await cron(new Request("http://localhost/api/cron/workflows", { headers: { authorization: "Bearer test-cron-secret" } }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { lifecycle: Record<string, number> };
    // Counts only; Consciousness 2.0 (Mission 12) added the memory sweeps on the same clock, Cendr Meeting (24) its files and uploads, data rights (07 part 2) exports, company deletions and files.
    expect(Object.keys(body.lifecycle).sort()).toEqual(["accountsDeleted", "answers", "companiesDeleted", "documents", "entriesCompared", "exports", "factsExpired", "filesRemoved", "flagsClosed", "flagsRaised", "meetingFiles", "meetingUploads", "oauthStates", "proposals", "reindexed", "twinsMerged", "uploads"]);
    expect(Object.values(body.lifecycle).every((n) => typeof n === "number")).toBe(true);
    // Other tests' documents may be in the batch: run until ours is done (each pass is bounded).
    for (let i = 0; i < 5 && (await doc(stale)).status === "processing"; i++) await runMaintenance();
    expect(await doc(stale)).toMatchObject({ status: "ready" });
    const [beat] = await sql<{ detail: Record<string, number> }>("select detail from public.platform_heartbeats where name = 'lifecycle.sweep'");
    expect(Object.keys(beat.detail).sort()).toEqual(["accountsDeleted", "answers", "companiesDeleted", "documents", "entriesCompared", "exports", "factsExpired", "filesRemoved", "flagsClosed", "flagsRaised", "meetingFiles", "meetingUploads", "ms", "oauthStates", "proposals", "reindexed", "twinsMerged", "uploads"]);
  });
});

describe("deletion reaches every copy (scenario J)", () => {
  const FACT = "Le code du coffre d'Atlas est ZEBRE-42.";
  let entry: string, document: string, citing: string, citingConversation: string;

  beforeAll(async () => {
    [{ id: entry }] = await sql<{ id: string }>(
      "insert into public.memory_entries (space_id, company_id, title, content, source_type, author_id) values ($1, $2, 'Coffre', $3, 'manual', $4) returning id",
      [atlasSpace, company, FACT, owner.id],
    );
    [{ id: document }] = await sql<{ id: string }>(
      `insert into public.documents (space_id, company_id, filename, mime_type, size_bytes, storage_path, uploaded_by, status, chunk_count)
       values ($1, $2, 'acces.txt', 'text/plain', 10, $3, $4, 'ready', 1) returning id`,
      [atlasSpace, company, `${atlasSpace}/${randomUUID()}.txt`, owner.id],
    );
    const [{ id: chunk }] = await sql<{ id: string }>(
      "insert into public.document_chunks (document_id, space_id, company_id, chunk_index, content, char_start, char_end) values ($1, $2, $3, 0, 'Badge OURS-7 pour le parking.', 0, 28) returning id",
      [document, atlasSpace, company],
    );
    // A past answer that cited both (Source Proof), a brief made from the memory, an approved suggestion
    // and a saved import proposal that hold the same text.
    const conv = await owner.client.from("conversations").insert({ company_id: company, client_id: atlas }).select("id").single();
    if (conv.error) throw conv.error;
    citingConversation = conv.data.id;
    await sql("insert into public.messages (conversation_id, company_id, author_type, author_id, content) values ($1, $2, 'user', $3, 'Le code ?')", [citingConversation, company, owner.id]);
    [{ id: citing }] = await sql<{ id: string }>(
      "insert into public.messages (conversation_id, company_id, author_type, content, status, provider, model_id, model_label) values ($1, $2, 'assistant', 'Voir [S1] et [S2].', 'complete', 'openai', 'gpt-test', 'ChatGPT') returning id",
      [citingConversation, company],
    );
    await sql(
      `insert into public.message_sources (message_id, conversation_id, position, source_type, space_id, entry_id, document_id, chunk_id, title, excerpt) values
       ($1, $2, 1, 'memory_entry', $3, $4, null, null, 'Coffre', $5), ($1, $2, 2, 'document_chunk', $3, null, $6, $7, 'acces.txt', 'Badge OURS-7 pour le parking.')`,
      [citing, citingConversation, atlasSpace, entry, FACT, document, chunk],
    );
    await sql("insert into public.client_summaries (client_id, user_id, company_id, fingerprint, content) values ($1, $2, $3, 'fp', $4)", [atlas, owner.id, company, `Atlas : ${FACT}`]);
    await sql("insert into public.memory_suggestions (space_id, company_id, kind, title, content, status, entry_id) values ($1, $2, 'new_entry', 'Coffre', $3, 'approved', $4)", [atlasSpace, company, FACT, entry]);
    const [{ id: imported }] = await sql<{ id: string }>(
      "insert into public.knowledge_imports (company_id, user_id, source, file_name, fingerprint, status) values ($1, $2, 'chatgpt', 'export.zip', 'fingerprint-1', 'done') returning id",
      [company, owner.id],
    );
    await sql(
      `insert into public.knowledge_import_items (import_id, company_id, user_id, category, level, title, content, content_hash, status, saved_space_id, saved_entry_id)
       values ($1, $2, $3, 'professional', 'client', 'Coffre', $4, 'hash-coffre-1', 'saved', $5, $6)`,
      [imported, company, owner.id, FACT, atlasSpace, entry],
    );
  });

  it("before: the fact is found, used in an answer and shown under the past answer", async () => {
    as(owner);
    const found = await retrievePassages(owner.client as unknown as UserClient, ctxOf(owner), { clientId: atlas, query: "code coffre" });
    expect(found.some((p) => p.id === entry)).toBe(true);
    const conv = await owner.client.from("conversations").insert({ company_id: company, client_id: atlas }).select("id").single();
    await turn(owner, { conversationId: conv.data!.id, message: { content: "Quel est le code du coffre ?", attachmentIds: [] }, hide: NO_HIDE });
    // This turn's passages come with the person's message (Mission 10, R7).
    expect(state.calls.at(-1)!.last).toContain("ZEBRE-42");
    // Its learning is not run in this test: nothing waits for it.
    await sql("update public.memory_jobs set status = 'skipped' where conversation_id = $1", [conv.data!.id]);
    const sources = (await getConversation(citingConversation))!.messages.find((m) => m.id === citing)!.sources;
    expect(sources.map((s) => s.excerpt)).toEqual([FACT, "Badge OURS-7 pour le parking."]);
  });

  it("deleting the entry and the document empties their quotes, drops the brief and the copies' text", async () => {
    expect((await owner.client.from("memory_entries").delete().eq("id", entry)).error).toBeNull();
    expect((await owner.client.from("documents").delete().eq("id", document)).error).toBeNull();

    const rows = await sql<{ title: string; excerpt: string; removed: boolean }>(
      "select title, excerpt, removed_at is not null as removed from public.message_sources where message_id = $1 order by position",
      [citing],
    );
    expect(rows).toEqual([
      { title: "", excerpt: "", removed: true },
      { title: "", excerpt: "", removed: true },
    ]);
    expect(await sql("select 1 from public.document_chunks where document_id = $1", [document])).toHaveLength(0);
    expect(await sql("select 1 from public.client_summaries where client_id = $1", [atlas])).toHaveLength(0);
    const copies = await sql<{ text: string }>(
      `select title || ' ' || content as text from public.memory_suggestions where space_id = $1
       union all select title || ' ' || content from public.knowledge_import_items where saved_space_id = $1`,
      [atlasSpace],
    );
    expect(copies.length).toBeGreaterThan(0);
    expect(copies.every((c) => !c.text.includes("ZEBRE"))).toBe(true);

    // The past answer still says it used two sources, now shown as deleted, without their text.
    as(owner);
    const shown = (await getConversation(citingConversation))!.messages.find((m) => m.id === citing)!;
    expect(shown.content).toBe("Voir [S1] et [S2].");
    expect(shown.sources.map((s) => ({ removed: s.removed, excerpt: s.excerpt, title: s.title }))).toEqual([
      { removed: true, excerpt: "", title: "" },
      { removed: true, excerpt: "", title: "" },
    ]);
  });

  it("after: the fact cannot be retrieved by search nor used in a new answer", async () => {
    as(owner);
    for (const query of ["code coffre", "ZEBRE-42", "badge parking OURS-7"]) {
      const found = await retrievePassages(owner.client as unknown as UserClient, ctxOf(owner), { clientId: atlas, query });
      expect(found.map((p) => p.content).join(" ")).not.toMatch(/ZEBRE|OURS-7/);
    }
    const { data: matched } = await owner.client.rpc("match_memory", { p_space_ids: [atlasSpace], p_keywords: "coffre | zebre | ours", p_limit: 20 });
    expect((matched ?? []).length).toBe(0);
    const conv = await owner.client.from("conversations").insert({ company_id: company, client_id: atlas }).select("id").single();
    await turn(owner, { conversationId: conv.data!.id, message: { content: "Quel est le code du coffre ? Et le badge ?", attachmentIds: [] }, hide: NO_HIDE });
    expect(state.calls.at(-1)!.system).not.toMatch(/ZEBRE|OURS-7/);
    expect(state.calls.at(-1)!.text).not.toMatch(/ZEBRE|OURS-7/);
  });
});

describe("retention rules applied by the clock, not by somebody opening a page", () => {
  it("import proposals left more than 30 days are deleted; recent and saved ones stay", async () => {
    const [{ id: imported }] = await sql<{ id: string }>(
      "insert into public.knowledge_imports (company_id, user_id, source, file_name, fingerprint, status) values ($1, $2, 'claude', 'old.zip', 'fingerprint-2', 'review') returning id",
      [company, bob.id],
    );
    const item = async (title: string, days: number, status: "pending" | "saved") =>
      (
        await sql<{ id: string }>(
          `insert into public.knowledge_import_items (import_id, company_id, user_id, category, level, title, content, content_hash, status, created_at)
           values ($1, $2, $3, 'professional', 'company', $4, 'Contenu', $5, $6, now() - make_interval(days => $7::int)) returning id`,
          [imported, company, bob.id, title, `hash-${randomUUID()}`, status, days],
        )
      )[0].id;
    const old = await item("Ancienne", 31, "pending");
    const recent = await item("Récente", 2, "pending");
    const saved = await item("Gardée", 60, "saved");
    for (let i = 0; i < 5 && (await sql("select 1 from public.knowledge_import_items where id = $1", [old])).length; i++) await runMaintenance();
    const left = await sql<{ id: string }>("select id from public.knowledge_import_items where id = any($1::uuid[])", [[old, recent, saved]]);
    expect(left.map((r) => r.id).sort()).toEqual([recent, saved].sort());
  });

  it("connection sign-in states older than ten minutes are deleted", async () => {
    const insertState = (minutesAgo: number) =>
      sql<{ state: string }>(
        `insert into public.integration_oauth_states (state, company_id, user_id, provider, scope, code_verifier, created_at)
         values ($1, $2, $3, 'google', 'personal', 'sealed', now() - make_interval(mins => $4::int)) returning state`,
        [`st-${randomUUID()}-${randomUUID()}`, company, bob.id, minutesAgo],
      );
    const [{ state: expired }] = await insertState(11);
    const [{ state: live }] = await insertState(1);
    await runMaintenance();
    const left = await sql<{ state: string }>("select state from public.integration_oauth_states where state = any($1::text[])", [[expired, live]]);
    expect(left.map((r) => r.state)).toEqual([live]);
  });

  it("an answer left streaming by a stopped server is stored as stopped, and can then be regenerated", async () => {
    const conv = await owner.client.from("conversations").insert({ company_id: company }).select("id").single();
    const conversation = conv.data!.id;
    await sql("insert into public.messages (conversation_id, company_id, author_type, author_id, content, created_at) values ($1, $2, 'user', $3, 'Une question interrompue', now() - interval '20 minutes')", [conversation, company, owner.id]);
    const [{ id: interrupted }] = await sql<{ id: string }>(
      "insert into public.messages (conversation_id, company_id, author_type, content, status, provider, model_id, model_label, created_at) values ($1, $2, 'assistant', 'Début de rép', 'streaming', 'openai', 'gpt-test', 'ChatGPT', now() - interval '20 minutes') returning id",
      [conversation, company],
    );
    // Before: Regenerate refuses an answer still marked as being written.
    as(owner);
    expect(await prepareChatTurn(ctxOf(owner), { conversationId: conversation, regenerate: { messageId: interrupted } })).toMatchObject({ ok: false, error: "nothing_to_regenerate" });
    const [{ id: live }] = await sql<{ id: string }>(
      "insert into public.messages (conversation_id, company_id, author_type, content, status, provider, model_id, model_label) values ($1, $2, 'assistant', '', 'streaming', 'openai', 'gpt-test', 'ChatGPT') returning id",
      [longConversation, company],
    );
    for (let i = 0; i < 5 && (await sql<{ status: string }>("select status from public.messages where id = $1", [interrupted]))[0].status === "streaming"; i++) await runMaintenance();
    const statuses = await sql<{ id: string; status: string }>("select id, status from public.messages where id = any($1::uuid[])", [[interrupted, live]]);
    expect(Object.fromEntries(statuses.map((s) => [s.id, s.status]))).toEqual({ [interrupted]: "stopped", [live]: "streaming" });
    await sql("update public.messages set status = 'error' where id = $1", [live]);
    const events = await turn(owner, { conversationId: conversation, regenerate: { messageId: interrupted } });
    expect(events.some((e) => e.type === "done")).toBe(true);
    expect(state.calls.at(-1)!.last).toContain("Une question interrompue");
  });
});

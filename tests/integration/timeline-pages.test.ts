import { beforeAll, describe, expect, it, vi } from "vitest";
import { addMember, createCompany, createUser, makePlatformAdmin, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";

/**
 * Mission 28 pass 2 (docs/PERFORMANCE_BASELINE.md §7.18): a conversation page sends its newest 100 messages, and
 * "Charger les messages précédents" asks for the page before the oldest one shown. Paging never widens what a person
 * reads: in a group, a colleague added with part of the history gets nothing before the point they may see, on any
 * page, and the count of older messages stops there too; someone from another company, a colleague who does not
 * take part, and our team (platform admin) get nothing. Real users and RLS, the page's own server functions.
 */
const state = vi.hoisted(() => ({ member: null as null | Record<string, unknown>, client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const { getConversation, TIMELINE_PAGE } = await import("@/modules/conversations/server/queries");
const { loadEarlierMessagesAction } = await import("@/modules/conversations/server/actions");

let olivier: TestUser, nathalie: TestUser, owner: TestUser, ownerB: TestUser, platform: TestUser;
let company: string, companyB: string, conversation: string;
const TOTAL = 250;
/** Nathalie is added with the history from this message on (the 150th). */
let sharedFrom = 0;

function as(user: TestUser, companyId = company) {
  const ctx = { user: { id: user.id, email: user.email }, active: { companyId, companyName: "Pages Co", role: "member", adminScopes: [] }, profile: { fullName: null } };
  state.member = ctx as unknown as MemberContext as unknown as Record<string, unknown>;
  state.client = user.client;
}

/** Every message the person can page through, oldest first, and the counts on the way. */
async function pageThrough(user: TestUser, companyId = company) {
  as(user, companyId);
  const page = await getConversation(conversation);
  if (!page) return { messages: [] as { seq: number; content: string }[], counts: [] as number[] };
  const pages = [page.messages];
  const counts = [page.olderNotLoaded];
  while (counts.at(-1)! > 0) {
    const earlier = await loadEarlierMessagesAction({ conversationId: conversation, before: pages[0][0].seq });
    if (!earlier || earlier.messages.length === 0) break;
    pages.unshift(earlier.messages);
    counts.push(earlier.olderNotLoaded);
  }
  return { messages: pages.flat(), counts };
}

beforeAll(async () => {
  [olivier, nathalie, owner, ownerB, platform] = await Promise.all([
    createUser("pages-olivier", "Olivier"),
    createUser("pages-nathalie", "Nathalie"),
    createUser("pages-owner", "Owner"),
    createUser("pages-owner-b", "Owner B"),
    createUser("pages-platform", "Platform"),
  ]);
  await makePlatformAdmin(platform);
  company = await createCompany(owner, "Pages Co");
  companyB = await createCompany(ownerB, "Pages Co B");
  await addMember(owner, company, olivier);
  await addMember(owner, company, nathalie);
  const { data, error } = await olivier.client.from("conversations").insert({ company_id: company }).select("id").single();
  if (error) throw error;
  conversation = data.id;
  await sql(
    `insert into public.messages (conversation_id, company_id, author_type, author_id, content, status, created_at)
     select $1, $2, 'user', $3, 'M-' || lpad(g::text, 3, '0'), 'complete', now() - interval '1 day' + g * interval '1 second'
     from generate_series(1, $4::int) g`,
    [conversation, company, olivier.id, TOTAL],
  );
  [{ seq: sharedFrom }] = await sql<{ seq: number }>("select seq from public.messages where conversation_id = $1 and content = 'M-150'", [conversation]);
  const added = await olivier.client.rpc("add_conversation_participants", { p_conversation: conversation, p_users: [nathalie.id], p_from_seq: sharedFrom });
  if (added.error) throw added.error;
});

describe("a conversation's messages, page by page", () => {
  it("opens on the newest page and loads the earlier ones, in order, to the first message", async () => {
    const { messages, counts } = await pageThrough(olivier);
    expect(messages).toHaveLength(TOTAL);
    expect(messages[0].content).toBe("M-001");
    expect(messages.at(-1)!.content).toBe(`M-${TOTAL}`);
    expect(counts).toEqual([TOTAL - TIMELINE_PAGE, TOTAL - 2 * TIMELINE_PAGE, 0]);
    const seqs = messages.map((m) => m.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(TOTAL);
  });

  it("in a group, never pages before the history a participant was given", async () => {
    const { messages, counts } = await pageThrough(nathalie);
    expect(messages[0].content).toBe("M-150");
    expect(messages).toHaveLength(TOTAL - 149);
    expect(counts).toEqual([TOTAL - 149 - TIMELINE_PAGE, 0]);
    // Asking directly for what lies before her starting point gives nothing, and counts nothing.
    as(nathalie);
    expect(await loadEarlierMessagesAction({ conversationId: conversation, before: sharedFrom })).toEqual({ messages: [], olderNotLoaded: 0 });
    expect(await loadEarlierMessagesAction({ conversationId: conversation, before: sharedFrom - 50 })).toEqual({ messages: [], olderNotLoaded: 0 });
  });

  it("gives nothing to a colleague who does not take part, to another company, or to our team", async () => {
    for (const [user, companyId] of [
      [owner, company],
      [ownerB, companyB],
      [platform, company],
    ] as const) {
      as(user, companyId);
      expect(await getConversation(conversation)).toBeNull();
      expect(await loadEarlierMessagesAction({ conversationId: conversation, before: 100_000 })).toEqual({ messages: [], olderNotLoaded: 0 });
    }
  });
});

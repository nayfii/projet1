import { beforeAll, describe, expect, it, vi } from "vitest";
import { addMember, createCompany, createUser, serviceClient, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";

/**
 * Hide and conversation titles (functional audit item 5, Mission 06): with Hide on, a protected value
 * never sits in a conversation's title — neither the provisional one (the start of the first message,
 * set by the database) nor the AI's — and the title model never receives one. The title is shown in the
 * menu, in search and to everyone added later, so it keeps the placeholders; the messages keep showing
 * the real values to those who can see them. An IBAN and a colleague's name, as in the audit.
 */
vi.stubEnv("AI_FAKE_PROVIDER", "true");
vi.stubEnv("HIDE_ENCRYPTION_KEY", "test-only-hide-key-0123456789abcdefghijklmnop");
const state = vi.hoisted(() => ({ member: null as null | Record<string, unknown>, client: null as unknown, calls: [] as string[], titleReply: null as string | null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member }));
vi.mock("@/modules/providers/server/registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/providers/server/registry")>();
  return {
    ...real,
    getProvider: (id: Parameters<typeof real.getProvider>[0]) => {
      const provider = real.getProvider(id);
      return {
        ...provider,
        stream: (request: Parameters<typeof provider.stream>[0], signal: AbortSignal) => {
          state.calls.push(request.messages.flatMap((m) => m.content).map((p) => (p.type === "text" ? p.text : "")).join("\n"));
          const reply = state.titleReply;
          if (reply !== null && request.system.startsWith("Task: title a conversation.")) {
            return (async function* () {
              yield { type: "text" as const, delta: reply };
            })();
          }
          return provider.stream(request, signal);
        },
      };
    },
  };
});

const { createConversationMasker, loadDetectionLists } = await import("@/modules/hide/server/masker");
const { saveMessageMask } = await import("@/modules/hide/server/store");
const { spansToMask } = await import("@/modules/hide/mask");
const { DEFAULT_AUTO_CATEGORIES } = await import("@/modules/hide/categories");
const { refreshTitleAction } = await import("@/modules/conversations/server/title-actions");

const IBAN = "FR76 3000 6000 0112 3456 7890 189";
const PERSON = "Jean Dupont";
const FIRST = `Virement de 1 200 € sur ${IBAN} pour ${PERSON}`;
let owner: TestUser, olivier: TestUser;
let company: string;

const ctxOf = (user: TestUser) => ({ user: { id: user.id, email: user.email }, active: { companyId: company, role: "member", adminScopes: [] }, profile: { fullName: null } }) as unknown as MemberContext;
const titleOf = async (id: string) => (await sql<{ title: string | null }>("select title from public.conversations where id = $1", [id]))[0].title;

/** What the chat does for a message with Hide on: saved as typed (the person's session), then the masked copy (our server). */
async function send(conversation: string, text: string, hide = true) {
  const { data, error } = await olivier.client.from("messages").insert({ conversation_id: conversation, content: text }).select("id").single();
  if (error || !data) throw error;
  if (!hide) return;
  const masker = await createConversationMasker(conversation, await loadDetectionLists(olivier.client as unknown as UserClient, ctxOf(olivier)));
  const [{ masked }] = await masker.mask([{ text, spans: spansToMask(text, masker.detect(text), new Set(DEFAULT_AUTO_CATEGORIES), { modes: ["automatic"], blur: [], unblur: [] }) }]);
  await saveMessageMask(data.id, { maskedContent: masked, modes: ["automatic"], counts: null, spans: null });
}
async function answer(conversation: string) {
  const { error } = await serviceClient().from("messages").insert({ conversation_id: conversation, author_type: "assistant", author_id: null, content: "[TEST] Réponse.", status: "complete" });
  if (error) throw error;
}
async function newConversation() {
  const { data, error } = await olivier.client.from("conversations").insert({ company_id: company }).select("id").single();
  if (error || !data) throw error;
  return data.id;
}

beforeAll(async () => {
  [owner, olivier] = await Promise.all([createUser("ht-owner", "Owner Titres"), createUser("ht-olivier", "Olivier Durand")]);
  company = await createCompany(owner, "Titres Co");
  await addMember(owner, company, olivier);
  // A colleague's full name is on the company's lists (Hide masks it as a person).
  await addMember(owner, company, await createUser("ht-jean", PERSON));
  state.member = ctxOf(olivier) as unknown as Record<string, unknown>;
  state.client = olivier.client;
});

describe("the provisional title (the start of the first message)", () => {
  it("is made from what the model received: placeholders, never the IBAN or the name", async () => {
    const conversation = await newConversation();
    await send(conversation, FIRST);
    const title = await titleOf(conversation);
    expect(title).toMatch(/^Virement de .* sur \[IBAN_1\] pour \[PERSON_1\]$/);
    expect(title).not.toContain("FR76");
    expect(title).not.toContain("Dupont");
    // The message itself keeps what the person typed (shown to those who can see it).
    const [message] = await sql<{ content: string }>("select content from public.messages where conversation_id = $1", [conversation]);
    expect(message.content).toBe(FIRST);
  });

  it("is left as typed when Hide is off, and a later masked message never replaces a title", async () => {
    const conversation = await newConversation();
    await send(conversation, `Point avec ${PERSON}`, false);
    expect(await titleOf(conversation)).toBe(`Point avec ${PERSON}`);
    await send(conversation, FIRST);
    expect(await titleOf(conversation)).toBe(`Point avec ${PERSON}`);
  });

  it("a title renamed by hand is never replaced", async () => {
    const conversation = await newConversation();
    const { data } = await olivier.client.from("messages").insert({ conversation_id: conversation, content: FIRST }).select("id").single();
    await sql("update public.conversations set title = 'Paiement fournisseur', title_auto = false where id = $1", [conversation]);
    await saveMessageMask(data!.id, { maskedContent: "Virement sur [IBAN_1]", modes: ["automatic"], counts: null, spans: null });
    expect(await titleOf(conversation)).toBe("Paiement fournisseur");
  });
});

describe("the AI title", () => {
  it("keeps the placeholders the model was shown, and the model never receives a real value", async () => {
    const conversation = await newConversation();
    await send(conversation, FIRST);
    await answer(conversation);
    state.calls = [];
    const result = await refreshTitleAction({ conversationId: conversation });
    expect(result?.title).toContain("[IBAN_1]");
    const stored = await titleOf(conversation);
    expect(stored).toBe(result?.title);
    for (const text of [stored ?? "", ...state.calls]) {
      expect(text).not.toContain("FR76");
      expect(text).not.toContain("Dupont");
    }
  });

  it("an older title holding real values goes back to its placeholders before the model reads it", async () => {
    const conversation = await newConversation();
    await send(conversation, FIRST);
    await answer(conversation);
    // A title written before 2026-11-29 (real values restored into it), then two more questions.
    await sql("update public.conversations set title = $2 where id = $1", [conversation, `Virement ${IBAN} ${PERSON}`]);
    for (const q of ["Et pour le mois prochain ?", "Merci, autre chose ?"]) {
      await send(conversation, q);
      await answer(conversation);
    }
    state.calls = [];
    const result = await refreshTitleAction({ conversationId: conversation });
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0]).toContain("Current title: Virement [IBAN_1] [PERSON_1]");
    expect(state.calls[0]).not.toContain("FR76");
    expect(result?.title ?? "").not.toContain("FR76");
  });

  it("a conversation of more than 1,000 messages is titled from its latest question (bounded read)", async () => {
    const conversation = await newConversation();
    await sql(
      `insert into public.messages (conversation_id, author_type, author_id, content, status)
       select $1, case when g % 2 = 1 then 'user' else 'assistant' end, case when g % 2 = 1 then $2::uuid end, 'Ancien message ' || g, 'complete'
       from generate_series(1, 2398) g`,
      [conversation, olivier.id],
    );
    await send(conversation, "Sujet final : le budget 2027", false);
    await answer(conversation);
    // 1,200 questions (every third one is retitled); no current title, so the fake model names the latest one.
    await sql("update public.conversations set title = null where id = $1", [conversation]);
    const result = await refreshTitleAction({ conversationId: conversation });
    expect(result?.title).toBe("[TEST] Sujet final : le budget 2027");
  });

  it("a placeholder the model was not shown is stored inert (it could never be given a value)", async () => {
    const conversation = await newConversation();
    await send(conversation, `Facture pour ${PERSON}`);
    await answer(conversation);
    state.titleReply = "Facture [PERSON_1] [IBAN_7]";
    const result = await refreshTitleAction({ conversationId: conversation }).finally(() => (state.titleReply = null));
    expect(result?.title).toBe("Facture [PERSON_1] [IBAN 7]");
  });
});

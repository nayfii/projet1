import { beforeAll, describe, expect, it, vi } from "vitest";
import { addMember, createCompany, createUser, serviceClient, type TestUser } from "../helpers/supabase";

/**
 * The frame route of HTML artifacts (docs/CHAT_PARITY.md 16.1): `/api/messages/[id]/artifacts/[index]/frame` serves the
 * page a model wrote to the sandboxed frame of the workspace. Read with the person's session, so the database's rules
 * decide, as for downloads: a participant, a group newcomer only from their starting point, nobody else. Sent with
 * its own policy (sandboxed, no network, framed by our pages only) and without outside resources.
 */
const state = vi.hoisted(() => ({ member: null as null | Record<string, unknown>, client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member }));

const { GET } = await import("@/app/api/messages/[id]/artifacts/[index]/frame/route");
const { artifactFramePolicy } = await import("@/lib/csp");

let owner: TestUser, colleague: TestUser, outsider: TestUser;
let company: string, conversation: string, early: string, later: string;

const APP = (title: string, extra = "") =>
  [
    `Voici ${title}.`,
    "",
    "````artifact-html",
    `id: ${title.toLowerCase()}`,
    `title: ${title}`,
    "",
    `<!doctype html><html><head><title>${title}</title><link rel="stylesheet" href="https://cdn.example/a.css"><script src="https://cdn.example/t.js"></script></head>`,
    `<body><p id="s">…</p><script>document.getElementById("s").textContent = "Prêt"</script>${extra}</body></html>`,
    "````",
  ].join("\n");

async function answer(content: string) {
  const { data, error } = await serviceClient()
    .from("messages")
    .insert({ conversation_id: conversation, author_type: "assistant", content, provider: "openai", model_id: "gpt-6-luna", status: "complete" })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

/** The route, as `user` (null: signed out), loaded by a frame unless `dest` says otherwise. */
async function frame(user: TestUser | null, id: string, index = "0", dest: string | null = "iframe") {
  state.member = user ? ({ user: { id: user.id, email: user.email }, active: { companyId: company } } as unknown as Record<string, unknown>) : null;
  state.client = user?.client ?? null;
  const headers = dest ? { "sec-fetch-dest": dest } : undefined;
  return GET(new Request(`http://localhost/api/messages/${id}/artifacts/${index}/frame`, { headers }), { params: Promise.resolve({ id, index }) } as never);
}

beforeAll(async () => {
  [owner, colleague, outsider] = await Promise.all([createUser("frame-owner", "Owner"), createUser("frame-colleague", "Colleague"), createUser("frame-outsider", "Outsider")]);
  company = await createCompany(owner, "Frame Co");
  await addMember(owner, company, colleague);
  await createCompany(outsider, "Elsewhere Co");
  const conv = await owner.client.from("conversations").insert({ company_id: company }).select("id").single();
  if (conv.error) throw conv.error;
  conversation = conv.data.id;
  const q = await owner.client.from("messages").insert({ conversation_id: conversation, content: "Fais-moi un compteur" });
  if (q.error) throw q.error;
  early = await answer(`${APP("Compteur")}\n\n${["````artifact-document", "id: note", "title: Note", "", "# Note", "````"].join("\n")}`);
}, 60_000);

describe("the frame of an HTML artifact", () => {
  it("serves the page to a participant, with its own policy and none of its outside resources", async () => {
    const response = await frame(owner, early);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("content-security-policy")).toBe(artifactFramePolicy());
    expect(response.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const page = await response.text();
    expect(page).toContain('document.getElementById("s").textContent = "Prêt"');
    expect(page).not.toMatch(/<link|<script[^>]*src/i);
  });

  it("serves frames only: opened as a page of its own (a new tab), the document is refused", async () => {
    for (const dest of ["document", "script", "empty"]) {
      const response = await frame(owner, early, "0", dest);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "frame_only" });
    }
    // A client that says nothing about the request (no browser): served, still under the sandbox policy.
    expect((await frame(owner, early, "0", null)).status).toBe(200);
  });

  it("serves HTML artifacts only, by their place among the message's artifacts", async () => {
    expect((await frame(owner, early, "1")).status).toBe(404); // the document beside it
    expect((await frame(owner, early, "2")).status).toBe(404);
    expect((await frame(owner, early, "51")).status).toBe(400);
    expect((await frame(owner, "not-a-message")).status).toBe(400);
  });

  it("is refused to anyone the conversation is not shared with: a colleague, another company, a signed-out visitor", async () => {
    expect((await frame(colleague, early)).status).toBe(404);
    expect((await frame(outsider, early)).status).toBe(404);
    expect((await frame(null, early)).status).toBe(403);
  });

  it("follows a group newcomer's starting point: only what was written from it", async () => {
    const { error } = await owner.client.rpc("add_conversation_participants", { p_conversation: conversation, p_users: [colleague.id] });
    expect(error).toBeNull();
    expect((await frame(colleague, early)).status).toBe(404);
    later = await answer(APP("Minuteur"));
    const response = await frame(colleague, later);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<title>Minuteur</title>");
  });

  it("serves the largest page a message can hold (the size cap is above it: tests/unit/artifacts.test.ts)", async () => {
    const big = await answer(APP("Grand", `<p>${"x".repeat(98_000)}</p>`));
    expect((await frame(owner, big)).status).toBe(200);
  });
});

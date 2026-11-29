import { beforeAll, describe, expect, it, vi } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { addMember, createCompany, createUser, serviceClient, sql, type TestUser } from "../helpers/supabase";
import { RATE_LIMITS } from "@/modules/usage/rate-limits";

/**
 * Downloads of an artifact (docs/CHAT_PARITY.md 16.4): `/api/messages/[id]/artifacts/[index]` builds the file on our
 * server from the stored artifact, read with the person's session (RLS: participants only). PowerPoint for slides, a
 * self-contained web page for documents; formats a kind does not offer are refused.
 */
const state = vi.hoisted(() => ({ member: null as null | Record<string, unknown>, client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member }));
vi.mock("next-intl/server", () => ({ getLocale: async () => "fr", getTranslations: async () => (key: string) => key }));

const { GET } = await import("@/app/api/messages/[id]/artifacts/[index]/route");

let owner: TestUser, colleague: TestUser;
let company: string, conversation: string, deck: string, doc: string;

const block = (kind: string, id: string, title: string, body: string) => ["Voici.", "", `\`\`\`\`artifact-${kind}`, `id: ${id}`, `title: ${title}`, "", body, "````"].join("\n");

async function answer(content: string) {
  const { data, error } = await serviceClient()
    .from("messages")
    .insert({ conversation_id: conversation, author_type: "assistant", content, provider: "openai", model_id: "gpt-6-luna", status: "complete" })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

async function download(user: TestUser, id: string, format: string, index = "0") {
  state.member = { user: { id: user.id, email: user.email }, active: { companyId: company } } as unknown as Record<string, unknown>;
  state.client = user.client;
  return GET(new Request(`http://localhost/api/messages/${id}/artifacts/${index}?format=${format}`), { params: Promise.resolve({ id, index }) } as never);
}

beforeAll(async () => {
  [owner, colleague] = await Promise.all([createUser("downloads-owner", "Owner"), createUser("downloads-colleague", "Colleague")]);
  company = await createCompany(owner, "Downloads Co");
  await addMember(owner, company, colleague);
  const conv = await owner.client.from("conversations").insert({ company_id: company }).select("id").single();
  if (conv.error) throw conv.error;
  conversation = conv.data.id;
  const q = await owner.client.from("messages").insert({ conversation_id: conversation, content: "Une présentation et une note" });
  if (q.error) throw q.error;
  deck = await answer(block("slides", "lancement", "Lancement", "# Lancement\n- 200 clients\n\n---\n\n# Calendrier\n| Mois | Action |\n|---|---|\n| Mars | Annonce |"));
  doc = await answer(block("document", "note", "Note <interne>", "# Note\n\n**Client :** <script>alert(1)</script> Martin"));
});

describe("artifact downloads (16.4)", () => {
  it("slides as PowerPoint: a package with one slide per slide, named after the deck", async () => {
    const response = await download(owner, deck, "pptx");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.presentationml.presentation");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="lancement.pptx"');
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    expect(Object.keys(files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toHaveLength(2);
    expect(strFromU8(files["ppt/slides/slide2.xml"])).toContain("<a:tbl>");
  });

  it("a document as a web page: escaped, with a policy that loads and runs nothing", async () => {
    const response = await download(owner, doc, "html");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="note-interne.html"');
    const page = await response.text();
    expect(page).toContain("Content-Security-Policy");
    expect(page).toContain("<strong>Client :</strong>");
    expect(page).not.toContain("<script>");
  });

  it("refuses a format the kind does not offer, and a reader who is not a participant", async () => {
    expect((await download(owner, deck, "html")).status).toBe(400);
    expect((await download(owner, doc, "pptx")).status).toBe(400);
    expect((await download(colleague, deck, "pptx")).status).toBe(404);
  });

  it("files built on our server are bounded per person: 429 with the seconds to wait once the minute is full", async () => {
    if (new Date().getSeconds() >= 57) await new Promise((r) => setTimeout(r, 4000));
    const { max, windowSeconds } = RATE_LIMITS.export;
    await sql(
      `insert into public.rate_limit_counters (user_id, bucket, window_start, hits)
       values ($1, 'export', to_timestamp(floor(extract(epoch from now()) / $2) * $2), $3)
       on conflict (user_id, bucket) do update set window_start = excluded.window_start, hits = excluded.hits`,
      [owner.id, windowSeconds, max],
    );
    const refused = await download(owner, deck, "pptx");
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    await sql("delete from public.rate_limit_counters where user_id = $1 and bucket = 'export'", [owner.id]);
  });
});

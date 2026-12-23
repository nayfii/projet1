import { randomUUID } from "node:crypto";
import { unzipSync, strFromU8 } from "fflate";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { addMember, createClientRecord, createCompany, createUser, makePlatformAdmin, passTwoStep, serviceClient, sql, type TestUser } from "../helpers/supabase";
import { totpCode } from "../helpers/totp";
import type { MemberContext } from "@/lib/auth/guards";

/**
 * Mission 07 part 2 (docs/SECURITY.md "Export and deletion"; scenario J), against the real local database with
 * real users, RLS and Storage:
 * - "Exporter mes données": the ZIP holds what the person may read today — nothing they cannot open (a
 *   restricted client they left, messages before they joined a group), nothing from another company;
 * - the company's export (its Owner only) holds no conversation, no personal memory, no private meeting;
 * - our platform admin can neither ask for an export nor read one; nobody but the person who asked can;
 * - "Supprimer mon compte": personal data gone (rows and files), shared content kept as "Ancien membre",
 *   group conversations handed over, the only Owner refused, the e-mail and a fresh second-step code checked;
 * - "Supprimer l'entreprise": reversible during the grace period (AI and connected apps stopped meanwhile),
 *   complete after it — every row, every stored file, the accounts that belonged to it only;
 * - what was deleted can no longer be found by search, given as a source or put in an AI context.
 */

vi.stubEnv("AI_FAKE_PROVIDER", "true");
const state = vi.hoisted(() => ({
  member: null as null | Record<string, unknown>,
  client: null as unknown,
  after: [] as Promise<unknown>[],
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => void state.after.push(Promise.resolve().then(task)),
}));
vi.mock("next-intl/server", () => ({ getLocale: async () => "fr", getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member }));
vi.mock("@/lib/auth/context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/context")>()),
  getAppContext: async () => (state.member ? { ...state.member, twoStep: null } : null),
}));
vi.mock("@/i18n/request", () => ({ resolveLocale: async () => "fr", default: () => ({}) }));

const exportsRoute = await import("@/app/api/exports/route");
const downloadRoute = await import("@/app/api/exports/[id]/download/route");
const { deleteMyAccountAction, scheduleCompanyDeletionAction, cancelCompanyDeletionAction } = await import("@/modules/lifecycle/server/actions");
const { purgeDeletedCompanies, drainStoragePurge } = await import("@/modules/lifecycle/server/erasure");
const { runMaintenance } = await import("@/modules/lifecycle/server/maintenance");
const { prepareChatTurn } = await import("@/modules/conversations/server/chat-service");
const { providerAvailability } = await import("@/modules/integrations/server/access");
const { myMemorySpaces, retrievePassages } = await import("@/modules/memory/server/retrieval");

const service = serviceClient();
const run = randomUUID().slice(0, 6);
let owner: TestUser, bob: TestUser, carol: TestUser & { totpSecret?: string }, eve: TestUser, dual: TestUser, platform: TestUser;
let company: string, other: string, companySpace: string, restricted: string, restrictedSpace: string, openClient: string;

type Role = "owner" | "admin" | "member";
const memberships = new Map<string, { companyId: string; companyName: string; role: Role }[]>();

function as(user: TestUser, companyId = company, extra: Record<string, unknown> = {}) {
  const mine = memberships.get(user.id) ?? [];
  const active = mine.find((m) => m.companyId === companyId) ?? mine[0];
  state.member = {
    user: { id: user.id, email: user.email },
    profile: { fullName: user.email },
    memberships: mine.map((m) => ({ ...m, companyStatus: "active", adminScopes: [], memberStatus: "active", onboardingCompletedAt: null })),
    active: active ? { ...active, companyStatus: "active", adminScopes: [], memberStatus: "active", onboardingCompletedAt: null, ...extra } : null,
    isPlatformAdmin: false,
  };
  state.client = user.client;
}
function asPlatform() {
  // Our team: signed in (two-step passed), member of no company — what memberOrNull returns then is null.
  state.member = null;
  state.client = platform.client;
}

const note = (label: string) => `${label}-${run}`;
const SECRET = {
  bobNote: note("NOTE-BOB"),
  ownerNote: note("NOTE-OWNER"),
  bobPrivate: note("PRIVE-BOB"),
  ownerPrivate: note("PRIVE-OWNER"),
  groupBefore: note("AVANT-ARRIVEE"),
  groupAfter: note("APRES-ARRIVEE"),
  bobEntry: note("ENTREE-BOB"),
  restrictedEntry: note("ENTREE-RESTREINTE"),
  otherCompany: note("AUTRE-ENTREPRISE"),
  privateMeeting: note("REUNION-PRIVEE"),
  sharedMeeting: note("REUNION-PARTAGEE"),
  linkedMeeting: note("REUNION-CLIENT"),
};

async function upload(bucket: string, path: string, body: string, contentType = "text/plain") {
  const { error } = await service.storage.from(bucket).upload(path, new Blob([body], { type: contentType }), { contentType, upsert: true });
  if (error) throw error;
}
const objectExists = async (bucket: string, name: string) =>
  (await sql<{ n: number }>("select count(*)::int as n from storage.objects where bucket_id = $1 and name = $2", [bucket, name]))[0].n > 0;

async function conversation(user: TestUser, companyId: string, title: string): Promise<string> {
  const { data, error } = await user.client.from("conversations").insert({ company_id: companyId, title }).select("id").single();
  if (error) throw error;
  return data.id;
}
async function message(conversationId: string, authorId: string | null, content: string, role: "user" | "assistant" = "user") {
  await sql(
    `insert into public.messages (conversation_id, author_type, author_id, content, status, provider, model_id, model_label)
     values ($1, $2, $3, $4, 'complete', $5, $6, $7)`,
    [conversationId, role, role === "user" ? authorId : null, content, role === "assistant" ? "openai" : null, role === "assistant" ? "gpt-test" : null, role === "assistant" ? "ChatGPT" : null],
  );
}

/** Runs the export route as `user` and waits for the ZIP; returns its files (path → text) and the row. */
async function exportAs(user: TestUser, kind: "personal" | "company", companyId = company) {
  as(user, companyId);
  state.after = [];
  const response = await exportsRoute.POST(new Request("http://test/api/exports", { method: "POST", body: JSON.stringify({ kind }) }));
  expect(response.status).toBe(202);
  const { id } = (await response.json()) as { id: string };
  await Promise.all(state.after);
  const status = await exportsRoute.GET(new Request(`http://test/api/exports?kind=${kind}`));
  const view = ((await status.json()) as { export: { id: string; status: string; parts: { index: number }[] } }).export;
  expect(view.id).toBe(id);
  expect(view.status).toBe("ready");
  const [row] = await sql<{ files: { path: string }[] }>("select files from public.data_exports where id = $1", [id]);
  const files = new Map<string, Uint8Array>();
  for (const part of row.files) {
    const { data, error } = await user.client.storage.from("data-exports").download(part.path);
    if (error || !data) throw error ?? new Error("no part");
    for (const [path, bytes] of Object.entries(unzipSync(new Uint8Array(await data.arrayBuffer())))) files.set(path, bytes);
  }
  const all = [...files.entries()].map(([p, b]) => `${p}\n${strFromU8(b)}`).join("\n");
  return { id, files, all, paths: [...files.keys()], row };
}

let groupConversation: string, bobPrivateConversation: string, ownerPrivateConversation: string;
let privateMeeting: string, sharedMeeting: string, linkedMeeting: string;
let bobEntry: string, bobDocPath: string, bobAttachmentPath: string, bobWorkflowPersonal: string, bobWorkflowCompany: string, bobToolPrivate: string, bobToolCompany: string;
let bobConnection: string;
const purgedSpaces: string[] = [];

beforeAll(async () => {
  [owner, bob, carol, eve, dual, platform] = await Promise.all([
    createUser("dr-owner", "Odile Owner"),
    createUser("dr-bob", "Bob Martin"),
    createUser("dr-carol", "Carol Petit"),
    createUser("dr-eve", "Eve Autre"),
    createUser("dr-dual", "Dana Double"),
    createUser("dr-platform", "Plateforme"),
  ]);
  await makePlatformAdmin(platform);
  company = await createCompany(owner, `Données ${run}`);
  other = await createCompany(eve, `Autre ${run}`);
  await addMember(owner, company, bob);
  await addMember(owner, company, carol);
  await addMember(owner, company, dual);
  await addMember(eve, other, dual);
  memberships.set(owner.id, [{ companyId: company, companyName: `Données ${run}`, role: "owner" }]);
  memberships.set(bob.id, [{ companyId: company, companyName: `Données ${run}`, role: "member" }]);
  memberships.set(carol.id, [{ companyId: company, companyName: `Données ${run}`, role: "member" }]);
  memberships.set(eve.id, [{ companyId: other, companyName: `Autre ${run}`, role: "owner" }]);
  memberships.set(dual.id, [
    { companyId: company, companyName: `Données ${run}`, role: "member" },
    { companyId: other, companyName: `Autre ${run}`, role: "member" },
  ]);

  [{ id: companySpace }] = await sql<{ id: string }>("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [company]);
  restricted = await createClientRecord(owner, company, `Restreint ${run}`, "restricted");
  openClient = await createClientRecord(owner, company, `Ouvert ${run}`, "open");
  [{ id: restrictedSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [restricted]);

  // Personal memory.
  await sql("insert into public.personal_memory (company_id, user_id, content) values ($1, $2, $3), ($1, $4, $5)", [company, bob.id, SECRET.bobNote, owner.id, SECRET.ownerNote]);

  // Conversations: Bob's private one (with a file), the Owner's private one, a group one Bob runs, Carol joined late.
  bobPrivateConversation = await conversation(bob, company, `Privée Bob ${run}`);
  await message(bobPrivateConversation, bob.id, SECRET.bobPrivate);
  await message(bobPrivateConversation, null, `Réponse ${SECRET.bobPrivate}`, "assistant");
  bobAttachmentPath = `${bobPrivateConversation}/${randomUUID()}.txt`;
  await upload("chat-attachments", bobAttachmentPath, `fichier ${SECRET.bobPrivate}`);
  await sql(
    `insert into public.conversation_attachments (conversation_id, company_id, uploaded_by, filename, mime_type, size_bytes, storage_path, kind, bucket)
     values ($1, $2, $3, 'note-bob.txt', 'text/plain', 40, $4, 'document', 'chat-attachments')`,
    [bobPrivateConversation, company, bob.id, bobAttachmentPath],
  );
  ownerPrivateConversation = await conversation(owner, company, `Privée Owner ${run}`);
  await message(ownerPrivateConversation, owner.id, SECRET.ownerPrivate);
  groupConversation = await conversation(bob, company, `Groupe ${run}`);
  await message(groupConversation, bob.id, SECRET.groupBefore);
  await sql("update public.conversations set is_group = true where id = $1", [groupConversation]);
  const [{ seq }] = await sql<{ seq: number }>("select coalesce(max(seq), 0) + 1 as seq from public.messages where conversation_id = $1", [groupConversation]);
  await sql("insert into public.conversation_participants (conversation_id, company_id, user_id, role, visible_from_seq, added_by) values ($1, $2, $3, 'participant', $4, $5)", [
    groupConversation,
    company,
    carol.id,
    seq,
    bob.id,
  ]);
  await message(groupConversation, carol.id, `Carol ${SECRET.groupAfter}`);
  await message(groupConversation, bob.id, `Bob ${SECRET.groupAfter}`);

  // Memory: Bob writes in the company's memory and adds a document; he also wrote in the restricted client's
  // memory while assigned, then lost the assignment.
  [{ id: bobEntry }] = await sql<{ id: string }>(
    "insert into public.memory_entries (space_id, company_id, title, content, source_type, author_id) values ($1, $2, 'Procédure', $3, 'manual', $4) returning id",
    [companySpace, company, SECRET.bobEntry, bob.id],
  );
  await sql("insert into public.memory_entries (space_id, company_id, title, content, source_type, author_id) values ($1, $2, 'Secret client', $3, 'manual', $4)", [
    restrictedSpace,
    company,
    SECRET.restrictedEntry,
    bob.id,
  ]);
  bobDocPath = `${companySpace}/${randomUUID()}.txt`;
  await upload("memory-documents", bobDocPath, `document ${SECRET.bobEntry}`);
  await sql(
    "insert into public.documents (space_id, company_id, filename, mime_type, size_bytes, storage_path, uploaded_by, status, extracted_text) values ($1, $2, 'procedure.txt', 'text/plain', 30, $3, $4, 'ready', $5)",
    [companySpace, company, bobDocPath, bob.id, `document ${SECRET.bobEntry}`],
  );
  const restrictedDoc = `${restrictedSpace}/${randomUUID()}.txt`;
  await upload("memory-documents", restrictedDoc, `restreint ${SECRET.restrictedEntry}`);
  await sql(
    "insert into public.documents (space_id, company_id, filename, mime_type, size_bytes, storage_path, uploaded_by, status) values ($1, $2, 'secret-client.txt', 'text/plain', 30, $3, $4, 'ready')",
    [restrictedSpace, company, restrictedDoc, bob.id],
  );

  // Meetings: Bob's private one, one shared with Carol, one linked to the open client; each with audio.
  const meeting = async (title: string, transcript: string, extra: { client?: string } = {}) => {
    const [{ id }] = await sql<{ id: string }>(
      "insert into public.meetings (company_id, created_by, title, source, status, client_id, duration_ms, report) values ($1, $2, $3, 'recording', 'ready', $4, 60000, $5) returning id",
      [company, bob.id, title, extra.client ?? null, JSON.stringify({ summary: `Résumé ${transcript}`, decisions: ["Décider"], actions: [], questions: [] })],
    );
    await sql("insert into public.meeting_segments (meeting_id, company_id, part_seq, idx, start_ms, content) values ($1, $2, 0, 0, 0, $3)", [id, company, transcript]);
    const audio = `${id}/parts/00000.webm`;
    await upload("meeting-media", audio, "audio", "audio/webm");
    await sql("insert into public.meeting_parts (meeting_id, company_id, seq, duration_ms, size_bytes, mime_type, storage_path) values ($1, $2, 0, 60000, 5, 'audio/webm', $3)", [id, company, audio]);
    return id;
  };
  privateMeeting = await meeting(`Réunion privée ${run}`, SECRET.privateMeeting);
  sharedMeeting = await meeting(`Réunion partagée ${run}`, SECRET.sharedMeeting);
  await sql("insert into public.meeting_shares (meeting_id, company_id, user_id, shared_by) values ($1, $2, $3, $4)", [sharedMeeting, company, carol.id, bob.id]);
  linkedMeeting = await meeting(`Réunion client ${run}`, SECRET.linkedMeeting, { client: openClient });

  // Tools, workflows, a connected app, usage, an avatar.
  [{ id: bobToolPrivate }] = await sql<{ id: string }>("insert into public.agents (company_id, kind, name, instructions, visibility, created_by) values ($1, 'tool', 'Outil perso Bob', 'Faire X.', 'private', $2) returning id", [company, bob.id]);
  [{ id: bobToolCompany }] = await sql<{ id: string }>(
    "insert into public.agents (company_id, kind, name, instructions, visibility, publication, created_by) values ($1, 'tool', 'Outil équipe Bob', 'Faire Y.', 'company', 'approved', $2) returning id",
    [company, bob.id],
  );
  [{ id: bobWorkflowPersonal }] = await sql<{ id: string }>("insert into public.workflows (company_id, owner_id, scope, name) values ($1, $2, 'personal', 'Perso Bob') returning id", [company, bob.id]);
  [{ id: bobWorkflowCompany }] = await sql<{ id: string }>("insert into public.workflows (company_id, owner_id, scope, name, status) values ($1, $2, 'company', 'Partagé Bob', 'active') returning id", [company, bob.id]);
  [{ id: bobConnection }] = await sql<{ id: string }>(
    "insert into public.integration_connections (company_id, provider, scope, owner_id, account_label, apps, status) values ($1, 'google', 'personal', $2, 'bob@gmail.test', '{gmail}', 'active') returning id",
    [company, bob.id],
  );
  await sql("insert into public.integration_tokens (connection_id, access_token) values ($1, 'sealed-token')", [bobConnection]);
  await sql("insert into public.usage_events (company_id, user_id, feature, status, credits) values ($1, $2, 'chat', 'ok', 7), ($1, $3, 'chat', 'ok', 3)", [
    company,
    bob.id,
    owner.id,
  ]);
  await upload("avatars", `${bob.id}/${randomUUID()}.webp`, "avatar", "image/webp");
  const [{ name: avatar }] = await sql<{ name: string }>("select name from storage.objects where bucket_id = 'avatars' and name like $1 limit 1", [`${bob.id}/%`]);
  await sql("update public.profiles set avatar_path = $2 where id = $1", [bob.id, avatar]);

  // Another company's data, which nobody here may receive.
  const otherConversation = await conversation(eve, other, `Autre ${run}`);
  await message(otherConversation, eve.id, SECRET.otherCompany);
});

describe("Exporter mes données", () => {
  it("holds what the person may read, as JSON and Markdown, with a README in French and English", async () => {
    const { paths, all, files } = await exportAs(bob, "personal");
    expect(paths).toContain("README.md");
    const readme = strFromU8(files.get("README.md")!);
    expect(readme).toContain("## Français");
    expect(readme).toContain("## English");
    for (const part of ["profile/profile.json", "personal-memory/personal-memory.json", "personal-memory/personal-memory.md", "conversations/conversations.json", "memory/entries.json", "memory/entries.md", "documents/documents.json", "meetings/meetings.json", "tools/tools.json", "tools/workflows.json", "usage/usage.json", "usage/usage.csv"]) {
      expect(paths).toContain(part);
    }
    // Their own things.
    for (const s of [SECRET.bobNote, SECRET.bobPrivate, SECRET.bobEntry, SECRET.privateMeeting, SECRET.sharedMeeting, "Outil perso Bob", "Perso Bob"]) expect(all).toContain(s);
    // The original files: the document they added, the file they attached, their avatar.
    expect(paths.some((p) => p.startsWith("documents/") && p.endsWith("procedure.txt"))).toBe(true);
    expect(paths).toContain("conversations/files/note-bob.txt");
    expect(paths.some((p) => p.startsWith("profile/avatar."))).toBe(true);
    // Their usage in credits, never a cost.
    const usage = JSON.parse(strFromU8(files.get("usage/usage.json")!)) as { events: { credits: number }[] };
    expect(usage.events.map((e) => e.credits)).toEqual([7]);
    expect(all).not.toMatch(/estimated_cost|usd/i);
  });

  it("holds nothing they cannot read: a restricted client they are not assigned to, someone else's notes or conversation, another company", async () => {
    const { all } = await exportAs(bob, "personal");
    for (const s of [SECRET.restrictedEntry, "secret-client.txt", SECRET.ownerNote, SECRET.ownerPrivate, SECRET.otherCompany]) expect(all).not.toContain(s);
  });

  it("in a shared conversation, only the messages visible to them", async () => {
    const { all } = await exportAs(carol, "personal");
    expect(all).toContain(`Carol ${SECRET.groupAfter}`);
    expect(all).toContain(`Bob ${SECRET.groupAfter}`);
    expect(all).not.toContain(SECRET.groupBefore);
    // Carol was shared one meeting; the private one and the client's are not "hers".
    expect(all).toContain(SECRET.sharedMeeting);
    expect(all).not.toContain(SECRET.privateMeeting);
    expect(all).not.toContain(SECRET.bobNote);
  });

  it("one at a time, a few per hour; the link is the requester's only and lives a minute", async () => {
    const { id, row } = await exportAs(owner, "personal");
    // The download route signs a one-minute link for the person who asked.
    as(owner);
    const response = await downloadRoute.GET(new Request(`http://test/api/exports/${id}/download?part=1`), { params: Promise.resolve({ id }) } as never);
    expect(response.status).toBe(303);
    const location = response.headers.get("Location")!;
    const token = new URL(location).searchParams.get("token")!;
    const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as { iat: number; exp: number };
    expect(claims.exp - claims.iat).toBe(60);
    // Colleagues cannot see it, sign it or download it; neither can the route for them.
    as(bob);
    expect((await bob.client.from("data_exports").select("id").eq("id", id)).data).toEqual([]);
    expect((await bob.client.storage.from("data-exports").createSignedUrl(row.files[0].path, 60)).data).toBeNull();
    expect((await bob.client.storage.from("data-exports").download(row.files[0].path)).data).toBeNull();
    expect((await downloadRoute.GET(new Request(`http://test/api/exports/${id}/download?part=1`), { params: Promise.resolve({ id }) } as never)).status).toBe(404);
    // One running export per person and kind.
    await sql("update public.data_exports set status = 'running' where id = $1", [id]);
    as(owner);
    const busy = await exportsRoute.POST(new Request("http://test/api/exports", { method: "POST", body: JSON.stringify({ kind: "personal" }) }));
    expect(busy.status).toBe(409);
    expect(((await busy.json()) as { error: string }).error).toBe("export_running");
    await sql("update public.data_exports set status = 'failed' where id = $1", [id]);
  });

  it("the clock fails an interrupted export and expires a finished one after 24 hours; their files go", async () => {
    const { id, row } = await exportAs(dual, "personal");
    await sql("update public.data_exports set expires_at = now() - interval '1 minute' where id = $1", [id]);
    as(dual);
    const view = ((await (await exportsRoute.GET(new Request("http://test/api/exports?kind=personal"))).json()) as { export: { status: string; parts: unknown[] } }).export;
    expect(view.status).toBe("expired");
    expect(view.parts).toEqual([]);
    expect((await dual.client.storage.from("data-exports").createSignedUrl(row.files[0].path, 60)).data).toBeNull();
    await runMaintenance();
    expect((await sql<{ status: string }>("select status from public.data_exports where id = $1", [id]))[0].status).toBe("expired");
    expect(await objectExists("data-exports", row.files[0].path)).toBe(false);
  });
});

describe("Exporter les données de l'entreprise", () => {
  it("is the Owner's only (route and database)", async () => {
    as(bob);
    expect((await exportsRoute.POST(new Request("http://test/api/exports", { method: "POST", body: JSON.stringify({ kind: "company" }) }))).status).toBe(403);
    const { error } = await bob.client.rpc("request_data_export", { p_company: company, p_kind: "company" });
    expect(error?.message).toBe("owner_only");
  });

  it("holds the company's settings, members, clients, memories, documents, linked meetings, tools, usage and activity — no conversation, no personal memory, no private meeting", async () => {
    const { paths, all } = await exportAs(owner, "company");
    for (const part of ["company/company.json", "members/members.json", "members/members.csv", "clients/clients.json", "memory/memories.json", "memory/entries.json", "documents/documents.json", "meetings/meetings.json", "tools/tools.json", "tools/apps-settings.json", "tools/workflows.json", "usage/usage.csv", "activity/activity.json"]) {
      expect(paths).toContain(part);
    }
    for (const s of [bob.email, `Restreint ${run}`, SECRET.bobEntry, SECRET.restrictedEntry, "secret-client.txt", SECRET.linkedMeeting, linkedMeeting, "Outil équipe Bob", "Partagé Bob", "client.created"]) expect(all).toContain(s);
    // Never: anybody's conversation (the Owner's own included), personal memory, a meeting private to someone, another company.
    for (const s of [SECRET.ownerPrivate, SECRET.bobPrivate, SECRET.groupBefore, SECRET.groupAfter, SECRET.ownerNote, SECRET.bobNote, SECRET.privateMeeting, SECRET.sharedMeeting, "Outil perso Bob", "Perso Bob", SECRET.otherCompany]) {
      expect(all).not.toContain(s);
    }
    expect(paths.some((p) => p.startsWith("conversations/") || p.startsWith("personal-memory/"))).toBe(false);
  });
});

describe("our platform admin", () => {
  it("can neither ask for an export nor read one", async () => {
    asPlatform();
    expect((await exportsRoute.POST(new Request("http://test/api/exports", { method: "POST", body: JSON.stringify({ kind: "company" }) }))).status).toBe(403);
    for (const kind of ["personal", "company"]) {
      const { error } = await platform.client.rpc("request_data_export", { p_company: company, p_kind: kind });
      expect(error?.message).toBe("forbidden");
    }
    expect((await platform.client.from("data_exports").select("id")).data).toEqual([]);
    const [{ path }] = await sql<{ path: string }>("select files->0->>'path' as path from public.data_exports where company_id = $1 and status = 'ready' limit 1", [company]);
    expect((await platform.client.storage.from("data-exports").createSignedUrl(path, 60)).data).toBeNull();
    expect((await platform.client.storage.from("data-exports").download(path)).data).toBeNull();
    // Nor schedule, nor cancel, a company's deletion.
    expect((await platform.client.rpc("schedule_company_deletion", { p_company: company, p_confirm_name: `Données ${run}` })).error?.message).toBe("owner_only");
    expect((await platform.client.rpc("cancel_company_deletion", { p_company: company })).error?.message).toBe("owner_only");
  });
});

describe("Supprimer mon compte", () => {
  it("refuses the company's only Owner, plainly (action and database)", async () => {
    as(owner);
    expect(await deleteMyAccountAction({ email: owner.email })).toEqual({ ok: false, error: "sole_owner" });
    expect((await owner.client.rpc("erase_my_account", { p_confirm_email: owner.email })).error?.message).toBe("sole_owner");
  });

  it("needs the e-mail retyped, and a fresh code when two-step sign-in is on", async () => {
    as(bob);
    expect(await deleteMyAccountAction({ email: "someone@else.test" })).toEqual({ ok: false, error: "email_mismatch" });
    expect((await bob.client.rpc("erase_my_account", { p_confirm_email: "someone@else.test" })).error?.message).toBe("email_mismatch");
    await passTwoStep(carol);
    as(carol);
    expect(await deleteMyAccountAction({ email: carol.email })).toEqual({ ok: false, error: "two_step_required" });
    expect(await deleteMyAccountAction({ email: carol.email, code: "000000" })).toEqual({ ok: false, error: "two_step_invalid" });
    expect((await sql("select 1 from auth.users where id = $1", [carol.id])).length).toBe(1);
  });

  it("removes what is only theirs, keeps the company's content as a former member's, hands group conversations over", async () => {
    as(bob);
    expect(await deleteMyAccountAction({ email: bob.email.toUpperCase() })).toEqual({ ok: true });

    // The account, profile and everything only theirs.
    expect(await sql("select 1 from auth.users where id = $1", [bob.id])).toHaveLength(0);
    expect(await sql("select 1 from public.profiles where id = $1", [bob.id])).toHaveLength(0);
    expect(await sql("select 1 from public.personal_memory where content = $1", [SECRET.bobNote])).toHaveLength(0);
    expect(await sql("select 1 from public.conversations where id = $1", [bobPrivateConversation])).toHaveLength(0);
    expect(await sql("select 1 from public.messages where content like $1", [`%${SECRET.bobPrivate}%`])).toHaveLength(0);
    expect(await objectExists("chat-attachments", bobAttachmentPath)).toBe(false);
    expect(await sql("select 1 from storage.objects where bucket_id = 'avatars' and name like $1", [`${bob.id}/%`])).toHaveLength(0);
    expect(await sql("select 1 from public.meetings where id = $1", [privateMeeting])).toHaveLength(0);
    expect(await sql("select 1 from public.workflows where id = $1", [bobWorkflowPersonal])).toHaveLength(0);
    expect(await sql("select 1 from public.agents where id = $1", [bobToolPrivate])).toHaveLength(0);
    expect(await sql("select 1 from public.integration_connections where id = $1", [bobConnection])).toHaveLength(0);
    expect(await sql("select 1 from public.integration_tokens where connection_id = $1", [bobConnection])).toHaveLength(0);
    expect(await sql("select 1 from public.invitations where lower(email) = lower($1)", [bob.email])).toHaveLength(0);
    expect(await sql("select 1 from public.data_exports where user_id = $1", [bob.id])).toHaveLength(0);
    expect(await sql("select 1 from storage.objects where bucket_id = 'data-exports' and name like $1", [`${bob.id}/%`])).toHaveLength(0);
    // Every recording goes: the private meeting's and the shared one's (its transcript and report stay).
    expect(await sql("select 1 from storage.objects where bucket_id = 'meeting-media' and (name like $1 or name like $2)", [`${privateMeeting}/%`, `${sharedMeeting}/%`])).toHaveLength(0);

    // What belongs to the company stays, by a former member.
    const [entry] = await sql<{ author_id: string | null }>("select author_id from public.memory_entries where id = $1", [bobEntry]);
    expect(entry.author_id).toBeNull();
    const [doc] = await sql<{ uploaded_by: string | null }>("select uploaded_by from public.documents where storage_path = $1", [bobDocPath]);
    expect(doc.uploaded_by).toBeNull();
    expect(await objectExists("memory-documents", bobDocPath)).toBe(true);
    const [shared] = await sql<{ created_by: string | null; parts: number; transcript: number }>(
      "select created_by, (select count(*)::int from public.meeting_parts where meeting_id = m.id) as parts, (select count(*)::int from public.meeting_segments where meeting_id = m.id) as transcript from public.meetings m where id = $1",
      [sharedMeeting],
    );
    expect(shared).toEqual({ created_by: null, parts: 0, transcript: 1 });
    expect(await sql("select 1 from public.agents where id = $1 and created_by is null", [bobToolCompany])).toHaveLength(1);
    const [wf] = await sql<{ owner_id: string; status: string }>("select owner_id, status from public.workflows where id = $1", [bobWorkflowCompany]);
    expect(wf).toEqual({ owner_id: owner.id, status: "paused" });
    // The group conversation: handed to Carol, who keeps her own starting point; Bob's messages stay, without his name.
    const [group] = await sql<{ owner_id: string }>("select owner_id from public.conversations where id = $1", [groupConversation]);
    expect(group.owner_id).toBe(carol.id);
    const [carolSeat] = await sql<{ role: string; visible_from_seq: number }>("select role, visible_from_seq from public.conversation_participants where conversation_id = $1 and user_id = $2", [groupConversation, carol.id]);
    expect(carolSeat.role).toBe("owner");
    expect(carolSeat.visible_from_seq).toBeGreaterThan(1);
    const bobLines = await sql<{ author_id: string | null }>("select author_id from public.messages where conversation_id = $1 and content = $2", [groupConversation, `Bob ${SECRET.groupAfter}`]);
    expect(bobLines).toEqual([{ author_id: null }]);
    const carolSees = await carol.client.from("messages").select("content, author_id").eq("conversation_id", groupConversation).order("seq");
    expect(carolSees.data?.map((m) => m.content)).toEqual([`Carol ${SECRET.groupAfter}`, `Bob ${SECRET.groupAfter}`]);
    // Past usage stays for the company's accounting, without the person.
    expect(await sql("select 1 from public.usage_events where company_id = $1 and credits = 7 and user_id is null", [company])).toHaveLength(1);

    // The activity log says it, with counts only.
    const [log] = await sql<{ actor_id: string | null; metadata: Record<string, unknown> }>("select actor_id, metadata from public.audit_log where company_id = $1 and action = 'account.deleted'", [company]);
    expect(log.metadata).toMatchObject({ conversations: 1, meetings: 1, meetings_kept: 2, notes: 1, connections: 1, workflows: 1, tools: 1 });
    expect(JSON.stringify(log)).not.toContain(bob.email);
    expect(JSON.stringify(log)).not.toContain(SECRET.bobNote);
  });

  it("a person with two-step sign-in on deletes their account with a fresh code", async () => {
    as(carol);
    const code = totpCode(carol.totpSecret!, Date.now() + 30_000);
    expect(await deleteMyAccountAction({ email: carol.email, code })).toEqual({ ok: true });
    expect(await sql("select 1 from auth.users where id = $1", [carol.id])).toHaveLength(0);
    // The group conversation has nobody left in it but stays readable to nobody else; it went with its last member.
    expect(await sql("select 1 from public.conversations where id = $1", [groupConversation])).toHaveLength(0);
  });

  it("what went can no longer be found by search, given as a source or put in an AI context", async () => {
    // Words of Bob's private conversation: found by nobody (its rows are gone, the Owner's search finds nothing).
    const search = await owner.client.rpc("search_conversations", { p_company: company, p_query: SECRET.bobPrivate });
    expect(search.data ?? []).toEqual([]);
    expect(await sql("select 1 from public.messages where content like $1", [`%${SECRET.bobPrivate}%`])).toHaveLength(0);
    // His private meeting can be quoted by nobody: no passage, no source left anywhere.
    expect(await sql("select 1 from public.meeting_segments where content = $1", [SECRET.privateMeeting])).toHaveLength(0);
    expect(await sql("select 1 from public.message_sources where meeting_id = $1", [privateMeeting])).toHaveLength(0);
    // What stays is the company's: his entry is still found by the Owner, signed by nobody; his notes are nowhere.
    as(owner);
    const passages = await retrievePassages(owner.client as never, state.member as unknown as MemberContext, { clientId: null, query: SECRET.bobEntry });
    expect(JSON.stringify(passages)).toContain(SECRET.bobEntry);
    expect(JSON.stringify(passages)).not.toContain(SECRET.bobNote);
    expect(await sql("select 1 from public.personal_memory where content = $1", [SECRET.bobNote])).toHaveLength(0);
  });
});

describe("Supprimer l'entreprise", () => {
  it("is the Owner's only, with the company's name retyped", async () => {
    as(dual);
    expect(await scheduleCompanyDeletionAction({ name: `Données ${run}` })).toEqual({ ok: false, error: "owner_only" });
    expect((await dual.client.rpc("schedule_company_deletion", { p_company: company, p_confirm_name: `Données ${run}` })).error?.message).toBe("owner_only");
    as(owner);
    expect(await scheduleCompanyDeletionAction({ name: "Autre chose" })).toEqual({ ok: false, error: "company_name_mismatch" });
  });

  it("is scheduled after the grace period our team set; AI and connected apps stop meanwhile; the Owner can cancel", async () => {
    const [{ days }] = await sql<{ days: number }>("select company_deletion_grace_days as days from public.platform_settings where id");
    as(owner);
    const scheduled = await scheduleCompanyDeletionAction({ name: ` données ${run} `.toUpperCase().toLowerCase() });
    expect(scheduled.ok).toBe(true);
    const dueAt = Date.parse((scheduled as { data: { dueAt: string } }).data.dueAt);
    expect(Math.abs(dueAt - Date.now() - days * 86_400_000)).toBeLessThan(120_000);
    expect(await scheduleCompanyDeletionAction({ name: `Données ${run}` })).toEqual({ ok: false, error: "deletion_scheduled" });

    // Everyone sees it (the banner) and our console sees the state and the date only.
    const mine = await dual.client.rpc("my_memberships");
    expect(mine.data?.find((m) => m.company_id === company)?.deletion_due_at).toBeTruthy();
    expect(mine.data?.find((m) => m.company_id === other)?.deletion_due_at).toBeNull();
    const listed = await platform.client.rpc("platform_list_companies");
    expect(listed.data?.find((c) => c.id === company)?.deletion_due_at).toBeTruthy();

    // No AI: the chat says why, the credits are at 0 for every path; no connected app.
    const quota = await dual.client.rpc("my_quota_status", { p_company: company });
    expect(Number(quota.data?.[0].company_limit)).toBe(0);
    expect(Number((await dual.client.rpc("my_quota_status", { p_company: other })).data?.[0].company_limit)).toBeGreaterThan(0);
    const dualConversation = await conversation(dual, company, `Dual ${run}`);
    as(dual, company, { deletionDueAt: new Date(dueAt).toISOString() });
    const refused = await prepareChatTurn(state.member as unknown as MemberContext, { conversationId: dualConversation, message: { content: "Bonjour", attachmentIds: [] }, hide: { modes: [], blur: [], unblur: [] } });
    expect(refused).toMatchObject({ ok: false, error: "company_deleting", status: 423 });
    expect((await providerAvailability(company)).every((a) => !a.ready)).toBe(true);
    expect((await providerAvailability(company)).filter((a) => a.reason === "deleting").length).toBeGreaterThan(0);

    as(owner);
    expect(await cancelCompanyDeletionAction()).toEqual({ ok: true });
    expect(Number((await dual.client.rpc("my_quota_status", { p_company: company })).data?.[0].company_limit)).toBeGreaterThan(0);
    const actions = await sql<{ action: string }>("select action from public.audit_log where company_id = $1 and action like 'company.deletion_%' order by created_at", [company]);
    expect(actions.map((a) => a.action)).toEqual(["company.deletion_scheduled", "company.deletion_cancelled"]);
  });

  it("is complete after the grace period: every row, every stored file, the accounts that belonged to it only", async () => {
    as(owner);
    expect((await scheduleCompanyDeletionAction({ name: `Données ${run}` })).ok).toBe(true);
    // Not due yet: our clock leaves it alone.
    await purgeDeletedCompanies({ companyId: company });
    expect(await sql("select 1 from public.companies where id = $1", [company])).toHaveLength(1);
    // The grace period ends (the date moved back, as time would).
    await sql("update public.companies set deletion_due_at = now() - interval '1 minute' where id = $1", [company]);
    as(owner);
    expect(await cancelCompanyDeletionAction()).toEqual({ ok: false, error: "grace_over" });
    const conversations = (await sql<{ id: string }>("select id from public.conversations where company_id = $1", [company])).map((c) => c.id);
    const spaces = (await sql<{ id: string }>("select id from public.memory_spaces where company_id = $1", [company])).map((s) => s.id);
    purgedSpaces.push(...spaces);
    // A fact that replaced another, what Conscience did with them and what it asks: they point at one another.
    const [older, newer] = await Promise.all(
      ["Livraison en 5 jours.", "Livraison sous 5 jours ouvrés."].map(async (content) => (await sql<{ id: string }>("insert into public.memory_entries (space_id, title, content, author_id) values ($1, 'Livraison', $2, $3) returning id", [spaces[0], content, owner.id]))[0].id),
    );
    await sql("update public.memory_entries set status = 'superseded', superseded_by = $2, superseded_at = now() where id = $1", [older, newer]);
    await sql("insert into public.memory_care_log (space_id, company_id, action, entry_id, kept_id) values ($1, $2, 'merged', $3, $4)", [spaces[0], company, older, newer]);
    await sql("insert into public.memory_care (space_id, company_id, last_at) values ($1, $2, now())", [spaces[0], company]);
    const meetings = (await sql<{ id: string }>("select id from public.meetings where company_id = $1", [company])).map((m) => m.id);
    expect(spaces.length).toBeGreaterThan(0);
    const filesBefore = await sql<{ n: number }>("select count(*)::int as n from storage.objects where split_part(name, '/', 1) = any ($1::text[])", [[...conversations, ...spaces, ...meetings]]);
    expect(filesBefore[0].n).toBeGreaterThan(0);

    // Past its date, the first step closes the company: its people see the "paused" screen and RLS gives them nothing.
    const first = await service.rpc("company_purge_step", { p_company: company, p_limit: 3 });
    expect(first.error).toBeNull();
    expect((await sql<{ status: string }>("select status from public.companies where id = $1", [company]))[0].status).toBe("suspended");
    expect((await dual.client.rpc("my_memberships")).data?.find((m) => m.company_id === company)?.company_status).toBe("suspended");
    expect((await dual.client.from("memory_spaces").select("id").eq("company_id", company)).data).toEqual([]);
    // Bounded steps (a tiny batch here), pass after pass, as our clock would.
    for (let pass = 0; pass < 40 && (await sql("select 1 from public.companies where id = $1", [company])).length; pass++) {
      await purgeDeletedCompanies({ companyId: company, batch: 3 });
    }
    for (let pass = 0; pass < 10 && (await drainStoragePurge()) > 0; pass++);

    expect(await sql("select 1 from public.companies where id = $1", [company])).toHaveLength(0);
    const tables = await sql<{ table_name: string }>("select table_name from information_schema.columns where table_schema = 'public' and column_name = 'company_id' and table_name not like 'scale_%'");
    for (const { table_name } of tables) {
      const [{ n }] = await sql<{ n: number }>(`select count(*)::int as n from public.${table_name} where company_id = $1`, [company]);
      expect(n, table_name).toBe(0);
    }
    const filesAfter = await sql<{ n: number }>("select count(*)::int as n from storage.objects where split_part(name, '/', 1) = any ($1::text[])", [[...conversations, ...spaces, ...meetings]]);
    expect(filesAfter[0].n).toBe(0);
    expect(await sql("select 1 from storage.objects where bucket_id = 'data-exports' and name like $1", [`${owner.id}/%`])).toHaveLength(0);
    expect(await objectExists("memory-documents", bobDocPath)).toBe(false);
    // The Owner belonged to it only: their account went with it; Dana belongs to another company too: hers stays.
    expect(await sql("select 1 from auth.users where id = $1", [owner.id])).toHaveLength(0);
    expect(await sql("select 1 from auth.users where id = $1", [dual.id])).toHaveLength(1);
    expect(await sql("select 1 from public.company_members where user_id = $1 and company_id = $2", [dual.id, other])).toHaveLength(1);
    // Our log records it, with no name and no content.
    const [log] = await sql<{ scope: string; metadata: unknown }>("select scope, metadata from public.audit_log where action = 'company.purged' and target_id = $1", [company]);
    expect(log).toEqual({ scope: "platform", metadata: {} });
  });

  it("what went can no longer be found by search, given as a source or put in an AI context", async () => {
    // Dana stays (another company): nothing of the deleted company comes back to her by any route.
    const search = await dual.client.rpc("search_conversations", { p_company: company, p_query: "Dual" });
    expect(search.data ?? []).toEqual([]);
    expect(await myMemorySpaces(dual.client as never, company)).toEqual([]);
    const theirs = await myMemorySpaces(dual.client as never, other);
    expect(theirs.length).toBeGreaterThan(0);
    expect(theirs.some((sp) => purgedSpaces.includes(sp.spaceId))).toBe(false);
    as(dual, other);
    const passages = await retrievePassages(dual.client as never, state.member as unknown as MemberContext, { clientId: null, query: SECRET.bobEntry });
    expect(JSON.stringify(passages)).not.toContain(SECRET.bobEntry);
    expect(await sql("select 1 from public.message_sources where company_id = $1", [company])).toHaveLength(0);
    expect(await sql("select 1 from public.document_chunks where company_id = $1", [company])).toHaveLength(0);
    expect(await sql("select 1 from public.memory_entries where content = $1", [SECRET.bobEntry])).toHaveLength(0);
    // The other company is untouched.
    expect(await sql("select 1 from public.messages where content = $1", [SECRET.otherCompany])).toHaveLength(1);
  });
});

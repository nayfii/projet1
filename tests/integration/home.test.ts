import { beforeAll, describe, expect, it, vi } from "vitest";
import { addMember, createClientRecord, createCompany, createUser, makePlatformAdmin, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";

/**
 * The home page's daily view (Mission 26) against the real local database, with real users and RLS:
 * - "Aujourd'hui": a person's own to-dos, their meetings' actions, tasks and deadlines from the memories they may
 *   read that concern them, workflow approvals and confirmation cards waiting for them — and nothing of anyone
 *   else's; ticking a meeting's action from the home goes through the meetings' own action;
 * - "À regarder": their failed workflows, expired connections, failed documents; the administration's "À faire"
 *   only for the scopes that show it;
 * - "Reprendre": their recent conversations, meetings, documents and artifacts — in a group conversation, only the
 *   messages they may see;
 * - `personal_tasks`: only its owner reads or changes a to-do (no colleague, Owner, other company, our team);
 * - another company and our team get nothing from any loader.
 */

vi.stubEnv("AI_FAKE_PROVIDER", "true");
vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "integration-test-key-0123456789-abcdef");
vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.test");
const state = vi.hoisted(() => ({ member: null as null | Record<string, unknown>, client: null as unknown }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member }));

const { loadAttention, loadContinue, loadToday } = await import("@/modules/home/server/daily");
const { addTaskAction, deleteTaskAction, setTaskDoneAction } = await import("@/modules/home/server/task-actions");
const { setActionDoneAction } = await import("@/modules/meetings/server/intelligence-actions");
const { loadCompanyTodos } = await import("@/modules/organizations/server/company-todos");
const { listMembers } = await import("@/modules/organizations/server/queries");
const { appsBriefing, settledAppsBriefing } = await import("@/modules/integrations/server/briefing");
const { loadAppsBriefingAction } = await import("@/modules/home/server/briefing-actions");
const { GET: connect } = await import("@/app/api/integrations/[provider]/connect/route");
const { GET: callback } = await import("@/app/api/integrations/[provider]/callback/route");

let owner: TestUser, olivier: TestUser, nathalie: TestUser, ownerB: TestUser, platform: TestUser;
let company: string, companyB: string, restricted: string, companySpace: string, restrictedSpace: string;
let meeting: string, olivierAction: string, approvalOlivier: string, card: string, group: string;

const NAMES: Record<string, string> = {};
const ctxOf = (user: TestUser, companyId = company, role = "member", adminScopes: string[] = []) =>
  ({ user: { id: user.id, email: user.email }, active: { companyId, companyName: "Accueil Co", role, adminScopes }, profile: { fullName: NAMES[user.id] ?? null } }) as unknown as MemberContext;
function as(user: TestUser, companyId = company, role = "member", adminScopes: string[] = []) {
  const ctx = ctxOf(user, companyId, role, adminScopes);
  state.member = ctx as unknown as Record<string, unknown>;
  state.client = user.client;
  return ctx;
}
const titleOf = (i: object) => ("title" in i ? (i.title as string | null) : null);
const kinds = (items: { kind: string; title?: string | null }[]) => items.map((i) => `${i.kind}:${i.title ?? ""}`).sort();

async function entry(spaceId: string, kind: "task" | "deadline" | "fact", title: string, attributes: Record<string, unknown>, author: TestUser) {
  await sql("insert into public.memory_entries (space_id, company_id, kind, title, content, attributes, author_id, source_type) values ($1, $2, $3, $4, $5, $6, $7, 'manual')", [
    spaceId,
    company,
    kind,
    title,
    `${title}.`,
    JSON.stringify(attributes),
    author.id,
  ]);
}

beforeAll(async () => {
  [owner, olivier, nathalie, ownerB, platform] = await Promise.all([
    createUser("home-owner", "Claire Martin"),
    createUser("home-olivier", "Olivier Durand"),
    createUser("home-nathalie", "Nathalie Petit"),
    createUser("home-owner-b", "Bruno Autre"),
    createUser("home-platform", "Platform"),
  ]);
  Object.assign(NAMES, { [owner.id]: "Claire Martin", [olivier.id]: "Olivier Durand", [nathalie.id]: "Nathalie Petit", [ownerB.id]: "Bruno Autre", [platform.id]: "Platform" });
  await makePlatformAdmin(platform);
  company = await createCompany(owner, "Accueil Co");
  companyB = await createCompany(ownerB, "Ailleurs Co");
  await addMember(owner, company, olivier);
  await addMember(owner, company, nathalie);
  restricted = await createClientRecord(owner, company, "Atlas Conseil", "restricted");
  const assign = await owner.client.from("client_assignments").insert({ client_id: restricted, company_id: company, user_id: olivier.id });
  if (assign.error) throw assign.error;
  [{ id: companySpace }] = await sql<{ id: string }>("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [company]);
  [{ id: restrictedSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [restricted]);

  // Tasks and deadlines in memory: Olivier's (company memory, restricted client's), Nathalie's, a colleague-free one by Olivier.
  await entry(companySpace, "task", "Envoyer le devis Lumen", { owner: "Olivier", due: "2026-12-02" }, owner);
  await entry(restrictedSpace, "deadline", "Réponse à l'appel d'offres Atlas", { owner: "Olivier Durand", due: "2026-12-04" }, owner);
  await entry(restrictedSpace, "task", "Préparer la revue Atlas pour Nathalie", { owner: "Nathalie" }, owner);
  await entry(companySpace, "task", "Mettre à jour la grille tarifaire", { owner: "Nathalie Petit" }, owner);
  await entry(companySpace, "task", "Relire mes notes", {}, olivier);
  await entry(companySpace, "task", "Déjà fait", { owner: "Olivier", done: true }, owner);
  await entry(companySpace, "fact", "Le budget est de 12 000 €", { owner: "Olivier" }, owner);

  // A meeting of Olivier's (not shared) with an action for him; one for Nathalie in a meeting she cannot read.
  [{ id: meeting }] = await sql<{ id: string }>("insert into public.meetings (company_id, created_by, title, source, status) values ($1, $2, 'Revue Lumen', 'transcript', 'ready') returning id", [company, olivier.id]);
  [{ id: olivierAction }] = await sql<{ id: string }>(
    "insert into public.meeting_actions (company_id, meeting_id, position, action, key, owner_id, due) values ($1, $2, 0, 'Envoyer la proposition', 'envoyer la proposition', $3, 'vendredi') returning id",
    [company, meeting, olivier.id],
  );
  await sql("insert into public.meeting_actions (company_id, meeting_id, position, action, key, owner_id) values ($1, $2, 1, 'Action pour Nathalie', 'action pour nathalie', $3)", [company, meeting, nathalie.id]);

  // A workflow of Olivier's waiting for his approval, another whose last run failed.
  const [{ id: wf }] = await sql<{ id: string }>("insert into public.workflows (company_id, owner_id, name, scope, status) values ($1, $2, 'Relance des devis', 'personal', 'active') returning id", [company, olivier.id]);
  const [{ id: run }] = await sql<{ id: string }>("insert into public.workflow_runs (workflow_id, company_id, mode, trigger, status, triggered_by) values ($1, $2, 'live', 'manual', 'waiting', $3) returning id", [wf, company, olivier.id]);
  [{ id: approvalOlivier }] = await sql<{ id: string }>(
    "insert into public.workflow_approvals (company_id, run_id, workflow_id, node_id, approver_id, message, expires_at) values ($1, $2, $3, 'n2', $4, 'Envoyer les relances ?', now() + interval '20 hours') returning id",
    [company, run, wf, olivier.id],
  );
  const [{ id: broken }] = await sql<{ id: string }>("insert into public.workflows (company_id, owner_id, name, scope, status) values ($1, $2, 'Synthèse du lundi', 'personal', 'active') returning id", [company, olivier.id]);
  await sql("insert into public.workflow_runs (workflow_id, company_id, mode, trigger, status, triggered_by, error_code) values ($1, $2, 'live', 'schedule', 'failed', $3, 'timeout')", [broken, company, olivier.id]);
  // A test run that failed is not something to look at.
  const [{ id: tested }] = await sql<{ id: string }>("insert into public.workflows (company_id, owner_id, name, scope, status) values ($1, $2, 'Brouillon', 'personal', 'paused') returning id", [company, olivier.id]);
  await sql("insert into public.workflow_runs (workflow_id, company_id, mode, trigger, status, triggered_by, error_code) values ($1, $2, 'test', 'test', 'failed', $3, 'timeout')", [tested, company, olivier.id]);

  // Connections: Olivier's Slack expired; a confirmation card waits for him on his meeting.
  await sql("insert into public.integration_connections (company_id, owner_id, provider, scope, status, apps) values ($1, $2, 'slack', 'personal', 'expired', '{slack}')", [company, olivier.id]);
  const [{ id: connection }] = await sql<{ id: string }>("insert into public.integration_connections (company_id, owner_id, provider, scope, status, apps) values ($1, $2, 'notion', 'personal', 'active', '{notion}') returning id", [
    company,
    olivier.id,
  ]);
  [{ id: card }] = await sql<{ id: string }>(
    "insert into public.chat_plugin_actions (company_id, meeting_id, requester_id, connection_id, provider, capability, input, expires_at) values ($1, $2, $3, $4, 'notion', 'notion.create_page', '{}', now() + interval '20 hours') returning id",
    [company, meeting, olivier.id, connection],
  );

  // A document of Olivier's that failed, one that is ready.
  await sql("insert into public.documents (space_id, company_id, filename, mime_type, size_bytes, storage_path, status, uploaded_by) values ($1, $2, 'scan.pdf', 'application/pdf', 100, $3, 'failed', $4)", [companySpace, company, `${companySpace}/home-${olivier.id}-a.pdf`, olivier.id]);
  await sql("insert into public.documents (space_id, company_id, filename, mime_type, size_bytes, storage_path, status, uploaded_by) values ($1, $2, 'offre.pdf', 'application/pdf', 100, $3, 'ready', $4)", [companySpace, company, `${companySpace}/home-${olivier.id}-b.pdf`, olivier.id]);

  // A group conversation: Olivier's artifact before Nathalie joined, one after (she sees from message 3).
  [{ id: group }] = await sql<{ id: string }>("insert into public.conversations (company_id, owner_id, title, is_group) values ($1, $2, 'Plan Lumen', true) returning id", [company, olivier.id]);
  await sql("insert into public.messages (conversation_id, author_type, author_id, content) values ($1, 'user', $2, 'Prépare un plan')", [group, olivier.id]);
  await sql("insert into public.messages (conversation_id, author_type, content) values ($1, 'assistant', $2)", [group, "Voici.\n\n````artifact-document\nid: plan-prive\ntitle: Plan confidentiel\n\nTexte.\n````"]);
  await sql("insert into public.conversation_participants (conversation_id, company_id, user_id, role, visible_from_seq, added_by) values ($1, $2, $3, 'participant', 3, $4)", [group, company, nathalie.id, olivier.id]);
  await sql("insert into public.messages (conversation_id, author_type, content) values ($1, 'assistant', $2)", [group, "Mis à jour.\n\n````artifact-sheet\nid: budget\ntitle: Budget partagé\n\n| a | b |\n|---|---|\n| 1 | 2 |\n````"]);
  await sql("insert into public.conversations (company_id, owner_id, title) values ($1, $2, 'Note privée de Nathalie')", [company, nathalie.id]);
});

describe("Aujourd'hui", () => {
  it("lists what is Olivier's to do, from every source, with nothing of anyone else's", async () => {
    const ctx = as(olivier);
    const added = await addTaskAction({ title: "Appeler Jeanne", dueOn: "2026-11-28" });
    expect(added.ok).toBe(true);
    const items = await loadToday(ctx);
    expect(kinds(items)).toEqual(
      [
        "approval:Relance des devis",
        "meeting_action:Envoyer la proposition",
        "memory:Envoyer le devis Lumen",
        "memory:Relire mes notes",
        "memory:Réponse à l'appel d'offres Atlas",
        "plugin:",
        "task:Appeler Jeanne",
      ].sort(),
    );
    const action = items.find((i) => i.kind === "meeting_action");
    expect(action).toMatchObject({ meetingId: meeting, meetingTitle: "Revue Lumen", dueText: "vendredi", dueOn: null });
    expect(items.find((i) => i.kind === "plugin")).toMatchObject({ id: card, meetingId: meeting, sourceTitle: "Revue Lumen", capability: "notion.create_page" });
    expect(items.find((i) => i.kind === "approval")).toMatchObject({ id: approvalOlivier });
    // The restricted client's deadline names the client's memory as its source.
    expect(items.find((i) => titleOf(i) === "Réponse à l'appel d'offres Atlas")).toMatchObject({ kind: "memory", entryKind: "deadline", dueOn: "2026-12-04", where: { kind: "client", name: "Atlas Conseil" } });
  });

  it("gives Nathalie only hers: no restricted client she cannot read, no meeting she cannot open, no approval or card of Olivier's", async () => {
    const items = await loadToday(as(nathalie));
    expect(kinds(items)).toEqual(["memory:Mettre à jour la grille tarifaire"]);
  });

  it("a first name shared by two colleagues is nobody's in particular", async () => {
    const homonym = await createUser("home-olivier-2", "Olivier Lambert");
    NAMES[homonym.id] = "Olivier Lambert";
    await addMember(owner, company, homonym);
    const items = await loadToday(as(olivier));
    expect(items.some((i) => titleOf(i) === "Envoyer le devis Lumen")).toBe(false);
    expect(items.some((i) => titleOf(i) === "Réponse à l'appel d'offres Atlas")).toBe(true);
    await sql("update public.company_members set status = 'deactivated' where company_id = $1 and user_id = $2", [company, homonym.id]);
  });

  it("ticking a meeting's action from the home uses the meetings' own action, and only its owner or the meeting's creator may", async () => {
    as(nathalie);
    expect((await setActionDoneAction({ actionId: olivierAction, done: true })).ok).toBe(false);
    as(olivier);
    expect((await setActionDoneAction({ actionId: olivierAction, done: true })).ok).toBe(true);
    expect((await loadToday(as(olivier))).some((i) => i.kind === "meeting_action")).toBe(false);
    expect((await setActionDoneAction({ actionId: olivierAction, done: false })).ok).toBe(true);
    expect((await loadToday(as(olivier))).some((i) => i.kind === "meeting_action")).toBe(true);
  });

  it("another company and our team get nothing, even naming this company", async () => {
    expect(await loadToday(as(ownerB, company))).toEqual([]);
    expect(await loadToday(as(platform, company))).toEqual([]);
  });
});

describe("a person's own to-dos (personal_tasks)", () => {
  it("only their owner reads, ticks or deletes them; nobody can write one for someone else", async () => {
    as(olivier);
    const created = await addTaskAction({ title: "Tâche privée d'Olivier" });
    expect(created.ok).toBe(true);
    const id = created.ok ? created.data!.id : "";
    for (const other of [nathalie, owner, ownerB, platform]) {
      expect((await other.client.from("personal_tasks").select("id").eq("id", id)).data).toEqual([]);
      as(other, other === ownerB ? companyB : company, other === owner ? "owner" : "member");
      expect(await setTaskDoneAction({ id, done: true })).toEqual({ ok: false, error: "not_found" });
      expect(await deleteTaskAction({ id })).toEqual({ ok: false, error: "not_found" });
    }
    // The owner is the session: a row cannot name another person or another company.
    expect((await nathalie.client.from("personal_tasks").insert({ company_id: company, title: "x", user_id: olivier.id } as never)).error).not.toBeNull();
    expect((await nathalie.client.from("personal_tasks").insert({ company_id: companyB, title: "x" })).error).not.toBeNull();
    expect((await platform.client.from("personal_tasks").insert({ company_id: company, title: "x" })).error).not.toBeNull();
    as(olivier);
    expect(await setTaskDoneAction({ id, done: true })).toEqual({ ok: true });
    expect((await loadToday(as(olivier))).some((i) => i.id === id)).toBe(false);
    expect(await deleteTaskAction({ id })).toEqual({ ok: true });
    expect((await sql("select 1 from public.personal_tasks where id = $1", [id])).length).toBe(0);
  });

  it("refuses an empty title and a 201st open to-do", async () => {
    as(nathalie);
    expect(await addTaskAction({ title: "   " })).toEqual({ ok: false, error: "validation" });
    await sql("insert into public.personal_tasks (company_id, user_id, title) select $1, $2, 'Tâche ' || g from generate_series(1, 200) g", [company, nathalie.id]);
    expect(await addTaskAction({ title: "Une de trop" })).toEqual({ ok: false, error: "limit_reached" });
    await sql("delete from public.personal_tasks where user_id = $1", [nathalie.id]);
  });
});

describe("À regarder", () => {
  it("shows Olivier what is broken for him, and nothing of it to Nathalie", async () => {
    const items = await loadAttention(as(olivier));
    const texts = items.map((i) => ("text" in i ? `${i.text}:${Object.values(i.values).join(",")}` : `admin:${i.todo.key}`));
    expect(texts).toEqual(expect.arrayContaining(["workflowFailed:Synthèse du lundi,timeout", "connectionExpired:slack", "documentFailed:scan.pdf"]));
    expect(texts.some((t) => t.includes("Brouillon"))).toBe(false);
    expect(texts.some((t) => t.startsWith("admin:"))).toBe(false);
    expect(await loadAttention(as(nathalie))).toEqual([]);
  });

  it("gives the administration's À faire only to the scopes that show it", async () => {
    const quota = Promise.resolve({ status: { periodStart: "2026-11-01", companyLimit: 100, companyUsed: 95, userLimit: null, userUsed: 0 } });
    expect(await loadCompanyTodos(as(olivier), quota, listMembers)).toEqual([]);
    // An Admin with the "members" scope only: no credits line, whatever the credits.
    expect((await loadCompanyTodos(as(owner, company, "admin", ["members"]), quota, listMembers)).some((t) => t.key === "credits")).toBe(false);
    expect((await loadCompanyTodos(as(owner, company, "owner"), quota, listMembers)).map((t) => t.key)).toContain("credits");
  });

  it("another company and our team get nothing", async () => {
    expect(await loadAttention(as(ownerB, company))).toEqual([]);
    expect(await loadAttention(as(platform, company))).toEqual([]);
  });
});

describe("Reprendre", () => {
  it("gives Olivier his conversations, meetings, documents and artifacts", async () => {
    const { items } = await loadContinue(as(olivier));
    expect(kinds(items)).toEqual(expect.arrayContaining(["conversation:Plan Lumen", "meeting:Revue Lumen", "document:offre.pdf", "artifact:Plan confidentiel", "artifact:Budget partagé"]));
    expect(items.some((i) => i.title === "Note privée de Nathalie" || i.title === "scan.pdf")).toBe(false);
  });

  it("in a group conversation, Nathalie sees only what was written after she joined; never Olivier's meeting or documents", async () => {
    const { items, clients } = await loadContinue(as(nathalie));
    expect(kinds(items).filter((k) => k.startsWith("artifact"))).toEqual(["artifact:Budget partagé"]);
    expect(kinds(items)).toEqual(expect.arrayContaining(["conversation:Plan Lumen", "conversation:Note privée de Nathalie"]));
    expect(items.some((i) => i.kind === "meeting" || i.kind === "document")).toBe(false);
    expect(clients.some((c) => c.name === "Atlas Conseil")).toBe(false);
  });

  it("another company and our team get nothing", async () => {
    expect(await loadContinue(as(ownerB, company))).toEqual({ items: [], clients: [] });
    expect(await loadContinue(as(platform, company))).toEqual({ items: [], clients: [] });
  });
});

describe("Agenda et e-mails", () => {
  it("says what is missing without a connected app, and reads the person's own mailbox once connected (simulated, test mode)", async () => {
    const before = await appsBriefing(as(nathalie));
    // Test mode: the simulated mailbox could be connected; no calendar can be anywhere here (no OAuth app registered).
    expect(before.email.state).toBe("not_connected");
    expect(before.calendar.state).toBe("unavailable");
    // Settled by our own records: the page draws it with its first paint, no provider asked.
    expect(await settledAppsBriefing(as(nathalie))).toEqual(before);
    as(nathalie);
    const start = await connect(new Request("https://app.test/api/integrations/simulated/connect?scope=personal&apps=sim_mail"), { params: Promise.resolve({ provider: "simulated" }) } as never);
    const back = await callback(new Request(new URL(start.headers.get("location")!).toString()), { params: Promise.resolve({ provider: "simulated" }) } as never);
    expect(new URL(back.headers.get("location")!).search).toBe("?connected=simulated");
    const after = await appsBriefing(as(nathalie));
    expect(after.email.state).toBe("ok");
    expect(after.email.state === "ok" && after.email.items.map((m) => m.title)).toEqual(["[TEST] Devis Lumen — validé", "[TEST] Planning de la semaine"]);
    // A mailbox to read: the page leaves it to the browser (a slow provider never holds the page).
    expect(await settledAppsBriefing(as(nathalie))).toBeNull();
    // The page asks it through its action, with the person's own session; nobody signed in gets nothing.
    as(nathalie);
    expect((await loadAppsBriefingAction())?.email).toMatchObject({ state: "ok", app: "Applis de test" });
    state.member = null;
    expect(await loadAppsBriefingAction()).toBeNull();
    // Olivier's briefing does not read Nathalie's mailbox.
    expect((await appsBriefing(as(olivier))).email.state).toBe("not_connected");
    expect((await settledAppsBriefing(as(olivier)))?.email.state).toBe("not_connected");
  });
});

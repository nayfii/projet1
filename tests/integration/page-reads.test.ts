import { beforeAll, describe, expect, it } from "vitest";
import { addMember, anonClient, createClientRecord, createCompany, createUser, makePlatformAdmin, sql, type Client, type TestUser } from "../helpers/supabase";

/**
 * Mission 28 pass 3 (docs/PERFORMANCE_BASELINE.md §7.20): the SQL functions that now read the home page and a
 * conversation page (migration 20261130700001). Each module's function must give a person exactly what the request
 * it replaced gave them, under the same rules: for every function, its result is compared with the old request run
 * as the same person (real users, real JWT, real RLS) — the Owner, a member assigned to a restricted client, a
 * member who is not, a participant added to a group with part of its history, the Owner of another company naming
 * this one, and our team (platform admin past two-step sign-in), who reads nothing of a company's content. The three
 * definer functions (a conversation's page of messages, the recent artifacts, the company's plan) are checked the
 * same way, and the home's section functions are checked to be the module functions put together.
 */

let owner: TestUser, olivier: TestUser, nathalie: TestUser, ownerB: TestUser, platform: TestUser;
let company: string, restricted: string, companySpace: string, restrictedSpace: string;
let group: string, secret: string, groupMessages: string[];
const everyone = () => [owner, olivier, nathalie, ownerB, platform];
const named = (u: TestUser) => (u === owner ? "owner" : u === olivier ? "olivier" : u === nathalie ? "nathalie" : u === ownerB ? "ownerB" : "platform");

async function rpc<T>(client: Client, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await (client.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: T; error: { message: string } | null }>)(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
}

/** The old request's rows, as the person reads them (what the function must give back). */
async function rows<T>(read: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  const { data, error } = await read;
  if (error) throw error;
  return data as T;
}

beforeAll(async () => {
  [owner, olivier, nathalie, ownerB, platform] = await Promise.all([
    createUser("reads-owner", "Claire Martin"),
    createUser("reads-olivier", "Olivier Durand"),
    createUser("reads-nathalie", "Nathalie Petit"),
    createUser("reads-owner-b", "Bruno Autre"),
    createUser("reads-platform", "Platform"),
  ]);
  await makePlatformAdmin(platform);
  company = await createCompany(owner, "Lectures Co");
  await createCompany(ownerB, "Ailleurs Co");
  await addMember(owner, company, olivier);
  await addMember(owner, company, nathalie);
  restricted = await createClientRecord(owner, company, "Atlas Conseil", "restricted");
  await sql("insert into public.client_assignments (client_id, company_id, user_id) values ($1, $2, $3)", [restricted, company, olivier.id]);
  [{ id: companySpace }] = await sql<{ id: string }>("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [company]);
  [{ id: restrictedSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [restricted]);

  // Memory: tasks and deadlines in the company's memory and in the restricted client's.
  const entry = (space: string, kind: string, title: string, attributes: object, author: TestUser) =>
    sql("insert into public.memory_entries (space_id, company_id, kind, title, content, attributes, author_id, source_type) values ($1, $2, $3, $4, $5, $6, $7, 'manual')", [space, company, kind, title, `${title}.`, JSON.stringify(attributes), author.id]);
  await entry(companySpace, "task", "Relancer Lumen", { owner: "Olivier" }, owner);
  await entry(restrictedSpace, "deadline", "Appel d'offres Atlas", { owner: "Nathalie", due: "2026-12-04" }, owner);
  await entry(companySpace, "task", "Grille tarifaire", { owner: "Nathalie Petit" }, owner);
  await entry(companySpace, "task", "Mes notes", {}, nathalie);

  // Meetings: Olivier's about the restricted client (Nathalie cannot read it, even with an action in it), one open.
  const [{ id: atlasMeeting }] = await sql<{ id: string }>("insert into public.meetings (company_id, created_by, title, source, status, client_id, started_at) values ($1, $2, 'Revue Atlas', 'transcript', 'ready', $3, now() - interval '1 day') returning id", [company, olivier.id, restricted]);
  const [{ id: openMeeting }] = await sql<{ id: string }>("insert into public.meetings (company_id, created_by, title, source, status) values ($1, $2, 'Point équipe', 'transcript', 'ready') returning id", [company, owner.id]);
  await sql("insert into public.meeting_shares (meeting_id, company_id, user_id, shared_by) values ($1, $2, $3, $4)", [openMeeting, company, olivier.id, owner.id]);
  await sql("insert into public.meeting_actions (company_id, meeting_id, position, action, key, owner_id, due) values ($1, $2, 0, 'Envoyer la proposition', 'envoyer la proposition', $3, 'vendredi')", [company, atlasMeeting, olivier.id]);
  await sql("insert into public.meeting_actions (company_id, meeting_id, position, action, key, owner_id) values ($1, $2, 1, 'Relire le cahier des charges', 'relire le cahier des charges', $3)", [company, atlasMeeting, nathalie.id]);
  await sql("insert into public.meeting_actions (company_id, meeting_id, position, action, key, owner_id) values ($1, $2, 0, 'Préparer le planning', 'preparer le planning', $3)", [company, openMeeting, olivier.id]);

  // Workflows: an approval for Olivier, a failed run of his, a test run that failed (not a problem).
  const [{ id: wf }] = await sql<{ id: string }>("insert into public.workflows (company_id, owner_id, name, scope, status) values ($1, $2, 'Relance des devis', 'personal', 'active') returning id", [company, olivier.id]);
  const [{ id: run }] = await sql<{ id: string }>("insert into public.workflow_runs (workflow_id, company_id, mode, trigger, status, triggered_by) values ($1, $2, 'live', 'manual', 'waiting', $3) returning id", [wf, company, olivier.id]);
  await sql("insert into public.workflow_approvals (company_id, run_id, workflow_id, node_id, approver_id, message, expires_at) values ($1, $2, $3, 'n2', $4, 'Envoyer ?', now() + interval '20 hours')", [company, run, wf, olivier.id]);
  await sql("insert into public.workflow_runs (workflow_id, company_id, mode, trigger, status, triggered_by, error_code) values ($1, $2, 'live', 'schedule', 'failed', $3, 'timeout')", [wf, company, olivier.id]);
  await sql("insert into public.workflow_runs (workflow_id, company_id, mode, trigger, status, triggered_by, error_code) values ($1, $2, 'test', 'test', 'failed', $3, 'timeout')", [wf, company, olivier.id]);

  // Connections and a confirmation card (Olivier's), a plugin request (Nathalie's), a tool waiting for publication.
  await sql("insert into public.integration_connections (company_id, owner_id, provider, scope, status, apps) values ($1, $2, 'slack', 'personal', 'expired', '{slack}')", [company, olivier.id]);
  const [{ id: connection }] = await sql<{ id: string }>("insert into public.integration_connections (company_id, owner_id, provider, scope, status, apps, account_label) values ($1, $2, 'notion', 'personal', 'active', '{notion}', 'olivier@example.com') returning id", [company, olivier.id]);
  await sql("insert into public.chat_plugin_actions (company_id, meeting_id, requester_id, connection_id, provider, capability, input, expires_at) values ($1, $2, $3, $4, 'notion', 'notion.create_page', '{}', now() + interval '20 hours')", [company, atlasMeeting, olivier.id, connection]);
  await sql("insert into public.integration_requests (company_id, provider, requested_by) values ($1, 'slack', $2)", [company, nathalie.id]);
  await sql("insert into public.agents (company_id, kind, department, name, instructions, visibility, publication, created_by) values ($1, 'tool', 'general', 'Outil partagé', 'Faire.', 'company', 'pending', $2)", [company, olivier.id]);

  // Documents: Olivier's failed and ready ones in the restricted client's memory, the Owner's in the company's.
  const doc = (space: string, name: string, status: string, by: TestUser) =>
    sql("insert into public.documents (space_id, company_id, filename, mime_type, size_bytes, storage_path, status, uploaded_by) values ($1, $2, $3, 'application/pdf', 100, $4, $5, $6)", [space, company, name, `${space}/reads-${name}-${by.id}`, status, by.id]);
  await doc(restrictedSpace, "atlas-scan.pdf", "failed", olivier);
  await doc(restrictedSpace, "atlas-offre.pdf", "ready", olivier);
  await doc(companySpace, "tarifs.pdf", "ready", owner);

  // Decisions waiting: a proposal, Nathalie's request to open the restricted client.
  await sql("insert into public.memory_suggestions (space_id, company_id, kind, title, content, proposed_by) values ($1, $2, 'new_entry', 'Délais', 'Les devis partent sous 48 h.', $3)", [companySpace, company, owner.id]);
  await sql("insert into public.client_access_requests (company_id, client_id, requester_id) values ($1, $2, $3)", [company, restricted, nathalie.id]);
  await sql("insert into public.knowledge_imports (company_id, user_id, source, file_name, fingerprint) values ($1, $2, 'chatgpt', 'export.zip', $3)", [company, owner.id, `fingerprint-${company}`]);
  await sql("insert into public.invitations (company_id, email, token_hash, invited_by) values ($1, 'future@example.com', $3, $2)", [company, owner.id, `hash-reads-${company}`]);

  // A group conversation of Olivier's: Nathalie sees it from message 3. Message 2 is superseded (regenerated).
  [{ id: group }] = await sql<{ id: string }>("insert into public.conversations (company_id, owner_id, title, is_group) values ($1, $2, 'Plan Lumen', true) returning id", [company, olivier.id]);
  const msg = (conversation: string, type: string, content: string, author: TestUser | null) =>
    sql<{ id: string }>("insert into public.messages (conversation_id, author_type, author_id, content) values ($1, $2, $3, $4) returning id", [conversation, type, author?.id ?? null, content]).then((r) => r[0].id);
  groupMessages = [];
  groupMessages.push(await msg(group, "user", "Prépare un plan", olivier));
  groupMessages.push(await msg(group, "assistant", "Première version.\n\n````artifact-document\nid: plan-prive\ntitle: Plan confidentiel\n\nTexte.\n````", null));
  groupMessages.push(await msg(group, "assistant", "Version refaite.\n\n````artifact-document\nid: plan-prive\ntitle: Plan refait\n\nTexte.\n````", null));
  await sql("update public.messages set superseded_at = now() where id = $1", [groupMessages[1]]);
  await sql("insert into public.conversation_participants (conversation_id, company_id, user_id, role, visible_from_seq, added_by) values ($1, $2, $3, 'participant', 4, $4)", [group, company, nathalie.id, olivier.id]);
  groupMessages.push(await msg(group, "user", "Et le budget ?", nathalie));
  groupMessages.push(await msg(group, "assistant", "Voici.\n\n````artifact-sheet\nid: budget\ntitle: Budget partagé\n\n| a | b |\n|---|---|\n| 1 | 2 |\n````", null));
  groupMessages.push(await msg(group, "assistant", "D'après la mémoire d'Atlas [S1] et la grille [S2].", null));
  await sql("insert into public.conversation_attachments (conversation_id, company_id, message_id, uploaded_by, filename, mime_type, size_bytes, storage_path, kind) values ($1, $2, $3, $4, 'brief.txt', 'text/plain', 10, $5, 'document')", [group, company, groupMessages[3], nathalie.id, `${company}/reads-brief.txt`]);
  // Sources of the last answer: one from the restricted client's memory (Nathalie may not read it), one from the company's.
  await sql("insert into public.message_sources (message_id, conversation_id, company_id, position, source_type, space_id, title, excerpt) values ($1, $2, $3, 1, 'memory_entry', $4, 'Atlas', 'Passage confidentiel')", [groupMessages[5], group, company, restrictedSpace]);
  await sql("insert into public.message_sources (message_id, conversation_id, company_id, position, source_type, space_id, title, excerpt) values ($1, $2, $3, 2, 'memory_entry', $4, 'Grille', 'Passage commun')", [groupMessages[5], group, company, companySpace]);
  await sql("insert into public.memory_jobs (company_id, conversation_id, message_id, user_id, space_id, status, learned) values ($1, $2, $3, $4, $5, 'done', 2)", [company, group, groupMessages[5], olivier.id, companySpace]);
  await sql("insert into public.chat_plugin_actions (company_id, conversation_id, message_id, requester_id, connection_id, provider, capability, input, expires_at) values ($1, $2, $3, $4, $5, 'notion', 'notion.create_page', '{}', now() + interval '20 hours')", [company, group, groupMessages[5], olivier.id, connection]);

  // A conversation about the restricted client, with an artifact: Olivier's only.
  [{ id: secret }] = await sql<{ id: string }>("insert into public.conversations (company_id, owner_id, title, client_id) values ($1, $2, 'Atlas — stratégie', $3) returning id", [company, olivier.id, restricted]);
  await msg(secret, "user", "Stratégie Atlas", olivier);
  await msg(secret, "assistant", "````artifact-document\nid: strategie\ntitle: Stratégie Atlas\n\nConfidentiel.\n````", null);
});

describe("each module's function gives what its request gave, to everyone", () => {
  it("meetings: the list and my actions (a restricted client's meeting stays closed to those without the client)", async () => {
    for (const user of everyone()) {
      const reference = await rows(
        user.client
          .from("meetings")
          .select("id, title, source, status, error_code, started_at, duration_ms, created_by, meeting_type, reported_at, client:clients(name), project:projects(name), shares:meeting_shares(user_id)")
          .eq("company_id", company)
          .order("started_at", { ascending: false })
          .limit(200),
      );
      expect(await rpc(user.client, "meetings_list", { p_company: company, p_limit: 200 }), named(user)).toEqual(reference);
      const actions = await rows(
        user.client
          .from("meeting_actions")
          .select("id, action, due, meeting:meetings!inner(id, title, started_at, company_id)")
          .eq("owner_id", user.id)
          .is("done_at", null)
          .eq("meeting.company_id", company)
          .order("created_at", { ascending: false })
          .limit(50),
      );
      expect(await rpc(user.client, "meeting_actions_of_mine", { p_company: company, p_limit: 50 }), named(user)).toEqual(actions);
    }
    const titles = (list: { title: string }[]) => list.map((m) => m.title).sort();
    expect(titles(await rpc(olivier.client, "meetings_list", { p_company: company }))).toEqual(["Point équipe", "Revue Atlas"]);
    expect(await rpc(nathalie.client, "meetings_list", { p_company: company })).toEqual([]);
    expect(await rpc(nathalie.client, "meeting_actions_of_mine", { p_company: company })).toEqual([]);
    for (const user of [ownerB, platform]) expect(await rpc(user.client, "meetings_list", { p_company: company }), named(user)).toEqual([]);
  });

  it("memory: tasks naming me, my documents, decisions waiting (no restricted client's entry or document for Nathalie)", async () => {
    for (const user of everyone()) {
      for (const word of [null, "Nathalie", "Olivier"]) {
        const filter = word ? `author_id.eq.${user.id},attributes->>owner.ilike.*${word}*` : `author_id.eq.${user.id}`;
        const reference = await rows(
          user.client
            .from("memory_entries")
            .select("id, kind, title, attributes, author_id, created_at, space_id, space:memory_spaces!memory_entries_space_id_company_id_fkey(kind, client:clients(name, archived_at), team:teams(name), project:projects(name, archived_at))")
            .eq("company_id", company)
            .in("kind", ["task", "deadline"])
            .eq("status", "active")
            .or(filter)
            .order("created_at", { ascending: false })
            .limit(40),
        );
        expect(await rpc(user.client, "memory_todos_for", { p_company: company, p_word: word, p_limit: 40 }), `${named(user)} ${word}`).toEqual(reference);
      }
      const failed = await rows(
        user.client.from("documents").select("id, filename, space_id, error_code, updated_at").eq("company_id", company).eq("uploaded_by", user.id).eq("status", "failed").order("updated_at", { ascending: false }).limit(5),
      );
      expect(await rpc(user.client, "my_failed_documents", { p_company: company, p_limit: 5 }), named(user)).toEqual(failed);
      const ready = await rows(user.client.from("documents").select("id, filename, space_id, created_at").eq("company_id", company).eq("uploaded_by", user.id).eq("status", "ready").order("created_at", { ascending: false }).limit(4));
      expect(await rpc(user.client, "my_recent_documents", { p_company: company, p_limit: 4 }), named(user)).toEqual(ready);
      const [proposals, requests] = await Promise.all([
        user.client.from("memory_suggestions").select("id", { count: "exact", head: true }).eq("company_id", company).eq("status", "pending"),
        user.client.from("client_access_requests").select("id", { count: "exact", head: true }).eq("company_id", company).eq("status", "pending").neq("requester_id", user.id),
      ]);
      expect(await rpc(user.client, "memory_decisions_waiting", { p_company: company }), named(user)).toEqual({ proposals: proposals.count ?? 0, access_requests: requests.count ?? 0 });
    }
    const titles = (list: { title: string }[]) => list.map((e) => e.title).sort();
    expect(titles(await rpc(nathalie.client, "memory_todos_for", { p_company: company, p_word: "Nathalie" }))).toEqual(["Grille tarifaire", "Mes notes"]);
    expect(titles(await rpc(owner.client, "memory_todos_for", { p_company: company, p_word: "Nathalie" }))).toEqual(["Appel d'offres Atlas", "Grille tarifaire", "Relancer Lumen"]);
    expect(await rpc(owner.client, "my_recent_documents", { p_company: company })).toHaveLength(1);
    // A word cannot carry a pattern: "%" matches nothing more than the person's own entries.
    expect(titles(await rpc(nathalie.client, "memory_todos_for", { p_company: company, p_word: "%%" }))).toEqual(["Mes notes"]);
    for (const user of [ownerB, platform]) {
      expect(await rpc(user.client, "memory_todos_for", { p_company: company, p_word: "Nathalie" }), named(user)).toEqual([]);
      expect(await rpc(user.client, "memory_decisions_waiting", { p_company: company }), named(user)).toEqual({ proposals: 0, access_requests: 0 });
    }
  });

  it("workflows and connected apps: approvals, failed runs, cards, connections, plugin requests", async () => {
    for (const user of everyone()) {
      const approvals = await rows(
        user.client
          .from("workflow_approvals")
          .select("id, run_id, workflow_id, node_id, message, preview, expires_at, created_at, workflow:workflows(name)")
          .eq("company_id", company)
          .eq("status", "pending")
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false })
          .limit(50),
      );
      expect(await rpc(user.client, "workflow_approvals_pending", { p_company: company }), named(user)).toEqual(approvals);
      const runs = await rows(
        user.client
          .from("workflow_runs")
          .select("workflow_id, status, error_code, created_at, finished_at, workflow:workflows!inner(name, owner_id)")
          .eq("company_id", company)
          .eq("workflow.owner_id", user.id)
          .eq("mode", "live")
          .gte("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString())
          .order("created_at", { ascending: false })
          .limit(200),
      );
      expect(await rpc(user.client, "my_workflow_problem_runs", { p_company: company }), named(user)).toEqual(runs);
      const cards = await rows(
        user.client
          .from("chat_plugin_actions")
          .select("id, provider, capability, expires_at, created_at, conversation_id, meeting_id, conversation:conversations!chat_plugin_actions_conversation_id_fkey(title), meeting:meetings!chat_plugin_actions_meeting_id_fkey(title)")
          .eq("company_id", company)
          .eq("requester_id", user.id)
          .eq("status", "pending")
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false })
          .limit(10),
      );
      expect(await rpc(user.client, "my_pending_plugin_actions", { p_company: company, p_limit: 10 }), named(user)).toEqual(cards);
      const connections = await rows(
        user.client.from("integration_connections").select("id, provider, status, account_label").eq("company_id", company).eq("owner_id", user.id).in("status", ["expired", "error"]).order("updated_at", { ascending: false }).limit(5),
      );
      expect(await rpc(user.client, "my_connection_problems", { p_company: company }), named(user)).toEqual(connections);
      const { count } = await user.client.from("integration_requests").select("id", { count: "exact", head: true }).eq("company_id", company).eq("status", "pending");
      expect(await rpc(user.client, "plugin_requests_pending", { p_company: company }), named(user)).toBe(count ?? 0);
    }
    expect(await rpc(olivier.client, "my_pending_plugin_actions", { p_company: company })).toHaveLength(2);
    expect(await rpc(nathalie.client, "my_pending_plugin_actions", { p_company: company })).toEqual([]);
    expect(await rpc(olivier.client, "my_workflow_problem_runs", { p_company: company })).toHaveLength(2);
    expect(await rpc(owner.client, "plugin_requests_pending", { p_company: company })).toBe(1);
    for (const user of [ownerB, platform]) {
      expect(await rpc(user.client, "workflow_approvals_pending", { p_company: company }), named(user)).toEqual([]);
      expect(await rpc(user.client, "plugin_requests_pending", { p_company: company }), named(user)).toBe(0);
    }
  });

  it("the company's plan (definer): to its members only — never another company, never our team", async () => {
    const plan = (await sql<{ name: string; seat_limit: number | null; monthly_credits: number; video_credits: number }>(
      "select p.name, p.seat_limit, p.monthly_credits, p.video_credits from public.companies c join public.plans p on p.id = c.plan_id where c.id = $1",
      [company],
    ))[0];
    for (const user of [owner, olivier, nathalie]) {
      const reference = await rows(user.client.from("companies").select("plan:plans(name, seat_limit, monthly_credits, video_credits)").eq("id", company).maybeSingle());
      const value = await rpc<typeof plan | null>(user.client, "company_plan", { p_company: company });
      expect(value, named(user)).toEqual((reference as { plan: unknown } | null)?.plan ?? null);
      expect(value ? { ...value, monthly_credits: Number(value.monthly_credits), video_credits: Number(value.video_credits) } : null).toEqual(
        plan ? { ...plan, monthly_credits: Number(plan.monthly_credits), video_credits: Number(plan.video_credits) } : null,
      );
    }
    expect(await rpc(ownerB.client, "company_plan", { p_company: company })).toBeNull();
    expect(await rpc(platform.client, "company_plan", { p_company: company })).toBeNull();
  });

  it("the administration's reads, the import and the setup checks", async () => {
    const reads = await rpc<{ plan: unknown; video: unknown; member_credits: unknown[]; pending_tools: number }>(owner.client, "company_todo_reads", { p_company: company, p_seats: true, p_credits: true, p_tools: true });
    expect(reads.pending_tools).toBe(1);
    expect(reads.plan).toEqual(await rpc(owner.client, "company_plan", { p_company: company }));
    expect(reads.member_credits).toEqual(await rpc(owner.client, "admin_member_credits", { p_company: company }));
    // Nothing is read for a scope not asked.
    expect(await rpc(owner.client, "company_todo_reads", { p_company: company, p_seats: false, p_credits: false, p_tools: false })).toEqual({ plan: null, video: null, member_credits: [], pending_tools: 0 });
    // A member sees no tool waiting for publication (the agents policy), another company and our team nothing at all.
    expect((await rpc<{ pending_tools: number }>(nathalie.client, "company_todo_reads", { p_company: company, p_seats: true, p_credits: false, p_tools: true })).pending_tools).toBe(0);
    for (const user of [ownerB, platform]) {
      expect(await rpc(user.client, "company_todo_reads", { p_company: company, p_seats: true, p_credits: false, p_tools: true }), named(user)).toEqual({ plan: null, video: null, member_credits: [], pending_tools: 0 });
      await expect(rpc(user.client, "company_todo_reads", { p_company: company, p_seats: false, p_credits: true, p_tools: false }), named(user)).rejects.toThrow();
    }
    for (const user of everyone()) {
      const { count } = await user.client.from("knowledge_imports").select("id", { count: "exact", head: true }).eq("company_id", company);
      expect(await rpc(user.client, "has_imported", { p_company: company }), named(user)).toBe((count ?? 0) > 0);
    }
    expect(await rpc(owner.client, "home_setup", { p_company: company, p_checklist: true })).toEqual({ invitations: true, documents: true, imported: true });
    expect(await rpc(owner.client, "home_setup", { p_company: company, p_checklist: false })).toEqual({ invitations: false, documents: false, imported: true });
    for (const user of [ownerB, platform]) expect(await rpc(user.client, "home_setup", { p_company: company, p_checklist: true }), named(user)).toEqual({ invitations: false, documents: false, imported: false });
  });
});

describe("conversations (definer functions: the messages policy checked once per conversation)", () => {
  it("the recent artifacts: exactly the messages each person may see — from Nathalie's starting point, never a restricted client's", async () => {
    for (const user of everyone()) {
      const reference = await rows(
        user.client
          .from("messages")
          .select("id, conversation_id, content, created_at")
          .in("conversation_id", [group, secret])
          .eq("author_type", "assistant")
          .is("superseded_at", null)
          .like("content", "%```artifact-%")
          .order("created_at", { ascending: false })
          .limit(6),
      );
      expect(await rpc(user.client, "recent_artifact_messages", { p_conversations: [group, secret, group], p_limit: 6 }), named(user)).toEqual(reference);
    }
    const titles = async (user: TestUser) =>
      (await rpc<{ content: string }[]>(user.client, "recent_artifact_messages", { p_conversations: [group, secret] })).map((m) => /title: (.+)/.exec(m.content)?.[1]).sort();
    expect(await titles(olivier)).toEqual(["Budget partagé", "Plan refait", "Stratégie Atlas"]);
    expect(await titles(nathalie)).toEqual(["Budget partagé"]);
    expect(await titles(owner)).toEqual([]);
    expect(await titles(ownerB)).toEqual([]);
    expect(await titles(platform)).toEqual([]);
  });

  it("a conversation's timeline: the same messages, sources, learning and app writes as the requests it replaced", async () => {
    for (const user of everyone()) {
      for (const conversation of [group, secret]) {
        const timeline = await rpc<{ messages: { id: string; seq: number; author: unknown; attachments: unknown[] }[]; sources: { message_id: string; title: string }[]; jobs: unknown[]; actions: { id: string }[]; older: number }>(
          user.client,
          "conversation_timeline",
          { p_conversation: conversation, p_limit: 100 },
        );
        const messages = await rows(
          user.client
            .from("messages")
            .select("id, seq, author:profiles!messages_author_id_fkey(id, full_name), attachments:conversation_attachments!conversation_attachments_message_id_conversation_id_fkey(id, filename, kind, text_truncated, generated)")
            .eq("conversation_id", conversation)
            .is("superseded_at", null)
            .order("seq"),
        );
        expect(timeline.messages.map(({ id, seq, author, attachments }) => ({ id, seq, author, attachments })), `${named(user)} messages`).toEqual(messages);
        const sources = await rows(user.client.from("message_sources").select("message_id, title").eq("conversation_id", conversation).order("position").order("id"));
        expect(timeline.sources.map(({ message_id, title }) => ({ message_id, title })), `${named(user)} sources`).toEqual(messages.length ? sources : []);
        const jobs = await rows(user.client.from("memory_jobs").select("id, message_id, status, learned, confirmed, superseded, proposed, kept_private, forgotten_at").eq("conversation_id", conversation).order("id"));
        expect(timeline.jobs, `${named(user)} jobs`).toEqual(messages.length ? jobs : []);
        const actions = await rows(user.client.from("chat_plugin_actions").select("id").eq("conversation_id", conversation).order("created_at").limit(200));
        expect(timeline.actions.map(({ id }) => ({ id })), `${named(user)} actions`).toEqual(messages.length ? actions : []);
        expect(timeline.older).toBe(0);
      }
    }
    const of = (user: TestUser) => rpc<{ messages: { id: string }[]; sources: { title: string }[]; actions: unknown[] }>(user.client, "conversation_timeline", { p_conversation: group });
    const olivierView = await of(olivier);
    expect(olivierView.messages.map((m) => m.id)).toEqual([groupMessages[0], groupMessages[2], groupMessages[3], groupMessages[4], groupMessages[5]]);
    expect(olivierView.sources.map((s) => s.title)).toEqual(["Atlas", "Grille"]);
    expect(olivierView.actions).toHaveLength(1);
    // Nathalie: from message 4 on (her starting point), not the restricted client's source, not Olivier's app write.
    const nathalieView = await of(nathalie);
    expect(nathalieView.messages.map((m) => m.id)).toEqual([groupMessages[3], groupMessages[4], groupMessages[5]]);
    expect(nathalieView.sources.map((s) => s.title)).toEqual(["Grille"]);
    expect(nathalieView.actions).toEqual([]);
    for (const user of [owner, ownerB, platform]) expect((await of(user)).messages, named(user)).toEqual([]);
    expect((await rpc<{ messages: unknown[] }>(nathalie.client, "conversation_timeline", { p_conversation: secret })).messages).toEqual([]);
  });

  it("pages and real-time reads stop at the same point: the page before a message, some messages by id, the count of older ones", async () => {
    const page = await rpc<{ messages: { id: string; seq: number }[]; older: number }>(olivier.client, "conversation_timeline", { p_conversation: group, p_limit: 2 });
    expect(page.messages.map((m) => m.id)).toEqual([groupMessages[4], groupMessages[5]]);
    expect(page.older).toBe(3);
    const earlier = await rpc<{ messages: { id: string }[]; older: number }>(olivier.client, "conversation_timeline", { p_conversation: group, p_before: page.messages[0].seq, p_limit: 2 });
    expect(earlier.messages.map((m) => m.id)).toEqual([groupMessages[2], groupMessages[3]]);
    expect(earlier.older).toBe(1);
    // Nathalie's count stops at her starting point; asking for a message before it by id gives nothing.
    const hers = await rpc<{ messages: { id: string; seq: number }[]; older: number }>(nathalie.client, "conversation_timeline", { p_conversation: group, p_limit: 2 });
    expect(hers.older).toBe(1);
    const before = await rpc<{ messages: { id: string }[]; older: number }>(nathalie.client, "conversation_timeline", { p_conversation: group, p_before: hers.messages[0].seq, p_limit: 2 });
    expect(before.messages.map((m) => m.id)).toEqual([groupMessages[3]]);
    expect((await rpc<{ messages: unknown[] }>(nathalie.client, "conversation_timeline", { p_conversation: group, p_ids: [groupMessages[0], groupMessages[2]] })).messages).toEqual([]);
    expect((await rpc<{ messages: { id: string }[] }>(nathalie.client, "conversation_timeline", { p_conversation: group, p_ids: [groupMessages[5]] })).messages.map((m) => m.id)).toEqual([groupMessages[5]]);
    // The page helper is not reachable through the API.
    expect((await (olivier.client.rpc as unknown as (f: string, a: object) => Promise<{ error: unknown }>)("conversation_page_messages", { p_conversation: group, p_before: null, p_ids: null, p_limit: 10 })).error).not.toBeNull();
  });
});

describe("the home page's sections are the module functions put together", () => {
  it("Aujourd'hui, À regarder and Reprendre give each person their parts, and nothing to another company or our team", async () => {
    for (const user of [owner, olivier, nathalie]) {
      const today = await rpc<Record<string, unknown>>(user.client, "home_today", { p_company: company, p_word: "Nathalie" });
      expect(today.meeting_actions, named(user)).toEqual(await rpc(user.client, "meeting_actions_of_mine", { p_company: company, p_limit: 20 }));
      expect(today.memory_todos, named(user)).toEqual(await rpc(user.client, "memory_todos_for", { p_company: company, p_word: "Nathalie", p_limit: 40 }));
      expect(today.approvals, named(user)).toEqual(await rpc(user.client, "workflow_approvals_pending", { p_company: company }));
      expect(today.plugin_cards, named(user)).toEqual(await rpc(user.client, "my_pending_plugin_actions", { p_company: company, p_limit: 10 }));
      const attention = await rpc<Record<string, unknown>>(user.client, "home_attention", { p_company: company, p_plugin_requests: true, p_seats: false, p_credits: false, p_tools: false });
      expect(attention.workflow_runs, named(user)).toEqual(await rpc(user.client, "my_workflow_problem_runs", { p_company: company }));
      expect(attention.connections, named(user)).toEqual(await rpc(user.client, "my_connection_problems", { p_company: company }));
      expect(attention.failed_documents, named(user)).toEqual(await rpc(user.client, "my_failed_documents", { p_company: company, p_limit: 3 }));
      expect(attention.decisions, named(user)).toEqual(await rpc(user.client, "memory_decisions_waiting", { p_company: company }));
      expect(attention.company_todos, named(user)).toBeNull();
      const continued = await rpc<Record<string, unknown>>(user.client, "home_continue", { p_company: company, p_conversations: [group, secret] });
      expect(continued.meetings, named(user)).toEqual(await rpc(user.client, "meetings_list", { p_company: company, p_limit: 4 }));
      expect(continued.documents, named(user)).toEqual(await rpc(user.client, "my_recent_documents", { p_company: company, p_limit: 4 }));
      expect(continued.artifact_messages, named(user)).toEqual(await rpc(user.client, "recent_artifact_messages", { p_conversations: [group, secret], p_limit: 6 }));
    }
    for (const user of [ownerB, platform]) {
      expect(await rpc(user.client, "home_today", { p_company: company, p_word: "Nathalie" }), named(user)).toEqual({ tasks: [], meeting_actions: [], memory_todos: [], approvals: [], plugin_cards: [] });
      // The credits' own check refuses someone outside the company: the whole section is refused (the page shows it empty).
      await expect(rpc(user.client, "home_attention", { p_company: company, p_plugin_requests: true, p_seats: false, p_credits: false, p_tools: false }), named(user)).rejects.toThrow(/forbidden/);
      expect(await rpc(user.client, "home_continue", { p_company: company, p_conversations: [group, secret] }), named(user)).toEqual({ meetings: [], documents: [], artifact_messages: [] });
    }
  });

  it("nobody signed out may call them", async () => {
    const anon = anonClient();
    for (const [fn, args] of [
      ["home_today", { p_company: company }],
      ["conversation_timeline", { p_conversation: group }],
      ["recent_artifact_messages", { p_conversations: [group] }],
      ["company_plan", { p_company: company }],
    ] as const) {
      const { error } = await (anon.rpc as unknown as (f: string, a: object) => Promise<{ error: unknown }>)(fn, args);
      expect(error, fn).not.toBeNull();
    }
  });
});

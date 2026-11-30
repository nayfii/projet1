import { beforeAll, describe, expect, it } from "vitest";
import { addMember, anonClient, createClientRecord, createCompany, createUser, makePlatformAdmin, passTwoStep, sql, type Client, type TestUser } from "../helpers/supabase";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Mission 28 pass 4 (docs/PERFORMANCE_BASELINE.md §7.21): the chat screen's own data and the session's context, each in
 * one request (migrations 20261130800001 and 20261130800002). Every function must give a person exactly what the
 * requests it replaced gave them, under the same rules: each result is compared with the old requests run as the same
 * person (real users, real JWT, real RLS) — the Owner, a member assigned to a restricted client, a member who is not,
 * a participant added to a group conversation part-way through, the Owner of another company naming this one, and
 * our team (platform admin past two-step sign-in), who reads nothing of a company's content. The session's context is
 * also checked signed out, with two-step sign-in not passed, in a suspended company and as a deactivated member.
 */

let owner: TestUser, olivier: TestUser, nathalie: TestUser, lucie: TestUser, ownerB: TestUser, platform: TestUser;
let company: string, companyB: string, restricted: string, open: string, archived: string, project: string, restrictedProject: string;
const everyone = () => [owner, olivier, nathalie, lucie, ownerB, platform];
const named = (u: TestUser) =>
  u === owner ? "owner" : u === olivier ? "olivier" : u === nathalie ? "nathalie" : u === lucie ? "lucie" : u === ownerB ? "ownerB" : "platform";

async function rpc<T>(client: Client, fn: string, args: Record<string, unknown> = {}): Promise<T> {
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

const byId = <T extends { id: string }>(list: T[]) => [...list].sort((a, b) => a.id.localeCompare(b.id));

beforeAll(async () => {
  [owner, olivier, nathalie, lucie, ownerB, platform] = await Promise.all([
    createUser("chatreads-owner", "Claire Martin"),
    createUser("chatreads-olivier", "Olivier Durand"),
    createUser("chatreads-nathalie", "Nathalie Petit"),
    createUser("chatreads-lucie", "Lucie Bernard"),
    createUser("chatreads-owner-b", "Bruno Autre"),
    createUser("chatreads-platform", "Platform"),
  ]);
  await makePlatformAdmin(platform);
  company = await createCompany(owner, "Écran Co");
  companyB = await createCompany(ownerB, "Ailleurs Co");
  for (const u of [olivier, nathalie, lucie]) await addMember(owner, company, u);
  // Teams: Olivier in "Ventes" (his team memory), Lucie in "Finance".
  for (const [user, team] of [
    [olivier, "Ventes"],
    [lucie, "Finance"],
  ] as const) {
    const { error } = await owner.client.rpc("admin_set_member_team", { p_company: company, p_user: user.id, p_team_name: team });
    if (error) throw error;
  }
  // Clients: one restricted (Olivier assigned), one open, one archived.
  restricted = await createClientRecord(owner, company, "Atlas Conseil", "restricted");
  open = await createClientRecord(owner, company, "Lumen", "open");
  archived = await createClientRecord(owner, company, "Ancien Client", "open");
  await sql("update public.clients set archived_at = now() where id = $1", [archived]);
  await sql("insert into public.client_assignments (client_id, company_id, user_id) values ($1, $2, $3)", [restricted, company, olivier.id]);
  // Projects: one open, one for the restricted client (only those who may open the client read its memory).
  [{ id: project }] = await sql<{ id: string }>("insert into public.projects (company_id, client_id, name) values ($1, null, 'Refonte du site') returning id", [company]);
  [{ id: restrictedProject }] = await sql<{ id: string }>("insert into public.projects (company_id, client_id, name) values ($1, $2, 'Audit Atlas') returning id", [company, restricted]);
  // The company's rules: two models allowed, settings changed from their defaults, Hide settings of its own.
  await sql(
    "delete from public.company_allowed_models where company_id = $1 and model_id not in (select id from public.ai_models where kind = 'chat' and is_enabled order by sort_order limit 2)",
    [company],
  );
  await sql("update public.company_ai_settings set auto_enabled = false, dictation_enabled = false, image_generation_enabled = true where company_id = $1", [company]);
  await sql(
    "insert into public.company_hide_settings (company_id, default_modes, auto_categories) values ($1, '{automatic}', '{iban,email}') on conflict (company_id) do update set default_modes = excluded.default_modes, auto_categories = excluded.auto_categories",
    [company],
  );
  // A group conversation of Olivier's that Lucie joined from its 3rd message.
  const [{ id: group }] = await sql<{ id: string }>("insert into public.conversations (company_id, owner_id, title, is_group) values ($1, $2, 'Plan Lumen', true) returning id", [company, olivier.id]);
  for (const [type, text, author] of [
    ["user", "Prépare un plan", olivier],
    ["assistant", "Voici un plan.", null],
    ["user", "Et le budget ?", olivier],
  ] as const) {
    await sql("insert into public.messages (conversation_id, author_type, author_id, content) values ($1, $2, $3, $4)", [group, type, author?.id ?? null, text]);
  }
  await sql("insert into public.conversation_participants (conversation_id, company_id, user_id, role, visible_from_seq, added_by) values ($1, $2, $3, 'participant', 3, $4)", [group, company, lucie.id, olivier.id]);
});

describe("the chat screen's modules' functions give what their requests gave, to everyone", () => {
  it("providers: the company's model rules (allowed models and settings)", async () => {
    for (const user of everyone()) {
      for (const target of [company, companyB]) {
        const allowed = await rows(user.client.from("company_allowed_models").select("model_id").eq("company_id", target));
        const settings = await rows(user.client.from("company_ai_settings").select("auto_enabled, default_model_id, model_fallback_enabled").eq("company_id", target).maybeSingle());
        const rules = await rpc<{ allowed_ids: string[]; settings: unknown }>(user.client, "company_model_rules", { p_company: target });
        expect([...rules.allowed_ids].sort(), `${named(user)} ${target === company ? "A" : "B"}`).toEqual(allowed.map((r) => r.model_id).sort());
        expect(rules.settings, named(user)).toEqual(settings);
      }
    }
    const mine = await rpc<{ allowed_ids: string[]; settings: { auto_enabled: boolean } }>(olivier.client, "company_model_rules", { p_company: company });
    expect(mine.allowed_ids).toHaveLength(2);
    expect(mine.settings.auto_enabled).toBe(false);
    for (const user of [ownerB, platform]) expect(await rpc(user.client, "company_model_rules", { p_company: company }), named(user)).toEqual({ allowed_ids: [], settings: null });
  });

  it("clients: the list by name with assignments and profiles (archived ones on request; a restricted client to those who may see it)", async () => {
    for (const user of everyone()) {
      for (const archivedToo of [false, true]) {
        let query = user.client
          .from("clients")
          .select("id, name, visibility, sector, description, created_at, archived_at, assignments:client_assignments(user_id, profile:profiles!client_assignments_user_id_fkey(full_name, email, avatar_url))")
          .eq("company_id", company)
          .order("name");
        if (!archivedToo) query = query.is("archived_at", null);
        const reference = await rows(query);
        expect(await rpc(user.client, "clients_list", { p_company: company, p_archived: archivedToo }), `${named(user)} ${archivedToo}`).toEqual(reference);
      }
    }
    const names = async (user: TestUser, archivedToo = false) => (await rpc<{ name: string }[]>(user.client, "clients_list", { p_company: company, p_archived: archivedToo })).map((c) => c.name);
    expect(await names(owner)).toEqual(["Atlas Conseil", "Lumen"]);
    expect(await names(owner, true)).toEqual(["Ancien Client", "Atlas Conseil", "Lumen"]);
    expect(await names(olivier)).toEqual(["Atlas Conseil", "Lumen"]);
    expect(await names(nathalie)).toEqual(["Lumen"]);
    expect(await names(lucie)).toEqual(["Lumen"]);
    expect(await names(ownerB)).toEqual([]);
    expect(await names(platform)).toEqual([]);
    // Olivier's assignment comes with his profile, read under the profiles policy.
    const [atlas] = await rpc<{ assignments: { user_id: string; profile: { full_name: string } | null }[] }[]>(owner.client, "clients_list", { p_company: company });
    expect(atlas.assignments).toEqual([{ user_id: olivier.id, profile: expect.objectContaining({ full_name: "Olivier Durand" }) }]);
  });

  it("memory: the names of clients, teams and projects (those the person may see)", async () => {
    const teams = (await sql<{ id: string }>("select id from public.teams where company_id = $1", [company])).map((t) => t.id);
    const clients = [restricted, open, archived];
    const projects = [project, restrictedProject];
    for (const user of everyone()) {
      const reference = [
        ...(await rows(user.client.from("clients").select("id, name").in("id", clients))),
        ...(await rows(user.client.from("teams").select("id, name").in("id", teams))),
        ...(await rows(user.client.from("projects").select("id, name").in("id", projects))),
      ];
      const names = await rpc<{ id: string; name: string }[]>(user.client, "memory_owner_names", { p_clients: clients, p_teams: teams, p_projects: projects });
      expect(byId(names), named(user)).toEqual(byId(reference));
    }
    const of = async (user: TestUser) => (await rpc<{ name: string }[]>(user.client, "memory_owner_names", { p_clients: clients, p_teams: teams, p_projects: projects })).map((n) => n.name).sort();
    expect(await of(nathalie)).not.toContain("Atlas Conseil");
    expect(await of(nathalie)).not.toContain("Audit Atlas");
    expect(await of(olivier)).toEqual(expect.arrayContaining(["Atlas Conseil", "Audit Atlas"]));
    expect(await of(ownerB)).toEqual([]);
    expect(await of(platform)).toEqual([]);
  });

  it("hide: the company's settings, null without a row and for anyone outside it", async () => {
    for (const user of everyone()) {
      for (const target of [company, companyB]) {
        const reference = await rows(user.client.from("company_hide_settings").select("default_modes, auto_categories").eq("company_id", target).maybeSingle());
        expect(await rpc(user.client, "hide_settings", { p_company: target }), named(user)).toEqual(reference);
      }
    }
    expect(await rpc(nathalie.client, "hide_settings", { p_company: company })).toEqual({ default_modes: ["automatic"], auto_categories: ["iban", "email"] });
    for (const user of [ownerB, platform]) expect(await rpc(user.client, "hide_settings", { p_company: company }), named(user)).toBeNull();
  });
});

describe("the chat screen in one request: chat_page_data is the modules' functions put together", () => {
  it("gives each person their parts, and to another company or our team nothing", async () => {
    type Page = { models: unknown; clients: unknown; quota: unknown; spaces: { kind: string; client_id: string | null; team_id: string | null; project_id: string | null }[]; owner_names: { id: string; name: string }[]; hide: unknown; team_id: string | null; features: unknown };
    for (const user of everyone()) {
      const page = await rpc<Page>(user.client, "chat_page_data", { p_company: company });
      expect(page.models, named(user)).toEqual(await rpc(user.client, "company_model_rules", { p_company: company }));
      expect(page.clients, named(user)).toEqual(await rpc(user.client, "clients_list", { p_company: company, p_archived: false }));
      expect(page.hide, named(user)).toEqual(await rpc(user.client, "hide_settings", { p_company: company }));
      // The credits: the old request's row, or nothing when its own check refused (the page showed no credits).
      const quota = await user.client.rpc("my_quota_status", { p_company: company });
      expect(page.quota, named(user)).toEqual(quota.error ? null : (quota.data?.[0] ?? null));
      // The memories: what the database API gave page by page, ordered by memory.
      const spaces = await rows(user.client.rpc("my_memory_spaces", { p_company: company }).order("space_id"));
      expect(page.spaces, named(user)).toEqual(spaces);
      // The names of the team and project memories: what the three requests of ownerNamesOf gave.
      const scope = spaces.filter((s) => s.kind === "team" || s.kind === "project");
      const ids = (key: "client_id" | "team_id" | "project_id") => [...new Set(scope.map((s) => s[key]).filter((id): id is string => Boolean(id)))];
      const reference = [
        ...(ids("client_id").length ? await rows(user.client.from("clients").select("id, name").in("id", ids("client_id"))) : []),
        ...(ids("team_id").length ? await rows(user.client.from("teams").select("id, name").in("id", ids("team_id"))) : []),
        ...(ids("project_id").length ? await rows(user.client.from("projects").select("id, name").in("id", ids("project_id"))) : []),
      ];
      expect(byId(page.owner_names), named(user)).toEqual(byId(reference));
      const membership = (await rows(user.client.from("company_members").select("team_id").eq("company_id", company).eq("user_id", user.id).maybeSingle())) as { team_id: string | null } | null;
      expect(page.team_id, named(user)).toEqual(membership?.team_id ?? null);
      const features = await rows(user.client.from("company_ai_settings").select("dictation_enabled, image_generation_enabled").eq("company_id", company).maybeSingle());
      expect(page.features, named(user)).toEqual(features);
    }
    // What each person gets, in plain words.
    const of = (user: TestUser) => rpc<Page>(user.client, "chat_page_data", { p_company: company });
    const olivierPage = await of(olivier);
    expect(olivierPage.owner_names.map((n) => n.name).sort()).toEqual(["Audit Atlas", "Refonte du site", "Ventes"]);
    expect(olivierPage.team_id).not.toBeNull();
    expect(olivierPage.quota).not.toBeNull();
    expect(olivierPage.features).toEqual({ dictation_enabled: false, image_generation_enabled: true });
    const nathaliePage = await of(nathalie);
    expect(nathaliePage.owner_names.map((n) => n.name).sort()).toEqual(["Refonte du site"]);
    expect(nathaliePage.spaces.some((s) => s.client_id === restricted || s.project_id === restrictedProject)).toBe(false);
    expect(nathaliePage.team_id).toBeNull();
    expect((await of(lucie)).owner_names.map((n) => n.name).sort()).toEqual(["Finance", "Refonte du site"]);
    for (const user of [ownerB, platform]) {
      expect(await of(user), named(user)).toEqual({
        models: { allowed_ids: [], settings: null },
        clients: [],
        quota: null,
        spaces: [],
        owner_names: [],
        hide: null,
        team_id: null,
        features: null,
      });
    }
  });
});

describe("the session's context in one request: my_session_context", () => {
  /** The three requests getAppContext made before, as the person. */
  async function before(user: TestUser | { id: string; client: Client }) {
    const [profile, memberships, platformRow] = await Promise.all([
      user.client.from("profiles").select("full_name, avatar_url, locale, active_company_id, password_set_at").eq("id", user.id).maybeSingle(),
      user.client.rpc("my_memberships"),
      user.client.from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle(),
    ]);
    return { profile, memberships, platformRow };
  }

  it("gives each person their profile, their memberships in order and whether they are in our team — exactly the three requests", async () => {
    for (const user of everyone()) {
      const old = await before(user);
      const context = await rpc<{ profile: unknown; memberships: unknown[]; platform: boolean }>(user.client, "my_session_context");
      expect(context.profile, named(user)).toEqual(old.profile.data);
      expect(context.memberships, named(user)).toEqual(old.memberships.data);
      expect(context.platform, named(user)).toBe(Boolean(old.platformRow.data));
    }
    const mine = await rpc<{ profile: { full_name: string }; memberships: { company_id: string; role: string }[]; platform: boolean }>(olivier.client, "my_session_context");
    expect(mine.profile.full_name).toBe("Olivier Durand");
    expect(mine.memberships).toEqual([expect.objectContaining({ company_id: company, role: "member", company_status: "active", member_status: "active" })]);
    expect(mine.platform).toBe(false);
    // Our team: in our team (the app gives its powers only past two-step sign-in), no company, nobody else's profile.
    const ours = await rpc<{ profile: { full_name: string }; memberships: unknown[]; platform: boolean }>(platform.client, "my_session_context");
    expect(ours.platform).toBe(true);
    expect(ours.memberships).toEqual([]);
    expect(ours.profile.full_name).toBe("Platform");
  });

  it("keeps the order of the memberships (the oldest is the app's fallback company)", async () => {
    const both = await createUser("chatreads-both", "Deux Sociétés");
    await addMember(ownerB, companyB, both);
    await addMember(owner, company, both);
    const context = await rpc<{ memberships: { company_id: string }[] }>(both.client, "my_session_context");
    expect(context.memberships.map((m) => m.company_id)).toEqual([companyB, company]);
    expect(context.memberships).toEqual((await before(both)).memberships.data);
  });

  it("a suspended company and a deactivated membership are still given (the app says why), as before", async () => {
    const boss = await createUser("chatreads-suspended", "Patron Suspendu");
    const suspended = await createCompany(boss, "Suspendue Co");
    const gone = await createUser("chatreads-gone", "Ancien Salarié");
    await addMember(owner, company, gone);
    await sql("update public.companies set status = 'suspended' where id = $1", [suspended]);
    await sql("update public.company_members set status = 'deactivated' where company_id = $1 and user_id = $2", [company, gone.id]);
    for (const [user, status] of [
      [boss, { company_status: "suspended", member_status: "active" }],
      [gone, { company_status: "active", member_status: "deactivated" }],
    ] as const) {
      const context = await rpc<{ memberships: unknown[] }>(user.client, "my_session_context");
      expect(context.memberships).toEqual([expect.objectContaining(status)]);
      expect(context.memberships).toEqual((await before(user)).memberships.data);
    }
  });

  it("is refused signed out, and with two-step sign-in set up but not passed in this session (the app asks for the code)", async () => {
    const { error: anonymous } = await (anonClient().rpc as unknown as (f: string) => Promise<{ error: unknown }>)("my_session_context");
    expect(anonymous).not.toBeNull();
    // A member who set up two-step sign-in, signed in again with their password only (aal1).
    const careful = await createUser("chatreads-mfa", "Prudente");
    await addMember(owner, company, careful);
    await passTwoStep(careful);
    const fresh = createClient<Database>(process.env.TEST_SUPABASE_URL!, process.env.TEST_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error: signInError } = await fresh.auth.signInWithPassword({ email: careful.email, password: careful.password });
    expect(signInError).toBeNull();
    const { data, error } = await fresh.rpc("my_session_context");
    expect(data).toBeNull();
    expect(error?.message).toBe("mfa_required");
    // As each of the three requests was.
    const old = await before({ id: careful.id, client: fresh });
    expect(old.profile.error?.message).toBe("mfa_required");
    expect(old.memberships.error?.message).toBe("mfa_required");
    // Past the code, the same session reads its context.
    expect((await rpc<{ memberships: unknown[] }>(careful.client, "my_session_context")).memberships).toHaveLength(1);
  });
});

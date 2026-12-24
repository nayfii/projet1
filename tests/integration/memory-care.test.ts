import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addMember, createClientRecord, createCompany, createUser, makePlatformAdmin, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";

/**
 * Conscience looks after the memories by itself (docs/CONSCIOUSNESS.md §12): real local database, real users and RLS.
 * The model is played here: what it says is what is tested against the rights, the rules, the history and the undo.
 *
 * Company "Orion": Owner; Alice on the restricted client Atlas; Bob on nothing restricted. Another company: Eve. Our
 * team: Pat.
 */

vi.stubEnv("AI_FAKE_PROVIDER", "true");
type Task = { system: string; user: string; blockedProviders?: readonly string[] };
const state = vi.hoisted(() => ({
  member: null as null | Record<string, unknown>,
  client: null as unknown,
  sent: [] as { system: string; user: string; blockedProviders?: readonly string[] }[],
  answer: (() => ({})) as (task: { system: string; user: string }) => unknown,
  error: null as string | null,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member }));
vi.mock("@/modules/memory/server/ai-tasks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/memory/server/ai-tasks")>()),
  runMemoryTask: vi.fn(async (_s: unknown, _c: unknown, task: Task) => {
    state.sent.push(task);
    return state.error ? { ok: false, error: state.error } : { ok: true, text: JSON.stringify(state.answer(task)) };
  }),
}));

const { careForMemory } = await import("@/modules/memory/server/care");
const { undoCareAction, closeGapAction } = await import("@/modules/memory/server/assistant-actions");
const { consciousnessOverview } = await import("@/modules/memory/server/knowledge");
const { decisionsFor } = await import("@/modules/memory/decisions");

let owner: TestUser, alice: TestUser, bob: TestUser, eve: TestUser, pat: TestUser;
let company: string, other: string, atlas: string, atlasSpace: string;

const ctxOf = (user: TestUser, companyId = company) =>
  ({ user: { id: user.id, email: user.email }, active: { companyId, companyName: "Orion", role: "member", adminScopes: [] }, profile: { fullName: user.email } }) as unknown as MemberContext;
const db = (user: TestUser) => user.client as unknown as UserClient;
function as(user: TestUser, companyId = company) {
  state.member = ctxOf(user, companyId) as unknown as Record<string, unknown>;
  state.client = user.client;
}
const entry = async (space: string, content: string, over: Record<string, unknown> = {}) => {
  const row = { kind: "fact", subject_key: null, attributes: {}, source_type: "auto", at: "2026-11-01T10:00:00Z", ...over } as Record<string, unknown>;
  const [{ id }] = await sql<{ id: string }>(
    "insert into public.memory_entries (space_id, title, content, kind, subject_key, attributes, source_type, author_id, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) returning id",
    [space, content.slice(0, 40), content, row.kind, row.subject_key, JSON.stringify(row.attributes), row.source_type, owner.id, row.at],
  );
  return id;
};
/** A fresh open client with these entries, and its memory. */
async function clientWith(name: string, contents: string[]) {
  const id = await createClientRecord(owner, company, name, "open");
  const [{ id: space }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [id]);
  const ids: string[] = [];
  for (const c of contents) ids.push(await entry(space, c));
  return { id, space, ids };
}
const status = async (ids: string[]) => {
  const rows = await sql<{ id: string; status: string }>("select id, status from public.memory_entries where id = any($1)", [ids]);
  return ids.map((id) => rows.find((r) => r.id === id)?.status ?? null);
};
/** The reference the model was given for an entry that holds these words. */
const refOf = (task: { user: string }, words: string) => {
  const found = [...task.user.matchAll(/\[(E\d+)\]<data[^>]*>\n([^<]*)\n<\/data>/g)].find((m) => m[2].includes(words));
  if (!found) throw new Error(`not sent: ${words}`);
  return found[1];
};
const care = (user: TestUser, spaceId?: string, companyId = company) => careForMemory(db(user), ctxOf(user, companyId), spaceId ? { spaceId } : {});
/** The company's Hide by default: nothing, or automatic for phones and clients. */
const hide = (modes: string) =>
  sql("insert into public.company_hide_settings (company_id, default_modes, auto_categories) values ($1, $2, '{phone,client,person}') on conflict (company_id) do update set default_modes = excluded.default_modes, auto_categories = excluded.auto_categories", [company, modes]);
/** As if the last reading were yesterday. */
const later = (space: string) => sql("update public.memory_care set last_at = now() - interval '13 hours', locked_until = null where space_id = $1", [space]);

beforeAll(async () => {
  [owner, alice, bob, eve, pat] = await Promise.all(["owner", "alice", "bob", "eve", "pat"].map((n) => createUser(`mc-${n}`, n)));
  company = await createCompany(owner, "Orion");
  other = await createCompany(eve, "Elsewhere");
  for (const u of [alice, bob]) await addMember(owner, company, u);
  await makePlatformAdmin(pat);
  atlas = await createClientRecord(owner, company, "Atlas Conseil", "restricted");
  const { error } = await owner.client.from("client_assignments").insert({ client_id: atlas, company_id: company, user_id: alice.id });
  if (error) throw error;
  [{ id: atlasSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [atlas]);
  await hide("{}");
});
beforeEach(() => {
  state.sent = [];
  state.answer = () => ({});
  state.error = null;
});

describe("what it does alone", () => {
  it("counts as learned this week what a person told it, not what it wrote itself nor what is history", async () => {
    const week = async () => (as(alice), (await consciousnessOverview(ctxOf(alice))).stats.learnedThisWeek);
    const c = await clientWith("Semaine", ["Un fait d'avant."]);
    const before = await week();
    const today = new Date().toISOString();
    await entry(c.space, "Dit à la main aujourd'hui.", { source_type: "manual", at: today });
    await entry(c.space, "Appris d'une conversation aujourd'hui.", { at: today });
    const mine = await entry(c.space, "Deux faits d'avant réunis.", { at: today });
    await sql("update public.memory_entries set source_ref = $2 where id = $1", [mine, JSON.stringify({ via: "care", from: c.ids })]);
    const old = await entry(c.space, "Déjà remplacé.", { at: today });
    await sql("update public.memory_entries set status = 'superseded' where id = $1", [old]);
    expect((await week()) - before).toBe(2);
  });

  it("puts together, updates, retires and completes, with the reason and the history; nothing is deleted", async () => {
    const c = await clientWith("Maison Vega", ["Vega est livré sous 5 jours ouvrés, à Lyon.", "On livre Vega en 5 jours.", "Remise de 10 % jusqu'au 30 novembre 2026.", "Nathalie Dupont est directrice financière.", "Nathalie Dupont : 06 11 22 33 44."]);
    const [old] = [await entry(c.space, "Marc Petit est le contact de Vega pour les factures.", { source_type: "manual", kind: "contact", at: "2026-01-05T00:00:00Z" })];
    const now = await entry(c.space, "Julie Moreau remplace Marc Petit comme contact pour les factures.", { kind: "contact" });
    state.answer = (task) => ({
      same: [{ keep: refOf(task, "ouvrés"), drop: refOf(task, "On livre"), why: "Même délai." }],
      replaced: [{ old: refOf(task, "Marc Petit est"), by: refOf(task, "Julie"), sure: true, why: "Marc est parti." }],
      over: [{ entry: refOf(task, "Remise"), until: "2026-11-30", why: "Offre terminée." }],
      combine: [{ entries: [refOf(task, "directrice"), refOf(task, "06 11")], title: "Nathalie Dupont", content: "Nathalie Dupont, directrice financière : 06 11 22 33 44.", why: "Une seule fiche." }],
    });
    expect(await care(alice, c.space)).toMatchObject({ merged: 1, replaced: 1, expired: 1, combined: 1, asked: 0 });
    expect(await status([...c.ids, old, now])).toEqual(["active", "superseded", "expired", "superseded", "superseded", "superseded", "active"]);

    // On the page, one line each, with why; for those who may read that memory only.
    as(bob);
    const page = await consciousnessOverview(ctxOf(bob));
    expect(page.cared.filter((x) => x.where.spaceId === c.space).map((x) => [x.action, x.before.length, x.why]).sort()).toEqual([["combined", 2, "Une seule fiche."], ["expired", 1, "Offre terminée."], ["merged", 1, "Même délai."], ["replaced", 1, "Marc est parti."]]);
    expect(page.cared.find((x) => x.action === "combined")!.now).toBe("Nathalie Dupont, directrice financière : 06 11 22 33 44.");
    // Counted for the person who reads, not told to our team or to another company.
    for (const someone of [pat, eve]) {
      expect((await someone.client.from("memory_care_log").select("id").eq("space_id", c.space)).data).toEqual([]);
      expect((await someone.client.from("memory_care").select("space_id").eq("space_id", c.space)).data).toEqual([]);
    }
  });

  it("everything can be taken back, and is not done a second time", async () => {
    const c = await clientWith("Client Undo", ["Livraison sous 5 jours ouvrés, à Lyon.", "Livraison en 5 jours.", "Nathalie Dupont est directrice financière.", "Nathalie Dupont : 06 11 22 33 44.", "Remise jusqu'au 30 novembre 2026."]);
    state.answer = (task) => {
      const has = (w: string) => task.user.includes(w);
      return {
        same: has("en 5 jours") ? [{ keep: refOf(task, "ouvrés"), drop: refOf(task, "en 5 jours"), why: "" }] : [],
        combine: has("Nathalie Dupont est") ? [{ entries: [refOf(task, "directrice"), refOf(task, ": 06 11")], title: "Nathalie Dupont", content: "Nathalie Dupont, directrice financière : 06 11 22 33 44.", why: "" }] : [],
        over: has("Remise") ? [{ entry: refOf(task, "Remise"), until: "2026-11-30", why: "" }] : [],
      };
    };
    expect(await care(alice, c.space)).toMatchObject({ merged: 1, combined: 1, expired: 1 });
    as(alice);
    const lines = (await consciousnessOverview(ctxOf(alice))).cared.filter((x) => x.where.spaceId === c.space);
    for (const line of lines) expect(await undoCareAction({ id: line.id }), line.action).toEqual({ ok: true });
    expect(await status(c.ids)).toEqual(["active", "active", "active", "active", "active"]);
    expect((await sql("select id from public.memory_entries where space_id = $1", [c.space])).length).toBe(5);
    expect(await undoCareAction({ id: lines.find((l) => l.action === "merged")!.id })).toEqual({ ok: false, error: "already_decided" });
    // The model says the same again the next day: what the person took back stays.
    await later(c.space);
    await entry(c.space, "Vega ferme en août.", { at: new Date().toISOString() });
    expect(await care(alice, c.space)).toMatchObject({ merged: 0, combined: 0, expired: 0, asked: 0 });
    expect(await status(c.ids)).toEqual(["active", "active", "active", "active", "active"]);
  });

  it("in doubt it asks, once: the person's queue shows both, and it goes when they answer", async () => {
    const c = await clientWith("Client Doute", ["Le délai est de 30 jours.", "Le délai est de 45 jours.", "Vega préfère le téléphone."]);
    state.answer = (task) => ({ conflict: [{ a: refOf(task, "30 jours"), b: refOf(task, "45 jours") }], same: [{ keep: refOf(task, "30 jours"), drop: refOf(task, "45 jours"), why: "" }] });
    expect(await care(alice, c.space)).toMatchObject({ merged: 0, asked: 1 });
    expect(await status(c.ids)).toEqual(["active", "active", "active"]);
    const [flag] = await sql<{ id: string; status: string }>("select id, status from public.memory_flags where space_id = $1", [c.space]);
    expect((await alice.client.rpc("resolve_memory_flag", { p_flag: flag.id })).error).toBeNull();
    await later(c.space);
    expect(await care(alice, c.space)).toBeNull();
    await entry(c.space, "Vega ferme en août.", { at: new Date().toISOString() });
    expect(await care(alice, c.space)).toMatchObject({ asked: 0 });
  });

  it("asks what is missing, once; closed, it is remembered as asked", async () => {
    const c = await clientWith("Client Trou", ["Budget de 48 000 €.", "Livraison en mars.", "Projet de site web."]);
    const missing = [{ question: "Qui décide des achats chez Client Trou ?", start: "Chez Client Trou, les achats sont décidés par " }];
    state.answer = () => ({ missing });
    expect(await care(alice, c.space)).toMatchObject({ gaps: 1 });
    as(alice);
    const overview = await consciousnessOverview(ctxOf(alice));
    const gap = overview.gaps.find((g) => g.where.spaceId === c.space)!;
    expect(decisionsFor({ attention: [], proposals: [], access: [], gaps: [gap] })).toMatchObject([{ type: "gap", question: missing[0].question, start: missing[0].start }]);
    expect(await closeGapAction({ spaceId: c.space, id: gap.id })).toEqual({ ok: true });
    expect((await consciousnessOverview(ctxOf(alice))).gaps.filter((g) => g.where.spaceId === c.space)).toEqual([]);
    await later(c.space);
    await entry(c.space, "Vega ferme en août.", { at: new Date().toISOString() });
    expect(await care(alice, c.space)).toMatchObject({ gaps: 0 });
    expect(state.sent.at(-1)!.user).toContain("Already asked");
  });
});

describe("whose memory it may touch", () => {
  it("only one its person may write in: a colleague, another company and our team get nothing, even by naming it", async () => {
    await Promise.all(["Atlas : budget de 48 000 €.", "Atlas : livraison en mars.", "Atlas : contact Hugo Valmont."].map((x) => entry(atlasSpace, x)));
    for (const [user, c] of [[bob, company], [eve, other], [pat, company], [eve, company]] as const) expect(await care(user, atlasSpace, c)).toBeNull();
    expect(state.sent).toEqual([]);
    expect(await care(alice, atlasSpace)).not.toBeNull();
    expect(state.sent).toHaveLength(1);
    // One memory at a time: nothing of another one is sent with it.
    expect(state.sent[0].user).not.toMatch(/Vega|Nathalie/);
  });

  it("the functions refuse a forged call: another's entry, another's journal line, two memories at once", async () => {
    const [a, b] = await sql<{ id: string }>("select id from public.memory_entries where space_id = $1 and status = 'active' limit 2", [atlasSpace]);
    const c = await clientWith("Client Forge", ["Livraison sous 5 jours.", "Livraison sous 6 jours."]);
    const [{ id: line }] = await sql<{ id: string }>("insert into public.memory_care_log (space_id, company_id, action, entry_id, kept_id) values ($1, $2, 'merged', $3, $4) returning id", [atlasSpace, company, a.id, b.id]);
    for (const user of [bob, eve, pat]) {
      expect((await user.client.rpc("apply_memory_care", { p_action: "merged", p_old: a.id, p_new: b.id, p_why: "x" })).error?.message).toContain("not_found");
      expect((await user.client.rpc("undo_memory_care", { p_id: line })).error?.message).toContain("not_found");
      expect((await user.client.rpc("flag_memory_pair", { p_a: a.id, p_b: b.id, p_kind: "duplicate" })).error?.message).toContain("not_found");
      expect((await user.client.rpc("finish_memory_care", { p_space: atlasSpace, p_ok: true, p_gaps: [] })).error?.message).toContain("not_found");
      expect((await user.client.rpc("close_memory_gap", { p_space: atlasSpace, p_id: "x" })).error?.message).toContain("not_found");
    }
    expect((await alice.client.rpc("apply_memory_care", { p_action: "merged", p_old: c.ids[0], p_new: a.id, p_why: "x" })).error).not.toBeNull();
    expect((await alice.client.from("memory_care_log").insert({ space_id: atlasSpace, company_id: company, action: "merged", entry_id: a.id })).error).not.toBeNull();
    expect((await alice.client.from("memory_care").update({ gaps: [] }).eq("space_id", atlasSpace).select()).error).not.toBeNull();
    expect(await status([a.id, b.id, ...c.ids])).toEqual(["active", "active", "active", "active"]);
    await sql("delete from public.memory_care_log where id = $1", [line]);
  });

  it("follows the memory's provider rule and Hide; a model that cannot read it changes nothing and is tried again later", async () => {
    const c = await clientWith("Client Regle", ["Contact : Hugo Valmont, 06 12 34 56 78.", "Budget de 48 000 €.", "Livraison en mars."]);
    await sql("update public.memory_spaces set blocked_providers = '{openai}' where id = $1", [c.space]);
    await hide("{automatic}");
    try {
      state.answer = (task) => ({ missing: [{ question: `Qui décide chez ${/the client (\S+)/.exec(task.system)![1].replace(/[.,]$/, "")} ?`, start: "Les achats sont décidés par " }] });
      await care(alice, c.space);
      const { system, user, blockedProviders } = state.sent.at(-1)!;
      expect(blockedProviders).toEqual(["openai"]);
      expect(`${system}${user}`).not.toMatch(/06 12 34 56 78|Client Regle/);
      // Said back with the real name.
      as(alice);
      expect((await consciousnessOverview(ctxOf(alice))).gaps.map((g) => g.question)).toContain("Qui décide chez Client Regle ?");
    } finally {
      await hide("{}");
    }
    await later(c.space);
    await entry(c.space, "Vega ferme en août.", { at: new Date().toISOString() });
    state.error = "provider_restricted";
    expect(await care(alice, c.space)).toBeNull();
    const before = state.sent.length;
    expect(await care(alice, c.space)).toBeNull();
    expect(state.sent.length).toBe(before);
  });

  it("with Hide on, it works on placeholders and writes the real values", async () => {
    const c = await clientWith("Client Masque", ["Nathalie Dupont est directrice financière.", "Nathalie Dupont : 06 11 22 33 44.", "Livraison en mars."]);
    await hide("{automatic}");
    try {
      state.answer = (task) => {
        const [person, phone] = [/\[PERSON_\d+\]/, /\[PHONE_\d+\]/].map((p) => p.exec(task.user)?.[0] ?? "?");
        return { combine: [{ entries: [refOf(task, "directrice"), refOf(task, phone)], title: person, content: `${person}, directrice financière : ${phone}.`, why: `Une fiche pour ${person}.` }], over: [{ entry: refOf(task, "mars"), until: "2026-03-31", why: "[PERSON_99] est parti" }] };
      };
      expect(await care(alice, c.space)).toMatchObject({ combined: 1, expired: 0 });
    } finally {
      await hide("{}");
    }
    expect(state.sent.at(-1)!.user).not.toMatch(/Nathalie|06 11/);
    as(alice);
    const line = (await consciousnessOverview(ctxOf(alice))).cared.find((x) => x.where.spaceId === c.space)!;
    expect(line).toMatchObject({ now: "Nathalie Dupont, directrice financière : 06 11 22 33 44.", why: "Une fiche pour Nathalie Dupont." });
  });

  it("never in a company that switched learning off, nor for an archived client", async () => {
    const c = await clientWith("Client Eteint", ["Livraison sous 5 jours.", "Budget de 4 000 €.", "Projet de site."]);
    await sql("insert into public.company_ai_settings (company_id, auto_client_memory) values ($1, false) on conflict (company_id) do update set auto_client_memory = false", [company]);
    expect(await care(alice, c.space)).toBeNull();
    await sql("update public.company_ai_settings set auto_client_memory = true where company_id = $1", [company]);
    await sql("update public.clients set archived_at = now() where id = $1", [c.id]);
    expect(await care(alice, c.space)).toBeNull();
    await sql("update public.clients set archived_at = null where id = $1", [c.id]);
    expect(await care(alice, c.space)).not.toBeNull();
  });
});

describe("when", () => {
  it("one reading at a time, and only once enough changed", async () => {
    const c = await clientWith("Client Rythme", ["Livraison sous 5 jours.", "Budget de 4 000 €.", "Projet de site."]);
    const both = await Promise.all([care(alice, c.space), care(owner, c.space)]);
    expect(both.filter(Boolean)).toHaveLength(1);
    // One change just after: not yet. Five changes, half an hour later: yes. Nothing new: no.
    const fresh = () => entry(c.space, `Note ${Math.random()}`, { at: new Date().toISOString() });
    await fresh();
    expect(await care(alice, c.space)).toBeNull();
    await Promise.all([fresh(), fresh(), fresh(), fresh()]);
    expect(await care(alice, c.space)).toBeNull();
    await sql("update public.memory_care set last_at = now() - interval '31 minutes' where space_id = $1", [c.space]);
    expect(await care(alice, c.space)).not.toBeNull();
    await sql("update public.memory_entries set updated_at = now() - interval '2 days', created_at = now() - interval '2 days' where space_id = $1", [c.space]);
    await later(c.space);
    expect(await care(alice, c.space)).toBeNull();
  });

  it("forgetting what it kept brings back nothing hidden and leaves no line behind", async () => {
    const c = await clientWith("Client Oubli", ["Livraison sous 5 jours ouvrés.", "Livraison en 5 jours.", "Budget de 4 000 €."]);
    state.answer = (task) => ({ same: [{ keep: refOf(task, "ouvrés"), drop: refOf(task, "en 5 jours"), why: "Même délai de 5 jours." }] });
    expect(await care(alice, c.space)).toMatchObject({ merged: 1 });
    await alice.client.from("memory_entries").delete().eq("id", c.ids[0]);
    expect(await status(c.ids)).toEqual([null, "active", "active"]);
    expect(await sql("select id from public.memory_care_log where space_id = $1", [c.space])).toEqual([]);
  });
});

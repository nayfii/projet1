import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { formRequest } from "../helpers/http";
import { addMember, createClientRecord, createCompany, createUser, makePlatformAdmin, serviceClient, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";

/**
 * Cendr Meeting, step B (Mission 25, docs/MEETINGS.md "Step B"), against the real local database with real
 * users and RLS, the simulated AI provider (every model call recorded) and the simulated Plugins provider:
 * - speakers: "Personne 1 / 2" from the (simulated) speaker separation, names from a WebVTT file, a passage
 *   assigned and a speaker renamed everywhere — by the creator only;
 * - report templates per kind of meeting: the type's instructions and the company's own (the Meeting Minutes
 *   app's adaptations, the same row and rights) reach the report's model; changing the kind rewrites a ready
 *   report, charged, and only the creator may;
 * - actions: owner matched to a colleague, assigned only to people who may read the meeting, ticked by the
 *   creator or the owner, kept when the report is written again, "my actions" lists only readable meetings;
 * - follow-up e-mail, next meeting's brief (Meeting Prep's instructions) and comparison: from the reports,
 *   masked by Hide, charged as "meeting", the person's own; nothing from a meeting they may not read;
 * - "Envoyer": a confirmation card on the meeting, through the person's own mailbox only, nothing sent before
 *   they confirm; the card is theirs only;
 * - the workflow trigger "Une réunion est terminée": the creator's workflows only, once per meeting;
 * - access audit (a colleague's view, once an hour, ids only); our team reads nothing new.
 */

vi.stubEnv("AI_FAKE_PROVIDER", "true");
vi.stubEnv("HIDE_ENCRYPTION_KEY", "test-only-hide-key-0123456789abcdefghijklmnop");
vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "integration-test-key-0123456789-abcdef");
vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.test");
const state = vi.hoisted(() => ({
  member: null as null | Record<string, unknown>,
  client: null as unknown,
  after: [] as Promise<unknown>[],
  calls: [] as { system: string; text: string }[],
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => void state.after.push(Promise.resolve().then(task)),
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "fr",
  getTranslations: async () => (key: string, values?: Record<string, unknown>) => (key === "conversationTitle" ? `Réunion : ${values?.title}` : key === "defaultTitle" ? "Réunion" : key),
}));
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
          const text = request.messages.map((m) => m.content.map((p) => (p.type === "text" ? p.text : "")).join("")).join("\n");
          state.calls.push({ system: request.system, text });
          return provider.stream(request, signal);
        },
      };
    },
  };
});

const { POST: postPart } = await import("@/app/api/meetings/[id]/parts/route");
const { POST: postFinish } = await import("@/app/api/meetings/[id]/finish/route");
const { POST: postImport } = await import("@/app/api/meetings/[id]/import/route");
const { GET: connect } = await import("@/app/api/integrations/[provider]/connect/route");
const { GET: callback } = await import("@/app/api/integrations/[provider]/callback/route");
const actions = await import("@/modules/meetings/server/actions");
const intelligence = await import("@/modules/meetings/server/intelligence-actions");
const queries = await import("@/modules/meetings/server/queries");
const { runMeetingJobs } = await import("@/modules/meetings/server/jobs");
const { saveAgentSettingsAction } = await import("@/modules/agents/server/actions");
const { ensureBuiltinAgents } = await import("@/modules/agents/server/builtin-sync");
const { decidePluginActionAction } = await import("@/modules/integrations/server/chat-actions");
const { meetingWriteOffers } = await import("@/modules/integrations/server/meeting-writes");
const { simulatedActivity } = await import("@/modules/integrations/server/simulated");

let owner: TestUser, olivier: TestUser, nathalie: TestUser, bob: TestUser, outsider: TestUser, platform: TestUser;
let company: string, otherCompany: string, restricted: string;

const IBAN = "FR76 3000 6000 0112 3456 7890 189";
const ctxOf = (user: TestUser, companyId = company, role = "member", adminScopes: string[] = []) =>
  ({ user: { id: user.id, email: user.email }, active: { companyId, companyName: "Réunions Co", role, adminScopes }, profile: { fullName: user.email } }) as unknown as MemberContext;
function as(user: TestUser, companyId = company, role = "member") {
  state.member = ctxOf(user, companyId, role) as unknown as Record<string, unknown>;
  state.client = user.client;
}
const settle = async () => {
  while (state.after.length) await Promise.all(state.after.splice(0));
};
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const webm = (seq: number): Uint8Array<ArrayBuffer> => new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...Array.from({ length: 512 }, (_, i) => (i * 17 + seq) % 251)]);
function partRequest(meetingId: string, seq: number) {
  const form = new FormData();
  form.append("seq", String(seq));
  form.append("durationMs", "60000");
  form.append("audio", new Blob([webm(seq)], { type: "audio/webm" }), `part-${seq}.webm`);
  return formRequest(`http://localhost/api/meetings/${meetingId}/parts`, form);
}
const meetingRow = async (id: string) =>
  (await sql<{ status: string; report: Record<string, unknown> | null; speaker_source: string | null; meeting_type: string | null }>("select status, report, speaker_source, meeting_type from public.meetings where id = $1", [id]))[0];

/** A meeting imported from a WebVTT file with voices, summarised (the simulated model), ready. */
async function importedMeeting(user: TestUser, title: string, lines: [string, string][]) {
  as(user);
  const created = await actions.createMeetingAction({ source: "transcript", title });
  if (!created.ok || !created.data) throw new Error(`create failed: ${JSON.stringify(created)}`);
  const id = created.data.id;
  const vtt = ["WEBVTT", "", ...lines.flatMap(([who, text], i) => [`00:00:${String(i * 5 + 1).padStart(2, "0")}.000 --> 00:00:${String(i * 5 + 4).padStart(2, "0")}.000`, `<v ${who}>${text}`, ""])].join("\n");
  const form = new FormData();
  form.append("file", new Blob([vtt]), "reunion.vtt");
  const response = await postImport(await formRequest(`http://localhost/api/meetings/${id}/import`, form), params(id));
  expect(response.status).toBe(200);
  await settle();
  expect((await meetingRow(id)).status).toBe("ready");
  return id;
}
const LINES: [string, string][] = [
  ["Claire Martin", "Bonjour, on fait le point sur le projet."],
  ["Olivier Durand", `Nous avons décidé de régler le fournisseur sur ${IBAN}.`],
  ["Claire Martin", "Action : Olivier envoie la proposition vendredi."],
  ["Olivier Durand", "Faut-il prévenir la direction ?"],
];

beforeAll(async () => {
  [owner, olivier, nathalie, bob, outsider, platform] = await Promise.all([
    createUser("mi-owner", "Claire Martin"),
    createUser("mi-olivier", "Olivier Durand"),
    createUser("mi-nathalie", "Nathalie Petit"),
    createUser("mi-bob", "Bob Lefèvre"),
    createUser("mi-outsider", "Eve Autre"),
    createUser("mi-platform", "Platform"),
  ]);
  await makePlatformAdmin(platform);
  company = await createCompany(owner, "Réunions Co");
  otherCompany = await createCompany(outsider, "Ailleurs Co");
  for (const u of [olivier, nathalie, bob]) await addMember(owner, company, u);
  restricted = await createClientRecord(owner, company, "Atlas Conseil", "restricted");
  const assign = await owner.client.from("client_assignments").insert({ client_id: restricted, company_id: company, user_id: olivier.id });
  if (assign.error) throw assign.error;
  await ensureBuiltinAgents();
});

beforeEach(() => {
  state.calls = [];
});

describe("speakers", () => {
  let recording: string;

  it("labels a recording's passages Personne 1 / Personne 2 from the speaker separation, with real times", async () => {
    as(olivier);
    const created = await actions.createMeetingAction({ source: "recording", title: "Point hebdo" });
    recording = created.ok && created.data ? created.data.id : "";
    for (const seq of [0, 1, 2]) expect((await postPart(await partRequest(recording, seq), params(recording))).status).toBe(200);
    await settle();
    expect((await postFinish(new Request("http://localhost"), params(recording))).status).toBe(200);
    await settle();
    for (let i = 0; i < 5 && (await meetingRow(recording)).status !== "ready"; i++) await runMeetingJobs({ meetingId: recording });
    const row = await meetingRow(recording);
    expect(row.status).toBe("ready");
    expect(row.speaker_source).toBe("transcription");
    const segments = await sql<{ part_seq: number; speaker: string; approximate: boolean; start_ms: number }>(
      "select part_seq, speaker, approximate, start_ms from public.meeting_segments where meeting_id = $1 order by part_seq, idx",
      [recording],
    );
    expect(segments.map((s) => s.speaker)).toEqual(["Personne 1", "Personne 2", "Personne 1"]);
    expect(segments.every((s) => !s.approximate)).toBe(true);
    expect(segments.map((s) => s.start_ms)).toEqual([0, 60_000, 120_000]);
    // The report's model reads who said what.
    const call = state.calls.find((c) => c.system.startsWith("Task: write meeting minutes."))!;
    expect(call.text).toMatch(/Personne 2: \[TEST\] \(partie 2\)/);
  }, 60_000);

  it("lets the creator assign a passage and rename a speaker everywhere; nobody else", async () => {
    const [first] = await sql<{ id: string }>("select id from public.meeting_segments where meeting_id = $1 and part_seq = 1", [recording]);
    as(olivier);
    expect(await intelligence.setSpeakerAction({ meetingId: recording, segmentIds: [first.id], speaker: "  Nathalie\nPetit " })).toEqual({ ok: true, data: { count: 1 } });
    expect(await intelligence.renameSpeakerAction({ meetingId: recording, from: "Personne 1", to: "Olivier" })).toEqual({ ok: true, data: { count: 2 } });
    const speakers = await sql<{ speaker: string }>("select speaker from public.meeting_segments where meeting_id = $1 order by part_seq", [recording]);
    expect(speakers.map((s) => s.speaker)).toEqual(["Olivier", "Nathalie Petit", "Olivier"]);
    // A colleague it is shared with reads the names but cannot change them; another company sees nothing.
    expect((await actions.shareMeetingAction({ meetingId: recording, userIds: [nathalie.id] })).ok).toBe(true);
    as(nathalie);
    expect((await nathalie.client.from("meeting_segments").select("speaker").eq("meeting_id", recording)).data?.map((s) => s.speaker)).toContain("Olivier");
    expect(await intelligence.renameSpeakerAction({ meetingId: recording, from: "Olivier", to: "X" })).toEqual({ ok: false, error: "not_found" });
    expect((await intelligence.setSpeakerAction({ meetingId: recording, segmentIds: [first.id], speaker: "X" })).ok).toBe(false);
    for (const [user, companyId] of [
      [outsider, otherCompany],
      [platform, company],
    ] as const) {
      as(user, companyId);
      expect((await user.client.rpc("rename_meeting_speaker", { p_meeting: recording, p_from: "Olivier", p_to: "X" })).error?.message).toBe("not_found");
      expect((await user.client.from("meeting_segments").select("speaker").eq("meeting_id", recording)).data ?? []).toEqual([]);
    }
    const unchanged = await sql<{ speaker: string }>("select speaker from public.meeting_segments where meeting_id = $1 order by part_seq", [recording]);
    expect(unchanged.map((s) => s.speaker)).toEqual(["Olivier", "Nathalie Petit", "Olivier"]);
  });

  it("takes the names of an imported WebVTT file's voices", async () => {
    const id = await importedMeeting(olivier, "Import avec voix", LINES);
    expect((await meetingRow(id)).speaker_source).toBe("file");
    const rows = await sql<{ speaker: string; content: string }>("select speaker, content from public.meeting_segments where meeting_id = $1 order by idx", [id]);
    expect(rows.map((r) => r.speaker)).toEqual(["Claire Martin", "Olivier Durand", "Claire Martin", "Olivier Durand"]);
    expect(rows[0].content).toBe("Bonjour, on fait le point sur le projet.");
  });
});

describe("report templates per kind of meeting", () => {
  let meeting: string;

  it("adds the kind's instructions and the company's own to the report, written again when the kind changes", async () => {
    meeting = await importedMeeting(olivier, "Rendez-vous prospect", LINES);
    // The Owner adapts the Meeting Minutes app for sales meetings (Administration → Agents et outils → Adapter).
    const [{ id: minutes }] = await sql<{ id: string }>("select id from public.agents where builtin_key = 'meeting_minutes'");
    as(owner, company, "owner");
    const saved = await saveAgentSettingsAction({
      agentId: minutes,
      settings: { enabled: true, enabledRoles: ["owner", "admin", "manager", "member"], instructionsAddition: "", tone: "", defaultModel: null, memoryScope: null, creditBudget: null, variants: { sales: "Toujours noter le budget annoncé." } },
    });
    expect(saved).toEqual({ ok: true });
    // A member cannot adapt it.
    as(bob);
    expect((await saveAgentSettingsAction({ agentId: minutes, settings: { enabled: true, enabledRoles: ["member"], instructionsAddition: "x", tone: "", defaultModel: null, memoryScope: null, creditBudget: null, variants: { sales: "x" } } })).ok).toBe(false);
    // Only the creator picks the kind.
    expect(await intelligence.setMeetingTypeAction({ meetingId: meeting, type: "sales" })).toEqual({ ok: false, error: "not_found" });
    const usageBefore = Number((await sql<{ n: string }>("select count(*) as n from public.usage_events where company_id = $1 and user_id = $2 and feature = 'meeting'", [company, olivier.id]))[0].n);
    as(olivier);
    expect(await intelligence.setMeetingTypeAction({ meetingId: meeting, type: "sales" })).toEqual({ ok: true, data: { status: "summarizing" } });
    await settle();
    const row = await meetingRow(meeting);
    expect(row).toMatchObject({ status: "ready", meeting_type: "sales" });
    const call = state.calls.findLast((c) => c.system.startsWith("Task: write meeting minutes."))!;
    expect(call.system).toContain("Type of meeting: a sales meeting");
    expect(call.system).toContain("Company adaptations for this type:\nToujours noter le budget annoncé.");
    // Written again: charged like any report.
    const usageAfter = Number((await sql<{ n: string }>("select count(*) as n from public.usage_events where company_id = $1 and user_id = $2 and feature = 'meeting'", [company, olivier.id]))[0].n);
    expect(usageAfter).toBe(usageBefore + 1);
    // An older caller that does not send the variants keeps them.
    as(owner, company, "owner");
    expect((await saveAgentSettingsAction({ agentId: minutes, settings: { enabled: true, enabledRoles: ["owner", "admin", "manager", "member"], instructionsAddition: "", tone: "", defaultModel: null, memoryScope: null, creditBudget: null } })).ok).toBe(true);
    expect((await sql<{ variants: Record<string, string> }>("select variants from public.company_agent_settings where company_id = $1 and agent_id = $2", [company, minutes]))[0].variants).toEqual({ sales: "Toujours noter le budget annoncé." });
    // The activity log says the kind changed, without content.
    const [log] = await sql<{ metadata: Record<string, unknown> }>("select metadata from public.audit_log where company_id = $1 and action = 'meeting.type_changed' and target_id = $2", [company, meeting]);
    expect(log.metadata).toEqual({ type: "sales", remade: true });
  });

  it("refuses an unknown kind, and stores a kind picked before the report without writing anything", async () => {
    as(olivier);
    expect((await intelligence.setMeetingTypeAction({ meetingId: meeting, type: "party" as never })).ok).toBe(false);
    const created = await actions.createMeetingAction({ source: "recording", title: "Pas encore" });
    const id = created.ok && created.data ? created.data.id : "";
    expect(await intelligence.setMeetingTypeAction({ meetingId: id, type: "strategy" })).toEqual({ ok: true, data: { status: "recording" } });
    expect(state.calls).toEqual([]);
  });
});

describe("decisions → actions", () => {
  let meeting: string;
  let action: string;

  it("makes the report's actions things to do, assigned to the colleague the report names", async () => {
    meeting = await importedMeeting(olivier, "Lancement", LINES);
    const rows = await sql<{ id: string; action: string; owner_label: string | null; owner_id: string | null; done_at: string | null }>(
      "select id, action, owner_label, owner_id, done_at from public.meeting_actions where meeting_id = $1 order by position",
      [meeting],
    );
    expect(rows.length).toBeGreaterThan(0);
    const proposal = rows.find((r) => r.action.includes("proposition"))!;
    expect(proposal.owner_label).toBe("Olivier");
    expect(proposal.owner_id).toBe(olivier.id);
    action = proposal.id;
  });

  it("assigns only to colleagues who may read the meeting; the creator and the owner tick it; nobody else", async () => {
    as(nathalie);
    expect((await intelligence.assignActionAction({ actionId: action, ownerId: nathalie.id })).ok).toBe(false);
    expect((await intelligence.setActionDoneAction({ actionId: action, done: true })).ok).toBe(false);
    as(olivier);
    // Private meeting: Nathalie cannot read it, so it cannot be hers.
    expect(await intelligence.assignActionAction({ actionId: action, ownerId: nathalie.id })).toEqual({ ok: false, error: "forbidden" });
    expect((await actions.shareMeetingAction({ meetingId: meeting, userIds: [nathalie.id] })).ok).toBe(true);
    expect(await intelligence.assignActionAction({ actionId: action, ownerId: nathalie.id })).toEqual({ ok: true });
    as(nathalie);
    expect(await intelligence.setActionDoneAction({ actionId: action, done: true })).toEqual({ ok: true });
    expect((await queries.myMeetingActions(ctxOf(nathalie))).map((a) => a.id)).not.toContain(action);
    expect(await intelligence.setActionDoneAction({ actionId: action, done: false })).toEqual({ ok: true });
    expect((await queries.myMeetingActions(ctxOf(nathalie))).map((a) => a.id)).toContain(action);
    // Bob may not read it: he sees no action of it, and cannot tick one.
    as(bob);
    expect((await bob.client.from("meeting_actions").select("id").eq("meeting_id", meeting)).data ?? []).toEqual([]);
    expect((await intelligence.setActionDoneAction({ actionId: action, done: true })).ok).toBe(false);
    // Our team and another company read nothing.
    for (const [user, companyId] of [
      [platform, company],
      [outsider, otherCompany],
    ] as const) {
      as(user, companyId);
      expect((await user.client.from("meeting_actions").select("id").eq("meeting_id", meeting)).data ?? []).toEqual([]);
      expect((await user.client.rpc("set_meeting_action_done", { p_action: action, p_done: true })).error?.message).toBe("not_found");
    }
  });

  it("keeps an action's owner and state when the report is written again, and drops it from my list once I may no longer read it", async () => {
    as(olivier);
    expect((await intelligence.setActionDoneAction({ actionId: action, done: true })).ok).toBe(true);
    expect((await intelligence.setMeetingTypeAction({ meetingId: meeting, type: "internal" })).ok).toBe(true);
    await settle();
    const [kept] = await sql<{ id: string; owner_id: string; done_at: string | null }>("select id, owner_id, done_at from public.meeting_actions where id = $1", [action]);
    expect(kept.owner_id).toBe(nathalie.id);
    expect(kept.done_at).not.toBeNull();
    expect((await intelligence.setActionDoneAction({ actionId: action, done: false })).ok).toBe(true);
    as(nathalie);
    expect((await queries.myMeetingActions(ctxOf(nathalie))).map((a) => a.id)).toContain(action);
    // Linked to a restricted client Nathalie has no access to: the meeting, its actions and her list close.
    as(olivier);
    expect((await actions.linkMeetingAction({ meetingId: meeting, clientId: restricted, projectId: null })).ok).toBe(true);
    as(nathalie);
    expect((await queries.myMeetingActions(ctxOf(nathalie))).map((a) => a.id)).not.toContain(action);
    expect((await intelligence.setActionDoneAction({ actionId: action, done: true })).ok).toBe(false);
    as(olivier);
    expect((await actions.linkMeetingAction({ meetingId: meeting, clientId: null, projectId: null })).ok).toBe(true);
  });
});

describe("follow-up, next meeting and comparison", () => {
  let first: string, second: string, hidden: string;

  beforeAll(async () => {
    first = await importedMeeting(olivier, "Point 1", LINES);
    second = await importedMeeting(olivier, "Point 2", [...LINES.slice(0, 2), ["Olivier Durand", "Nous avons décidé de recruter un stagiaire."]]);
    hidden = await importedMeeting(owner, "Réunion de Claire", LINES);
    as(olivier);
    expect((await actions.shareMeetingAction({ meetingId: first, userIds: [nathalie.id] })).ok).toBe(true);
  });

  it("writes the follow-up e-mail from the report, masked by Hide, charged, for the person who asked only", async () => {
    state.calls = [];
    as(nathalie);
    const usageBefore = Number((await sql<{ n: string }>("select count(*) as n from public.usage_events where user_id = $1 and feature = 'meeting'", [nathalie.id]))[0].n);
    const made = await intelligence.makeFollowUpAction({ meetingId: first });
    expect(made.ok).toBe(true);
    const draft = made.ok ? made.data : null;
    expect(draft!.subject).toContain("[TEST] Suivi : Point 1");
    // The model read the report, never the IBAN in clear; the draft has the real value back.
    const call = state.calls.find((c) => c.system.startsWith("Task: write a meeting follow-up e-mail."))!;
    expect(call.text).toContain('<data source="meeting">');
    expect(call.text).not.toContain("FR76");
    expect(call.text).toMatch(/\[IBAN_1\]/);
    expect(draft!.body).toContain(IBAN);
    expect(Number((await sql<{ n: string }>("select count(*) as n from public.usage_events where user_id = $1 and feature = 'meeting'", [nathalie.id]))[0].n)).toBe(usageBefore + 1);
    // Hers only: Olivier, the creator, does not see Nathalie's draft.
    expect((await nathalie.client.from("meeting_outputs").select("kind").eq("meeting_id", first)).data).toEqual([{ kind: "follow_up" }]);
    as(olivier);
    expect((await olivier.client.from("meeting_outputs").select("kind").eq("meeting_id", first).eq("user_id", nathalie.id)).data ?? []).toEqual([]);
    // Her edits are kept as hers.
    as(nathalie);
    expect(await intelligence.saveFollowUpAction({ meetingId: first, subject: "Merci", body: "Corps modifié." })).toEqual({ ok: true });
    const detail = await queries.getMeeting(ctxOf(nathalie), first);
    expect(detail?.outputs.followUp).toMatchObject({ subject: "Merci", body: "Corps modifié.", edited: true, simulated: true });
  });

  it("prepares the next meeting with Meeting Prep's instructions and the actions' state", async () => {
    state.calls = [];
    as(olivier);
    const made = await intelligence.makeNextBriefAction({ meetingId: first });
    expect(made.ok).toBe(true);
    const call = state.calls.find((c) => c.system.startsWith("Task: prepare the next meeting."))!;
    expect(call.system).toContain("Prepare a one-page brief for a meeting with the client in the form.");
    expect(call.text).toMatch(/- \[open\] /);
    expect(made.ok && made.data.agenda.length).toBeGreaterThan(0);
  });

  it("compares meetings the person may read, and refuses — before any model call — one they may not", async () => {
    state.calls = [];
    as(olivier);
    const compared = await intelligence.compareMeetingsAction({ meetingId: second, others: [first] });
    expect(compared.ok).toBe(true);
    const call = state.calls.find((c) => c.system.startsWith("Task: compare meetings."))!;
    expect(call.text.indexOf("Meeting: Point 1")).toBeLessThan(call.text.indexOf("Meeting: Point 2"));
    expect(compared.ok && compared.data.decisions.added.join(" ")).toContain("stagiaire");
    const detail = await queries.getMeeting(ctxOf(olivier), second);
    expect(detail?.outputs.comparison?.meetings.map((m) => m.title)).toEqual(["Point 1", "Point 2"]);
    // Claire's private meeting: nothing is read, nothing is sent.
    state.calls = [];
    expect(await intelligence.compareMeetingsAction({ meetingId: second, others: [hidden] })).toEqual({ ok: false, error: "no_report" });
    as(nathalie);
    expect(await intelligence.makeFollowUpAction({ meetingId: second })).toEqual({ ok: false, error: "no_report" });
    expect(await intelligence.makeNextBriefAction({ meetingId: hidden })).toEqual({ ok: false, error: "no_report" });
    expect(state.calls).toEqual([]);
    // Storing an output about a meeting one may not read is refused in SQL too.
    expect((await nathalie.client.rpc("save_meeting_output", { p_kind: "comparison", p_meetings: [first, hidden], p_content: { summary: "x" } })).error?.message).toBe("not_found");
  });

  it("closes an output once its author may no longer read a meeting it was made from, and deletes comparisons with a deleted meeting", async () => {
    as(olivier);
    expect((await actions.shareMeetingAction({ meetingId: first, userIds: [] })).ok).toBe(true);
    expect((await nathalie.client.from("meeting_outputs").select("kind").eq("meeting_id", first)).data ?? []).toEqual([]);
    // Our team sees no output.
    expect((await platform.client.from("meeting_outputs").select("id")).data ?? []).toEqual([]);
    expect((await actions.deleteMeetingAction({ meetingId: first })).ok).toBe(true);
    expect(await sql("select 1 from public.meeting_outputs where $1 = any (meeting_ids)", [first])).toEqual([]);
  });
});

describe("Envoyer: a confirmation card through the person's own mailbox", () => {
  let meeting: string;
  let connection: string;

  beforeAll(async () => {
    meeting = await importedMeeting(olivier, "Suivi client", LINES);
    // Olivier connects the simulated plugin provider (test mode) with its mailbox.
    as(olivier);
    const start = await connect(new Request("https://app.test/api/integrations/simulated/connect?scope=personal&apps=sim_mail"), { params: Promise.resolve({ provider: "simulated" }) } as never);
    const back = await callback(new Request(new URL(start.headers.get("location")!).toString()), { params: Promise.resolve({ provider: "simulated" }) } as never);
    expect(new URL(back.headers.get("location")!).search).toBe("?connected=simulated");
    [{ id: connection }] = await sql<{ id: string }>("select id from public.integration_connections where company_id = $1 and owner_id = $2 and status = 'active'", [company, olivier.id]);
  });

  it("offers the person's own mailbox only, stores exactly what will be sent, and sends nothing before they confirm", async () => {
    as(olivier);
    const offers = await meetingWriteOffers(olivier.client as never, ctxOf(olivier));
    expect(offers.map((o) => o.capability)).toEqual(["sim_mail.send"]);
    as(nathalie);
    expect(await meetingWriteOffers(nathalie.client as never, ctxOf(nathalie))).toEqual([]);
    as(olivier);
    const outbox = simulatedActivity().outbox.length;
    const proposed = await intelligence.proposeFollowUpSendAction({ meetingId: meeting, connectionId: connection, capability: "sim_mail.send", to: ["client@example.com"], subject: "Suivi", body: `Virement sur ${IBAN}.` });
    expect(proposed.ok).toBe(true);
    const card = proposed.ok ? proposed.data : null;
    expect(card).toMatchObject({ status: "pending", capability: "sim_mail.send", messageId: null });
    expect(card!.fields.find((f) => f.key === "body")?.spans.length).toBeGreaterThan(0);
    expect(simulatedActivity().outbox.length).toBe(outbox);
    // The card hangs on the meeting, is Olivier's only, and is shown on his page.
    const [row] = await sql<{ meeting_id: string; conversation_id: string | null; message_id: string | null }>("select meeting_id, conversation_id, message_id from public.chat_plugin_actions where id = $1", [card!.id]);
    expect(row).toEqual({ meeting_id: meeting, conversation_id: null, message_id: null });
    expect((await queries.getMeeting(ctxOf(olivier), meeting))?.cards.map((c) => c.id)).toEqual([card!.id]);
    for (const user of [owner, nathalie, platform]) expect((await user.client.from("chat_plugin_actions").select("id").eq("id", card!.id)).data ?? []).toEqual([]);
    // A capability the meeting does not offer, another person's connection, a bad address: refused.
    expect((await intelligence.proposeFollowUpSendAction({ meetingId: meeting, connectionId: connection, capability: "sim_chat.post", to: ["a@example.com"], subject: "x", body: "y" })).ok).toBe(false);
    expect((await intelligence.proposeFollowUpSendAction({ meetingId: meeting, connectionId: connection, capability: "sim_mail.send", to: ["pas une adresse"], subject: "x", body: "y" })).ok).toBe(false);
    as(nathalie);
    expect(await intelligence.proposeFollowUpSendAction({ meetingId: meeting, connectionId: connection, capability: "sim_mail.send", to: ["a@example.com"], subject: "x", body: "y" })).toEqual({ ok: false, error: "not_found" });
    // Confirmed once by Olivier: sent once.
    as(olivier);
    const confirmed = await decidePluginActionAction({ actionId: card!.id, decision: "confirm" });
    expect(confirmed.ok && confirmed.data?.action.status).toBe("done");
    expect(simulatedActivity().outbox.length).toBe(outbox + 1);
    expect((await decidePluginActionAction({ actionId: card!.id, decision: "confirm" })).ok && simulatedActivity().outbox.length).toBe(outbox + 1);
    const [log] = await sql<{ metadata: Record<string, unknown> }>("select metadata from public.audit_log where company_id = $1 and action = 'integration.proposed' and actor_id = $2 order by id desc limit 1", [company, olivier.id]);
    expect(log.metadata).toEqual({ provider: "simulated", capability: "sim_mail.send", from: "meeting" });
  });
});

describe("workflows: « Une réunion est terminée »", () => {
  it("starts the creator's active workflows with the report, once per meeting, and nobody else's", async () => {
    const graph = {
      nodes: [
        { id: "t", type: "trigger.meeting", position: { x: 0, y: 0 }, config: { meeting_type: "meeting_any" } },
        { id: "s", type: "logic.transform", position: { x: 0, y: 120 }, config: { template: "Résumé : {{trigger.summary}}" } },
      ],
      edges: [{ id: "e", source: "t", target: "s", handle: "out" }],
    };
    const admin = serviceClient();
    const flows: string[] = [];
    for (const user of [olivier, nathalie]) {
      const { data: wf } = await admin.from("workflows").insert({ company_id: company, owner_id: user.id, name: "Après réunion", status: "active" }).select("id").single();
      const { data: version } = await admin.from("workflow_versions").insert({ workflow_id: wf!.id, company_id: company, version: 1, graph, created_by: user.id }).select("id").single();
      await admin.from("workflows").update({ active_version_id: version!.id }).eq("id", wf!.id);
      flows.push(wf!.id);
    }
    const meeting = await importedMeeting(olivier, "Avec workflow", LINES);
    const runs = await sql<{ workflow_id: string; trigger: string; status: string; input: Record<string, string> }>("select workflow_id, trigger, status, input from public.workflow_runs where idempotency_key = $1", [`meeting:${meeting}`]);
    expect(runs.map((r) => r.workflow_id)).toEqual([flows[0]]);
    expect(runs[0]).toMatchObject({ trigger: "meeting", status: "succeeded" });
    expect(runs[0].input.summary).toContain("[TEST]");
    expect(runs[0].input.link).toBe(`https://app.test/meetings/${meeting}`);
    // The report as text, never the transcript.
    expect(Object.keys(runs[0].input).sort()).toEqual(["actions", "client", "date", "decisions", "link", "meeting_id", "project", "questions", "summary", "title", "type"]);
    const [step] = await sql<{ output: { text: string } }>("select output from public.workflow_run_steps where node_id = 's' and run_id = (select id from public.workflow_runs where idempotency_key = $1)", [`meeting:${meeting}`]);
    expect(step.output.text).toBe(`Résumé : ${runs[0].input.summary}`);
    // Written again (another kind): no second run.
    as(olivier);
    expect((await intelligence.setMeetingTypeAction({ meetingId: meeting, type: "client" })).ok).toBe(true);
    await settle();
    expect((await sql("select 1 from public.workflow_runs where idempotency_key = $1", [`meeting:${meeting}`])).length).toBe(1);
    for (const id of flows) await admin.from("workflows").update({ status: "paused" }).eq("id", id);
  }, 60_000);
});

describe("access audit", () => {
  it("logs a colleague opening the meeting, once an hour, with ids only; never its creator", async () => {
    const meeting = await importedMeeting(olivier, "Audit", LINES);
    as(olivier);
    expect((await actions.shareMeetingAction({ meetingId: meeting, userIds: [nathalie.id] })).ok).toBe(true);
    await queries.logMeetingView(meeting);
    as(nathalie);
    await queries.logMeetingView(meeting);
    await queries.logMeetingView(meeting);
    as(bob);
    await queries.logMeetingView(meeting);
    const logs = await sql<{ actor_id: string; metadata: Record<string, unknown> }>("select actor_id, metadata from public.audit_log where action = 'meeting.viewed' and target_id = $1", [meeting]);
    expect(logs).toEqual([{ actor_id: nathalie.id, metadata: { linked: false } }]);
  });
});

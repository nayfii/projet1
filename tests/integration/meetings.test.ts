import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { formRequest } from "../helpers/http";
import { addMember, createClientRecord, createCompany, createUser, makePlatformAdmin, serviceClient, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";
import type { ChatStreamEvent } from "@/modules/conversations/stream-events";

/**
 * Cendr Meeting, step A (Mission 24, docs/MEETINGS.md), against the real local database with real
 * users, RLS and storage, and the simulated AI provider (every model call recorded):
 * - a 60-minute recording sent in parts through a network that drops requests and answers arrives
 *   whole, once, in order, and is transcribed part by part, then summarised (scenario F);
 * - the report is written from a transcript masked by Hide: placeholders to the model, real values in
 *   the report;
 * - an imported transcript (subtitles, text, Word) goes the same way;
 * - rights: private to its creator, shared, linked to an open or a restricted client; another member,
 *   another company and our team (platform admin) read nothing; only the creator acts on it;
 * - the chat answers about the meeting from its transcript and cites the passage (Source Proof), only
 *   while everyone in the conversation may read it;
 * - deletion removes audio, transcript, report and the quotes; our clock picks up interrupted work and
 *   files left behind; without a transcription key nothing fake is shown as real.
 */

vi.stubEnv("AI_FAKE_PROVIDER", "true");
vi.stubEnv("CRON_SECRET", "test-cron-secret");
const state = vi.hoisted(() => ({
  member: null as null | Record<string, unknown>,
  client: null as unknown,
  after: [] as Promise<unknown>[],
  /** The server stops before its deferred work runs (a crash, a deploy). */
  dropAfter: false,
  calls: [] as { system: string; text: string }[],
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => void (state.dropAfter || state.after.push(Promise.resolve().then(task))),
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
const { GET: getStatus } = await import("@/app/api/meetings/[id]/route");
const { GET: cron } = await import("@/app/api/cron/workflows/route");
const actions = await import("@/modules/meetings/server/actions");
const { UploadQueue } = await import("@/modules/meetings/upload-queue");
const { runMeetingJobs } = await import("@/modules/meetings/server/jobs");
const { prepareChatTurn } = await import("@/modules/conversations/server/chat-service");
const { getConversation } = await import("@/modules/conversations/server/queries");

let owner: TestUser, olivier: TestUser, nathalie: TestUser, outsider: TestUser, platform: TestUser;
let company: string, otherCompany: string, restricted: string, open: string;

const ctxOf = (user: TestUser, companyId = company, role = "member") =>
  ({ user: { id: user.id, email: user.email }, active: { companyId, companyName: "Meeting Co", role, adminScopes: [] }, profile: { fullName: user.email } }) as unknown as MemberContext;
function as(user: TestUser, companyId = company, role = "member") {
  state.member = ctxOf(user, companyId, role) as unknown as Record<string, unknown>;
  state.client = user.client;
}
const settle = async () => {
  while (state.after.length) await Promise.all(state.after.splice(0));
};
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const webm = (seq: number): Uint8Array<ArrayBuffer> => new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...Array.from({ length: 1024 }, (_, i) => (i * 31 + seq) % 251)]);
function partRequest(meetingId: string, seq: number, durationMs = 60_000) {
  const form = new FormData();
  form.append("seq", String(seq));
  form.append("durationMs", String(durationMs));
  form.append("audio", new Blob([webm(seq)], { type: "audio/webm" }), `part-${seq}.webm`);
  return formRequest(`http://localhost/api/meetings/${meetingId}/parts`, form);
}
const meetingRow = async (id: string) =>
  (await sql<{ status: string; error_code: string | null; duration_ms: number; simulated: boolean; report: Record<string, unknown> | null }>("select status, error_code, duration_ms, simulated, report from public.meetings where id = $1", [id]))[0];
async function newMeeting(user: TestUser, source: "recording" | "transcript" | "audio" = "recording", title = "Point projet") {
  as(user);
  const created = await actions.createMeetingAction({ source, title });
  if (!created.ok || !created.data) throw new Error(`create failed: ${JSON.stringify(created)}`);
  return created.data.id;
}
async function importTranscript(user: TestUser, name: string, text: string | Uint8Array<ArrayBuffer>, title = "Import") {
  const id = await newMeeting(user, "transcript", title);
  const form = new FormData();
  form.append("file", new Blob([text]), name);
  const response = await postImport(await formRequest(`http://localhost/api/meetings/${id}/import`, form), params(id));
  return { id, response };
}
/** Runs one chat turn to its end; returns its events. */
async function turn(user: TestUser, conversationId: string, content: string): Promise<ChatStreamEvent[]> {
  as(user);
  const prepared = await prepareChatTurn(ctxOf(user), { conversationId, message: { content, attachmentIds: [] }, hide: { modes: [], blur: [], unblur: [] } });
  if (!prepared.ok) throw new Error(`refused: ${prepared.error}`);
  const events: ChatStreamEvent[] = [];
  for await (const event of prepared.run()) events.push(event);
  return events;
}

beforeAll(async () => {
  [owner, olivier, nathalie, outsider, platform] = await Promise.all([
    createUser("meet-owner", "Claire Martin"),
    createUser("meet-olivier", "Olivier Durand"),
    createUser("meet-nathalie", "Nathalie Petit"),
    createUser("meet-outsider", "Bob Autre"),
    createUser("meet-platform", "Platform"),
  ]);
  await makePlatformAdmin(platform);
  company = await createCompany(owner, "Meeting Co");
  otherCompany = await createCompany(outsider, "Other Co");
  await addMember(owner, company, olivier);
  await addMember(owner, company, nathalie);
  restricted = await createClientRecord(owner, company, "Atlas Conseil", "restricted");
  open = await createClientRecord(owner, company, "Boréal", "open");
  const assign = await owner.client.from("client_assignments").insert({ client_id: restricted, company_id: company, user_id: olivier.id });
  if (assign.error) throw assign.error;
});

beforeEach(() => {
  state.calls = [];
});

describe("a 60-minute recording through a network that drops (scenario F)", () => {
  let meeting: string;

  it("arrives whole, once and in order, though requests and their answers are lost on the way", async () => {
    meeting = await newMeeting(olivier, "recording", "Revue mensuelle");
    as(olivier);
    const PARTS = 60;
    const stored = new Map<number, { seq: number; durationMs: number; blob: Blob }>();
    for (let seq = 0; seq < PARTS; seq++) stored.set(seq, { seq, durationMs: 60_000, blob: new Blob([webm(seq)], { type: "audio/webm" }) });
    const tries = new Map<number, number>();
    let offline = 10;
    // The network: one request in seven never reaches us, one in five arrives but its answer is lost,
    // and the network is down for the first ten tries of the twentieth part.
    const queue = new UploadQueue(
      {
        pending: async () => [...stored.values()],
        remove: async (seq) => void stored.delete(seq),
      },
      async (part) => {
        const n = (tries.get(part.seq) ?? 0) + 1;
        tries.set(part.seq, n);
        if (part.seq === 20 && offline-- > 0) throw new TypeError("Failed to fetch");
        if (part.seq % 7 === 3 && n === 1) throw new TypeError("Failed to fetch");
        const response = await postPart(await partRequest(meeting, part.seq), params(meeting));
        if (part.seq % 5 === 1 && n === 1) throw new TypeError("network connection was lost");
        if (response.ok) return { ok: true };
        return response.status >= 500 ? { ok: false, retry: true } : { ok: false, retry: false, code: String(response.status) };
      },
      { sleep: () => new Promise((resolve) => setTimeout(resolve, 2)) },
    );
    await queue.idle();
    expect(stored.size).toBe(0);
    expect(queue.state.refused).toBe(0);
    // Every part once, in order, with its file; the duration is the sum of the parts.
    const parts = await sql<{ seq: number }>("select seq from public.meeting_parts where meeting_id = $1 order by seq", [meeting]);
    expect(parts.map((p) => p.seq)).toEqual([...Array(PARTS).keys()]);
    const [{ files }] = await sql<{ files: string }>("select count(*) as files from storage.objects where bucket_id = 'meeting-media' and name like $1", [`${meeting}/parts/%`]);
    expect(Number(files)).toBe(PARTS);
    expect((await meetingRow(meeting)).duration_ms).toBe(PARTS * 60_000);
    // A part sent again is acknowledged as already there.
    const again = await (await postPart(await partRequest(meeting, 7), params(meeting))).json();
    expect(again).toMatchObject({ ok: true, duplicate: true });
    await settle();
  }, 180_000);

  it("is transcribed while it records, then ended, summarised with the Meeting Minutes app's instructions, and marked simulated", async () => {
    as(olivier);
    const finished = await postFinish(new Request(`http://localhost/api/meetings/${meeting}/finish`, { method: "POST" }), params(meeting));
    expect(finished.status).toBe(200);
    await settle();
    // Each pass stops before its deadline; the next ones go on (as `after()` and the clock do).
    for (let pass = 0; pass < 10 && (await meetingRow(meeting)).status !== "ready"; pass++) await runMeetingJobs({ meetingId: meeting });
    const row = await meetingRow(meeting);
    expect(row.status).toBe("ready");
    expect(row.simulated).toBe(true);
    const segments = await sql<{ part_seq: number; content: string }>("select part_seq, content from public.meeting_segments where meeting_id = $1 order by part_seq, idx", [meeting]);
    expect(new Set(segments.map((s) => s.part_seq)).size).toBe(60);
    segments.forEach((s) => expect(s.content).toContain(`(partie ${s.part_seq + 1})`));
    const report = row.report as { summary: string; decisions: string[]; actions: { action: string; owner: string | null }[]; questions: string[] };
    expect(report.summary).toContain("[TEST]");
    expect(report.decisions.join(" ")).toContain("décidé");
    expect(report.actions.length).toBeGreaterThan(0);
    expect(report.questions.length).toBeGreaterThan(0);
    // The report's model got the app's own instructions and the transcript as data.
    const call = state.calls.find((c) => c.system.startsWith("Task: write meeting minutes."));
    expect(call?.system).toContain("Write the minutes of the meeting from the notes or transcript provided.");
    expect(call?.text).toContain('<data source="meeting">');
    // Usage: one row per part transcribed and one for the report, as "meeting", without any content.
    const usage = await sql<{ n: string; content: string }>("select count(*) as n, string_agg(row_to_json(u)::text, ' ') as content from public.usage_events u where company_id = $1 and feature = 'meeting'", [company]);
    expect(Number(usage[0].n)).toBeGreaterThanOrEqual(61);
    expect(usage[0].content).not.toContain("partie");
  }, 120_000);

  it("shows its creator where the work is (and nothing to others)", async () => {
    as(olivier);
    const mine = await (await getStatus(new Request("http://localhost"), params(meeting))).json();
    expect(mine).toMatchObject({ status: "ready", mine: true, parts: { received: 60, transcribed: 60 } });
    as(nathalie);
    expect((await getStatus(new Request("http://localhost"), params(meeting))).status).toBe(404);
  });
});

describe("the report is written from a transcript masked by Hide", () => {
  it("sends placeholders to the model and puts the real values back in the report", async () => {
    const vtt = [
      "WEBVTT",
      "",
      "00:00:01.000 --> 00:00:04.000",
      "Bonjour, on fait le point avec Atlas Conseil.",
      "",
      "00:00:05.000 --> 00:00:09.500",
      "Nous avons décidé de payer Atlas Conseil sur FR76 3000 6000 0112 3456 7890 189.",
      "",
      "00:00:10.000 --> 00:00:12.000",
      "Faut-il prévenir la direction ?",
    ].join("\n");
    const { id, response } = await importTranscript(olivier, "point.vtt", vtt, "Point Atlas");
    expect(response.status).toBe(200);
    await settle();
    const row = await meetingRow(id);
    expect(row.status).toBe("ready");
    const call = state.calls.find((c) => c.system.startsWith("Task: write meeting minutes."))!;
    expect(call.text).not.toContain("FR76");
    expect(call.text).not.toContain("Atlas Conseil");
    expect(call.text).toMatch(/\[IBAN_1\]/);
    const decisions = (row.report as { decisions: string[] }).decisions.join(" ");
    expect(decisions).toContain("FR76 3000 6000 0112 3456 7890 189");
    expect(decisions).toContain("Atlas Conseil");
    // Subtitles keep their times.
    const [first] = await sql<{ start_ms: number; approximate: boolean }>("select start_ms, approximate from public.meeting_segments where meeting_id = $1 order by idx limit 1", [id]);
    expect(first).toEqual({ start_ms: 1000, approximate: false });
  });

  it("imports text, SubRip and Word transcripts, and refuses an empty or unknown file", async () => {
    const srt = "1\n00:00:01,000 --> 00:00:03,000\nPremière phrase.\n\n2\n00:01:00,000 --> 00:01:02,500\nNous avons décidé d'avancer.\n";
    expect((await importTranscript(olivier, "notes.srt", srt)).response.status).toBe(200);
    expect((await importTranscript(olivier, "notes.txt", "Jean : bonjour.\nMarie : Action : Marie envoie le devis lundi.\n")).response.status).toBe(200);
    const { Document, Packer, Paragraph } = await import("docx");
    const word = new Uint8Array(await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph("Nous avons décidé de signer le contrat.")] }] })));
    const fromWord = await importTranscript(olivier, "notes.docx", word);
    expect(fromWord.response.status).toBe(200);
    expect((await sql<{ content: string }>("select content from public.meeting_segments where meeting_id = $1", [fromWord.id]))[0].content).toContain("signer le contrat");
    expect((await importTranscript(olivier, "vide.txt", "   \n")).response.status).toBe(422);
    expect((await importTranscript(olivier, "photo.png", "x")).response.status).toBe(415);
    await settle();
  });
});

describe("rights", () => {
  let meeting: string;
  const canRead = async (user: TestUser) => {
    const [m, s] = await Promise.all([user.client.from("meetings").select("id").eq("id", meeting), user.client.from("meeting_segments").select("id").eq("meeting_id", meeting)]);
    return (m.data?.length ?? 0) > 0 && (s.data?.length ?? 0) > 0;
  };

  beforeAll(async () => {
    const imported = await importTranscript(olivier, "atlas.txt", "Nous avons décidé de relancer le devis.\nQui prépare la suite ?", "Point confidentiel");
    meeting = imported.id;
    await settle();
  });

  it("is private to its creator: not the Owner, not a colleague, not another company", async () => {
    expect(await canRead(olivier)).toBe(true);
    for (const other of [owner, nathalie, outsider]) expect(await canRead(other)).toBe(false);
    // The parts and the audio are the creator's alone, whatever else happens.
    expect((await nathalie.client.from("meeting_parts").select("id").eq("meeting_id", meeting)).data).toEqual([]);
  });

  it("is read by colleagues it is shared with, and only the creator acts on it", async () => {
    as(olivier);
    expect((await actions.shareMeetingAction({ meetingId: meeting, userIds: [nathalie.id] })).ok).toBe(true);
    expect(await canRead(nathalie)).toBe(true);
    expect(await canRead(owner)).toBe(false);
    as(nathalie);
    for (const attempt of [
      actions.renameMeetingAction({ meetingId: meeting, title: "piraté" }),
      actions.linkMeetingAction({ meetingId: meeting, clientId: open, projectId: null }),
      actions.shareMeetingAction({ meetingId: meeting, userIds: [owner.id] }),
      actions.deleteMeetingAction({ meetingId: meeting }),
      actions.retryMeetingAction({ meetingId: meeting }),
    ]) {
      expect((await attempt).ok).toBe(false);
    }
    expect((await nathalie.client.rpc("finish_meeting", { p_meeting: meeting })).error).not.toBeNull();
    expect((await sql("select 1 from public.meetings where id = $1 and title = 'Point confidentiel'", [meeting])).length).toBe(1);
    // A colleague cannot put a file in the meeting's folder either.
    const upload = await nathalie.client.storage.from("meeting-media").upload(`${meeting}/parts/99999.webm`, webm(1), { contentType: "audio/webm" });
    expect(upload.error).not.toBeNull();
  });

  it("follows the linked client: everyone for an open client; only those assigned for a restricted one, the shared colleague included", async () => {
    as(olivier);
    expect((await actions.linkMeetingAction({ meetingId: meeting, clientId: open, projectId: null })).ok).toBe(true);
    expect(await canRead(owner)).toBe(true);
    expect(await canRead(nathalie)).toBe(true);
    expect(await canRead(outsider)).toBe(false);
    expect((await actions.linkMeetingAction({ meetingId: meeting, clientId: restricted, projectId: null })).ok).toBe(true);
    expect(await canRead(olivier)).toBe(true);
    expect(await canRead(owner)).toBe(true);
    // Nathalie has no access to the restricted client: sharing does not bypass it.
    expect(await canRead(nathalie)).toBe(false);
    // Linking to a client one cannot open is refused.
    as(nathalie);
    const hers = await newMeeting(nathalie, "recording", "La sienne");
    as(nathalie);
    expect((await actions.linkMeetingAction({ meetingId: hers, clientId: restricted, projectId: null })).ok).toBe(false);
  });

  it("gives our team nothing: no meeting, transcript, part, share, quote or audio, even with two-step sign-in", async () => {
    for (const table of ["meetings", "meeting_segments", "meeting_parts", "meeting_shares"] as const) {
      expect((await platform.client.from(table).select("*").limit(5)).data ?? []).toEqual([]);
    }
    expect((await platform.client.from("message_sources").select("id").not("meeting_id", "is", null)).data ?? []).toEqual([]);
    expect((await platform.client.storage.from("meeting-media").list(meeting)).data ?? []).toEqual([]);
    expect((await platform.client.rpc("match_meeting_segments", { p_meeting: meeting, p_keywords: "devis", p_limit: 5 })).data ?? []).toEqual([]);
    // A conversation cannot be tied to a meeting one may not read.
    const tied = await outsider.client.from("conversations").insert({ company_id: otherCompany, meeting_id: meeting }).select("id");
    expect(tied.error).not.toBeNull();
  });
});

describe("questions about a meeting in the chat", () => {
  let meeting: string;
  let conversation: string;

  beforeAll(async () => {
    const imported = await importTranscript(olivier, "budget.txt", "Le budget de la campagne est fixé à 18 000 euros.\nNous avons décidé de lancer en mars.", "Comité budget");
    meeting = imported.id;
    await settle();
  });

  it("answers from the transcript and cites the passage, which opens the meeting", async () => {
    as(olivier);
    const asked = await actions.askAboutMeetingAction({ meetingId: meeting });
    expect(asked.ok).toBe(true);
    conversation = asked.ok ? asked.data!.conversationId : "";
    // The same conversation again for the next question.
    expect(await actions.askAboutMeetingAction({ meetingId: meeting })).toEqual(asked);
    const events = await turn(olivier, conversation, "Quel est le budget de la campagne ?");
    expect(events.some((e) => e.type === "done")).toBe(true);
    const call = state.calls.at(-1)!;
    expect(call.text).toMatch(/\[S1\] Meeting "Comité budget" · transcript/);
    expect(call.text).toContain("18 000 euros");
    const [source] = await sql<{ source_type: string; meeting_id: string; meeting_segment_id: string; space_id: string | null }>(
      "select source_type, meeting_id, meeting_segment_id, space_id from public.message_sources where conversation_id = $1",
      [conversation],
    );
    expect(source).toMatchObject({ source_type: "meeting_segment", meeting_id: meeting, space_id: null });
    as(olivier);
    const page = await getConversation(conversation);
    const proof = page!.messages.flatMap((m) => m.sources ?? []).find((s) => s.sourceType === "meeting_segment");
    expect(proof?.meeting).toMatchObject({ id: meeting, segmentId: source.meeting_segment_id });
  });

  it("gives each passage with its speaker once one is known (step B), so who said it can be answered", async () => {
    as(olivier);
    const [segment] = await sql<{ id: string }>("select id from public.meeting_segments where meeting_id = $1 order by idx limit 1", [meeting]);
    expect((await olivier.client.rpc("set_meeting_speaker", { p_meeting: meeting, p_segments: [segment.id], p_speaker: "Claire Martin" })).error).toBeNull();
    await turn(olivier, conversation, "Qui a parlé du budget ?");
    expect(state.calls.at(-1)!.text).toContain("Claire Martin: Le budget de la campagne est fixé à 18 000 euros.");
  });

  it("leaves the meeting out once someone in the conversation may not read it", async () => {
    as(olivier);
    const { error } = await olivier.client.rpc("add_conversation_participants", { p_conversation: conversation, p_users: [nathalie.id] });
    expect(error).toBeNull();
    const events = await turn(olivier, conversation, "@AI et la date de lancement ?");
    expect(events.some((e) => e.type === "done")).toBe(true);
    const call = state.calls.at(-1)!;
    expect(call.text).not.toContain("18 000 euros");
    expect(call.text).not.toContain('Meeting "Comité budget"');
  });
});

describe("deletion, the clock and honest status", () => {
  it("removes the audio, transcript, report and quotes; the conversation stays, its quote shown as removed", async () => {
    const imported = await importTranscript(olivier, "a-supprimer.txt", "Le chiffre secret est 4242.\nNous avons décidé de garder le secret.", "À supprimer");
    const meeting = imported.id;
    await settle();
    as(olivier);
    const asked = await actions.askAboutMeetingAction({ meetingId: meeting });
    const conversation = asked.ok ? asked.data!.conversationId : "";
    await turn(olivier, conversation, "Quel est le chiffre secret ?");
    // An audio part too, to see its file go.
    const recorded = await newMeeting(olivier, "recording", "Audio à supprimer");
    as(olivier);
    expect((await postPart(await partRequest(recorded, 0), params(recorded))).status).toBe(200);
    await settle();

    as(olivier);
    expect((await actions.deleteMeetingAction({ meetingId: meeting })).ok).toBe(true);
    expect((await actions.deleteMeetingAction({ meetingId: recorded })).ok).toBe(true);
    for (const id of [meeting, recorded]) {
      for (const table of ["meetings", "meeting_parts", "meeting_segments", "meeting_shares"]) {
        expect(await sql(`select 1 from public.${table} where ${table === "meetings" ? "id" : "meeting_id"} = $1`, [id])).toEqual([]);
      }
      expect(await sql("select name from storage.objects where bucket_id = 'meeting-media' and name like $1", [`${id}/%`])).toEqual([]);
    }
    const [quote] = await sql<{ title: string; excerpt: string; removed_at: string | null }>("select title, excerpt, removed_at from public.message_sources where conversation_id = $1", [conversation]);
    expect(quote).toMatchObject({ title: "", excerpt: "" });
    expect(quote.removed_at).not.toBeNull();
    as(olivier);
    const page = await getConversation(conversation);
    expect(page).not.toBeNull();
    expect(page!.messages.flatMap((m) => m.sources ?? []).every((s) => s.removed)).toBe(true);
    const [logged] = await sql<{ metadata: Record<string, unknown> }>("select metadata from public.audit_log where action = 'meeting.deleted' and target_id = $1", [meeting]);
    expect(JSON.stringify(logged.metadata)).not.toContain("secret");
  });

  it("our clock picks up a meeting whose work was interrupted, and removes files left without a meeting", async () => {
    const meeting = await newMeeting(olivier, "recording", "Interrompue");
    as(olivier);
    // The server stops before its after() runs: the part is stored, nobody transcribes it.
    state.dropAfter = true;
    try {
      expect((await postPart(await partRequest(meeting, 0), params(meeting))).status).toBe(200);
      expect((await postFinish(new Request("http://localhost"), params(meeting))).status).toBe(200);
    } finally {
      state.dropAfter = false;
    }
    expect((await meetingRow(meeting)).status).toBe("transcribing");
    // A file left behind by a failed removal (its meeting is gone).
    const orphan = `${crypto.randomUUID()}/parts/00000.webm`;
    expect((await serviceClient().storage.from("meeting-media").upload(orphan, webm(9), { contentType: "audio/webm" })).error).toBeNull();
    await sql("update storage.objects set created_at = now() - interval '2 hours' where bucket_id = 'meeting-media' and name = $1", [orphan]);

    const response = await cron(new Request("http://localhost/api/cron/workflows", { headers: { authorization: "Bearer test-cron-secret" } }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { meetings: { meetings: number }; lifecycle: { meetingFiles: number } };
    expect(body.meetings.meetings).toBeGreaterThanOrEqual(1);
    expect(body.lifecycle.meetingFiles).toBeGreaterThanOrEqual(1);
    expect((await meetingRow(meeting)).status).toBe("ready");
    expect(await sql("select 1 from storage.objects where bucket_id = 'meeting-media' and name = $1", [orphan])).toEqual([]);
  });

  it("without a transcription key nothing is made up: the meeting says what is missing, and a retry works once it is set", async () => {
    const meeting = await newMeeting(olivier, "recording", "Sans clé");
    as(olivier);
    vi.stubEnv("AI_FAKE_PROVIDER", "false");
    vi.stubEnv("OPENAI_API_KEY", "");
    try {
      expect((await postPart(await partRequest(meeting, 0), params(meeting))).status).toBe(200);
      await settle();
      expect((await postFinish(new Request("http://localhost"), params(meeting))).status).toBe(200);
      await settle();
      const row = await meetingRow(meeting);
      expect(row).toMatchObject({ status: "failed", error_code: "not_configured", simulated: false, report: null });
      expect(await sql("select 1 from public.meeting_segments where meeting_id = $1", [meeting])).toEqual([]);
    } finally {
      vi.stubEnv("AI_FAKE_PROVIDER", "true");
    }
    as(olivier);
    expect((await actions.retryMeetingAction({ meetingId: meeting })).ok).toBe(true);
    await settle();
    expect((await meetingRow(meeting)).status).toBe("ready");
  });
});

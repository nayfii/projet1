import { writeFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { addMember, createClientRecord, createCompany, createUser, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";
import type { ChatRequest } from "@/modules/providers/types";
import { artifactsIn } from "@/modules/artifacts/parse";

/**
 * Missions 09–10 measurement (docs/PERFORMANCE_BASELINE.md "Tokens and prompt caching"): a fixed set of chat
 * turns through the real turn (database, RLS, memory, Who Can Help) with the simulated provider, recording for
 * every answer what the model was sent. Run on demand only (`MEASURE_TOKENS=1`), before and after a change:
 *
 *   MEASURE_TOKENS=1 MEASURE_OUT=/tmp/tokens.json npx vitest run --project integration tests/integration/token-measure.test.ts
 *
 * Numbers per answer: input tokens (estimated like the simulated provider: 3.5 characters a token), output
 * tokens, the server-side time to the first character (`stages.first_token`), and two SIMULATED prompt caches,
 * since the simulated provider has none: "automatic" (OpenAI / Gemini: the longest prefix already sent in the
 * same conversation — and, "any", in any earlier request of the company, as providers cache per account —, from
 * 1,024 tokens, in steps of 128) and "breakpoints" (Anthropic: a prefix that ends at a cache mark of an earlier
 * request). They show how cache-friendly the prompt's ORDER is, not what a provider
 * will bill; real cached counts come from the providers (`usage_events.cached_input_tokens`).
 */

const enabled = process.env.MEASURE_TOKENS === "1";
/** `MEASURE_SCENARIOS=new,30`: only these scenarios (to alternate quick runs before / after a change). */
const wanted = (scenario: string) => !process.env.MEASURE_SCENARIOS || process.env.MEASURE_SCENARIOS.split(",").includes(scenario);

vi.stubEnv("AI_FAKE_PROVIDER", "true");
const state = vi.hoisted(() => ({
  member: null as null | Record<string, unknown>,
  client: null as unknown,
  requests: [] as { system: string; request: unknown }[],
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));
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
          state.requests.push({ system: request.system, request });
          return provider.stream(request, signal);
        },
      };
    },
  };
});

const { prepareChatTurn } = await import("@/modules/conversations/server/chat-service");
const { indexEntry } = await import("@/modules/memory/server/indexer");

type Sample = {
  scenario: string;
  turn: number;
  input: number;
  output: number;
  /** Automatic prefix cache, earlier requests of the same conversation. */
  cachedAuto: number;
  /** Automatic prefix cache, any earlier request of the same company (providers cache per account, not per conversation). */
  cachedAutoAny: number;
  cachedBreakpoints: number;
  firstTokenMs: number | null;
  stageMs: Record<string, number> | null;
  /** Summary calls made after this answer (Mission 10) and their input, estimated from their text. */
  summaryCalls: number;
  summaryInput: number;
};

const TOPICS = [
  ["remboursement", "La procédure de remboursement des frais : envoyer les justificatifs avant le 5 du mois, validation par le responsable, paiement sous 10 jours."],
  ["devis", "Tout devis au-delà de 15 000 € est relu par la direction avant envoi ; validité standard de 30 jours."],
  ["congés", "Les demandes de congés se font trois semaines à l'avance dans l'outil RH ; pas plus de deux semaines consécutives en été."],
  ["facturation", "La facturation est mensuelle, à 30 jours fin de mois ; les acomptes de 30 % sont demandés au-delà de 20 000 €."],
  ["ton", "Le ton de l'entreprise : direct, chaleureux, sans jargon ; on vouvoie les clients, on signe avec le prénom."],
  ["sécurité", "Les mots de passe changent tous les six mois ; aucun document client ne quitte le drive de l'entreprise."],
  ["onboarding", "Un nouveau client reçoit un appel de lancement sous 48 heures et un compte rendu écrit le jour même."],
  ["reporting", "Les clients du secteur industriel préfèrent un point hebdomadaire court, envoyé le vendredi avant midi."],
] as const;

const QUESTIONS = [
  "Quelle est la procédure de remboursement des frais pour le déplacement chez Atlas ?",
  "Un devis de 18 000 € pour Atlas doit-il être relu avant envoi ?",
  "Comment poser des congés en août, et combien de semaines au maximum ?",
  "Quelles sont les conditions de facturation et d'acompte pour un projet de 25 000 € ?",
  "Rédige un e-mail de suivi pour Atlas dans le ton de l'entreprise.",
  "Peut-on envoyer un document client par e-mail personnel ?",
  "Que se passe-t-il pour l'onboarding d'un nouveau client comme Atlas ?",
  "À quel rythme envoyer le reporting à Atlas, qui est dans l'industrie ?",
];

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

/** The request as one string in the order a provider reads it, and where its cache marks are (if any). */
function serialize(request: ChatRequest & { cacheSystem?: boolean; messages: (ChatRequest["messages"][number] & { cacheMark?: boolean })[] }) {
  let text = request.system;
  const marks: number[] = [];
  if (request.cacheSystem) marks.push(text.length);
  for (const m of request.messages) {
    text += `\u0001${m.role}\u0002${m.content.map((p) => (p.type === "text" ? p.text : `[image ${p.data.length}]`)).join("\u0003")}`;
    if (m.cacheMark) marks.push(text.length);
  }
  return { text, marks };
}
const tokens = (chars: number) => Math.ceil(chars / 3.5);
function commonPrefix(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}
/** OpenAI / Gemini style: the longest prefix already sent, from 1,024 tokens, in steps of 128. */
function cachedAutomatic(current: string, earlier: string[]): number {
  const best = Math.max(0, ...earlier.map((e) => commonPrefix(current, e)));
  const t = Math.floor(best / 3.5);
  return t < 1024 ? 0 : Math.floor(t / 128) * 128;
}
/** Anthropic style: a prefix ending at a cache mark of an earlier request, identical in this one, from 1,024 tokens. */
function cachedBreakpoints(current: string, earlier: { text: string; marks: number[] }[]): number {
  let best = 0;
  for (const e of earlier) for (const q of e.marks) if (q > best && current.length >= q && current.startsWith(e.text.slice(0, q))) best = q;
  return tokens(best) < 1024 ? 0 : tokens(best);
}

let owner: TestUser, nathalie: TestUser;
let company: string, atlas: string;
const ctxOf = (user: TestUser) =>
  ({ user: { id: user.id, email: user.email }, active: { companyId: company, companyName: "Mesure Co", role: "owner", adminScopes: [] }, profile: { fullName: "Owner" } }) as unknown as MemberContext;
const NO_HIDE = { modes: [] as never[], blur: [], unblur: [] };

async function answer(user: TestUser, conversationId: string, content: string, extra: Partial<Parameters<typeof prepareChatTurn>[1]> = {}) {
  state.member = ctxOf(user) as unknown as Record<string, unknown>;
  state.client = user.client;
  const prepared = await prepareChatTurn(ctxOf(user), { conversationId, message: { content, attachmentIds: [] }, hide: NO_HIDE, ...extra });
  if (!prepared.ok) throw new Error(`refused: ${prepared.error}`);
  let assistantId = "";
  for await (const event of prepared.run()) if (event.type === "meta") assistantId = event.assistantMessage.id;
  // What the route runs after the answer (learning, and since Mission 10 the conversation summary).
  if (prepared.ok && "afterwards" in prepared && prepared.afterwards) await prepared.afterwards();
  await sql("update public.memory_jobs set status = 'skipped' where conversation_id = $1 and status in ('queued', 'running')", [conversationId]);
  return assistantId;
}

/** `count` messages of realistic length, questions and answers in turn, written straight into the database. */
async function seed(conversationId: string, count: number) {
  await sql(
    `insert into public.messages (conversation_id, company_id, author_type, author_id, content, status, provider, model_id, model_label, created_at)
     select $1, $2, case when g % 2 = 1 then 'user' else 'assistant' end, case when g % 2 = 1 then $3::uuid else null end,
       case when g % 2 = 1 then 'Question ' || g || ' : pouvez-vous préciser le planning, le budget et les points ouverts du lot ' || g || ' pour le comité ?'
            else 'Réponse ' || g || ' : ' || repeat('Le lot avance selon le planning prévu, le budget reste dans l''enveloppe et deux points restent ouverts. ', 4) end,
       'complete', case when g % 2 = 1 then null else 'anthropic'::public.ai_provider end, case when g % 2 = 1 then null else 'claude-sonnet-5-5' end,
       case when g % 2 = 1 then null else 'Claude Sonnet 5.5' end, now() - interval '2 days' + g * interval '1 second'
     from generate_series(1, $4::int) g`,
    [conversationId, company, owner.id, count],
  );
}

async function newConversation(clientId: string | null) {
  const { data, error } = await owner.client.from("conversations").insert({ company_id: company, client_id: clientId, model_choice: "claude-sonnet-5-5" }).select("id").single();
  if (error) throw error;
  return data.id;
}

const samples: Sample[] = [];
/** Every chat request of the run (same company, same person), for the cache across conversations. */
const everything: { text: string; marks: number[] }[] = [];

async function measureTurn(scenario: string, turn: number, conversationId: string, question: string, earlier: { text: string; marks: number[] }[]) {
  state.requests = [];
  const assistantId = await answer(owner, conversationId, question);
  const chat = state.requests.filter((r) => !r.system.startsWith("Task:"));
  const summaries = state.requests.filter((r) => r.system.startsWith("Task: summarise a conversation."));
  const inputOf = (r: ChatRequest) => tokens(r.system.length) + r.messages.reduce((n, m) => n + tokens(m.content.map((p) => (p.type === "text" ? p.text : "")).join("").length), 0);
  const request = chat.at(-1)!.request as Parameters<typeof serialize>[0];
  const s = serialize(request);
  const input = tokens(request.system.length) + request.messages.reduce((n, m) => n + tokens(m.content.map((p) => (p.type === "text" ? p.text : "")).join("").length), 0);
  const [row] = await sql<{ output_tokens: number; first_token_ms: number | null; stages: Record<string, number> | null }>(
    "select output_tokens, first_token_ms, stages from public.usage_events where message_id = $1 and feature = 'chat' order by created_at desc limit 1",
    [assistantId],
  );
  samples.push({
    scenario,
    turn,
    input,
    output: row?.output_tokens ?? 0,
    cachedAuto: cachedAutomatic(s.text, earlier.map((e) => e.text)),
    cachedAutoAny: cachedAutomatic(s.text, everything.map((e) => e.text)),
    cachedBreakpoints: cachedBreakpoints(s.text, everything),
    firstTokenMs: row?.stages?.first_token ?? row?.first_token_ms ?? null,
    stageMs: row?.stages ?? null,
    summaryCalls: summaries.length,
    summaryInput: summaries.reduce((n, r) => n + inputOf(r.request as ChatRequest), 0),
  });
  earlier.push(s);
  everything.push(s);
}

describe.skipIf(!enabled)("token and cache measurement (fixed set, simulated provider)", () => {
  beforeAll(async () => {
    [owner, nathalie] = await Promise.all([createUser("measure-owner", "Owner"), createUser("measure-nathalie", "Nathalie Martin")]);
    company = await createCompany(owner, "Mesure Co");
    await addMember(owner, company, nathalie, "member", [], ["finance", "facturation", "reporting"]);
    atlas = await createClientRecord(owner, company, "Atlas", "open");
    const [{ id: companySpace }] = await sql<{ id: string }>("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [company]);
    const [{ id: atlasSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [atlas]);
    state.member = ctxOf(owner) as unknown as Record<string, unknown>;
    state.client = owner.client;
    for (const [i, [title, content]] of TOPICS.entries()) {
      const space = i % 2 ? atlasSpace : companySpace;
      const { data, error } = await owner.client.from("memory_entries").insert({ space_id: space, title, content }).select("id").single();
      if (error) throw error;
      await indexEntry(owner.client as unknown as UserClient, ctxOf(owner), { id: data.id, title, content });
    }
  }, 120_000);

  it.skipIf(!wanted("new"))("new conversations: one question each", async () => {
    for (let i = 0; i < QUESTIONS.length; i++) await measureTurn("new", i + 1, await newConversation(atlas), QUESTIONS[i], []);
  }, 300_000);

  it.skipIf(!wanted("30"))("a conversation of 30 messages, then 8 questions", async () => {
    const conversation = await newConversation(atlas);
    await seed(conversation, 30);
    const earlier: { text: string; marks: number[] }[] = [];
    for (let i = 0; i < QUESTIONS.length; i++) await measureTurn("30", i + 1, conversation, QUESTIONS[i], earlier);
  }, 300_000);

  it.skipIf(!wanted("600"))("a conversation of 600 messages (more than one turn reads), then 8 questions", async () => {
    const conversation = await newConversation(atlas);
    await seed(conversation, 600);
    const earlier: { text: string; marks: number[] }[] = [];
    for (let i = 0; i < QUESTIONS.length; i++) await measureTurn("600", i + 1, conversation, QUESTIONS[i], earlier);
  }, 600_000);

  it.skipIf(!wanted("1200"))("a conversation of 1,200 messages (well beyond what one turn reads), then 8 questions", async () => {
    const conversation = await newConversation(atlas);
    await seed(conversation, 1_200);
    const earlier: { text: string; marks: number[] }[] = [];
    for (let i = 0; i < QUESTIONS.length; i++) await measureTurn("1200", i + 1, conversation, QUESTIONS[i], earlier);
  }, 900_000);

  // CHAT_PARITY 16.2: what the open artifact adds to a turn's input (its section of the per-turn context, the cached
  // system prompt unchanged), and what an edit makes the model write: the artifact in full, or one passage.
  it.skipIf(!wanted("artifact"))("an artifact open in the workspace: the per-turn section, a full rewrite, a passage", async () => {
    const conversation = await newConversation(atlas);
    await seed(conversation, 30);
    await answer(owner, conversation, "Prépare la facture [[invoice]]");
    const [doc] = await sql<{ id: string; content: string }>(
      "select id, content from public.messages where conversation_id = $1 and author_type = 'assistant' order by seq desc limit 1",
      [conversation],
    );
    const ref = { messageId: doc.id, index: 0 };
    const results: { label: string; input: number; section: number; output: number; systemSame: boolean }[] = [];
    let system: string | null = null;
    const measure = async (label: string, content: string, extra: Partial<Parameters<typeof prepareChatTurn>[1]>) => {
      state.requests = [];
      const id = await answer(owner, conversation, content, extra);
      const request = state.requests.filter((r) => !r.system.startsWith("Task:")).at(-1)!.request as ChatRequest;
      const last = request.messages.at(-1)!.content.map((p) => (p.type === "text" ? p.text : "")).join("");
      const section = /## Open in the workspace[\s\S]*?(?=\n\n## |\n*$)/.exec(last)?.[0] ?? "";
      const [row] = await sql<{ output_tokens: number }>("select output_tokens from public.usage_events where message_id = $1 and feature = 'chat' limit 1", [id]);
      results.push({
        label,
        input: tokens(request.system.length) + request.messages.reduce((n, m) => n + tokens(m.content.map((p) => (p.type === "text" ? p.text : "")).join("").length), 0),
        section: tokens(section.length),
        output: row?.output_tokens ?? 0,
        systemSame: system === null || system === request.system,
      });
      system = request.system;
    };
    await measure("question, panel closed", "Quel est le délai de paiement ?", {});
    await measure("question, panel open", "Quel est le délai de paiement ?", { artifact: ref });
    await measure("change asked in the chat (full rewrite)", "Ajoute une mention [[change]]", { artifact: ref });
    const [latest] = await sql<{ id: string; content: string }>(
      "select id, content from public.messages where conversation_id = $1 and author_type = 'assistant' order by seq desc limit 1",
      [conversation],
    );
    const body = artifactsIn(latest.content)[0].body;
    const start = body.indexOf("**Client");
    await measure("selected passage (replacement only)", "Plus formel", { artifact: { messageId: latest.id, index: 0, selection: { start, end: start + "**Client :** Boulangerie Martin".length } } });
    console.log(JSON.stringify({ artifact: results }, null, 2));
    if (process.env.MEASURE_OUT) writeFileSync(process.env.MEASURE_OUT.replace(/\.json$/, "-artifact.json"), JSON.stringify(results, null, 2));
    expect(results[0].section).toBe(0);
    expect(results[1].section).toBeGreaterThan(0);
    expect(results.every((r) => r.systemSame)).toBe(true);
  }, 300_000);

  it("writes the results", () => {
    const summary = Object.fromEntries(
      ["new", "30", "600", "1200"].map((scenario) => {
        const of = samples.filter((s) => s.scenario === scenario);
        // The first turn of a conversation can never hit a cache: the hit rate is over the following turns.
        const later = scenario === "new" ? of.slice(1) : of.filter((s) => s.turn > 1);
        const rate = (key: "cachedAuto" | "cachedAutoAny" | "cachedBreakpoints") => {
          const sent = later.reduce((n, s) => n + s.input, 0);
          return sent ? Math.round((1000 * later.reduce((n, s) => n + s[key], 0)) / sent) / 10 : 0;
        };
        return [
          scenario,
          {
            answers: of.length,
            inputMedian: median(of.map((s) => s.input)),
            outputMedian: median(of.map((s) => s.output)),
            cachedAutoMedian: median(later.map((s) => s.cachedAuto)),
            cachedAutoAnyMedian: median(later.map((s) => s.cachedAutoAny)),
            cachedBreakpointsMedian: median(later.map((s) => s.cachedBreakpoints)),
            cacheRateAutoPct: rate("cachedAuto"),
            cacheRateAutoAnyPct: rate("cachedAutoAny"),
            cacheRateBreakpointsPct: rate("cachedBreakpoints"),
            firstTokenMedianMs: median(of.flatMap((s) => (s.firstTokenMs === null ? [] : [s.firstTokenMs]))),
            // Everything sent for these answers: the answers' input, plus the summaries' (Mission 10), and what was not cached.
            inputTotal: of.reduce((n, s) => n + s.input, 0),
            summaryCalls: of.reduce((n, s) => n + (s.summaryCalls ?? 0), 0),
            summaryInputTotal: of.reduce((n, s) => n + (s.summaryInput ?? 0), 0),
            uncachedTotalBreakpoints: of.reduce((n, s) => n + s.input - s.cachedBreakpoints, 0) + of.reduce((n, s) => n + (s.summaryInput ?? 0), 0),
          },
        ];
      }),
    );
    console.log(JSON.stringify(summary, null, 2));
    if (process.env.MEASURE_OUT) writeFileSync(process.env.MEASURE_OUT, JSON.stringify({ summary, samples }, null, 2));
    expect(samples.length).toBe(QUESTIONS.length * ["new", "30", "600", "1200"].filter(wanted).length);
  });
});

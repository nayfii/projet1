import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import type { Json } from "@/lib/supabase/database.types";
import { embeddingsConfig } from "@/lib/env";
import type { UserClient } from "@/lib/supabase/server";
import { PLACEHOLDER_PATTERN } from "@/modules/hide/categories";
import { autoSpans, neutralizePlaceholders } from "@/modules/hide/mask";
import { createEphemeralMasker, getHideSettings, loadDetectionLists } from "@/modules/hide/server/masker";
import { asData, DATA_RULE } from "@/modules/providers/untrusted";
import {
  conscienceSystem,
  hintsOf,
  MAX_HISTORY_TURNS,
  namedMemories,
  parseConscience,
  PERSONAL_REF,
  saidByPerson,
  type ConscienceDraft,
  type ConscienceError,
  type ConscienceExchange,
  type ConscienceOutcome,
  type ConscienceTurn,
  type Where,
} from "../assistant";
import { citedPositions, toSourceProofs } from "../citations";
import { freshness } from "../freshness";
import { planWrite, type CandidateFact, type KnownFact } from "../learning";
import { originOf } from "../rerank";
import type { KnowledgePassage } from "../types";
import { runMemoryTask } from "./ai-tasks";
import { clientBrief, needsSearch } from "./gateway";
import { indexEntry } from "./indexer";
import { knownFacts, supersede } from "./learning";
import { listMemorySpaces, type SpaceSummary } from "./queries";
import { blockedProvidersOf, currentFacts, searchSpaces } from "./retrieval";

/**
 * Conscience, the memory you talk to (docs/CONSCIOUSNESS.md §11): one message in, what it knows and what it
 * did out. No second engine: the same search, rerank, write rules, history, Hide, model gate and credits as
 * the chat and the learning. Everything runs with the person's own session, so the database decides what
 * they may read (before any model sees it) and where they may write.
 */

const PASSAGES = 8;
const NAMED_FACTS = 10;
export const KNOWN_FACTS = 60;
/** Memories offered to the model for filing: the company, the team, the ones named, the ones found. */
const MAX_TARGETS = 10;

type Client = UserClient;
const whereOf = (s: SpaceSummary): Where => ({ spaceId: s.spaceId, kind: s.kind, name: s.clientName });

export async function converse(
  supabase: Client,
  ctx: MemberContext,
  input: { message: string; history: ConscienceExchange[] },
): Promise<{ ok: true; turn: ConscienceTurn } | { ok: false; error: ConscienceError }> {
  const message = input.message.trim();
  const history = input.history.slice(-MAX_HISTORY_TURNS);
  // Rights first: the memories this person may read (an archived client's or project's is left alone).
  const spaces = (await listMemorySpaces(ctx)).filter((s) => !s.clientArchived);
  const gathered = await gather(supabase, ctx, spaces, message, history);
  let result = await ask(supabase, ctx, { spaces, message, history, ...gathered });
  let withheld: Where[] = [];
  if (!result.ok && result.error === "provider_restricted") {
    // No model available may receive all of this: answered with the memories it names and the unrestricted ones only.
    const named = new Set(gathered.named.map((s) => s.spaceId));
    const left = new Set(spaces.filter((s) => s.blockedProviders.length > 0 && !named.has(s.spaceId)).map((s) => s.spaceId));
    const open = spaces.filter((s) => !left.has(s.spaceId));
    const passages = gathered.passages.filter((p) => !left.has(p.spaceId!)).map((p, i) => ({ ...p, position: i + 1 }));
    withheld = spaces.filter((s) => left.has(s.spaceId) && gathered.passages.some((p) => p.spaceId === s.spaceId)).map(whereOf);
    result = await ask(supabase, ctx, { spaces: open, message, history: history.filter((h) => !h.read.some((id) => left.has(id))), passages, named: gathered.named, notes: gathered.notes });
    if (result.ok) result.passages = passages;
    // The memory it names is itself kept away from every model: what the person says about it is not sent either.
    else if (result.error === "provider_restricted" && gathered.named.length > 0) {
      const about = gathered.named.filter((s) => s.blockedProviders.length > 0).map(whereOf);
      return { ok: true, turn: { reply: null, sources: [], outcomes: [], withheld: [...about, ...withheld], read: [] } };
    }
  }
  if (!result.ok) return result;

  const { draft } = result;
  const passages = result.passages ?? gathered.passages;
  const said = history.map((h) => h.message).join("\n");
  const outcomes = await file(supabase, ctx, { spaces, passages, draft, message, said, targets: result.targets });
  outcomes.push(...forgettable(draft, passages, spaces));
  return { ok: true, turn: { reply: draft.reply, sources: draft.reply ? toSourceProofs(passages, citedPositions(draft.reply, passages.length)) : [], outcomes, withheld, read: result.read } };
}

// ─── What it reads ──────────────────────────────────────────────────────────────────────────────

/** The passages for this message: the memories it names first, then the search, then what is recent or due. */
async function gather(supabase: Client, ctx: MemberContext, spaces: SpaceSummary[], message: string, history: ConscienceExchange[]) {
  const hints = hintsOf(message);
  const names = new Map(spaces.flatMap((s) => (s.clientName ? [[s.spaceId, s.clientName] as const] : [])));
  // A short follow-up ("et pour Vega ?") is searched with the question it follows.
  const previous = history.at(-1)?.message ?? "";
  const query = message.split(/\s+/).length <= 6 && previous ? `${previous}\n${message}` : message;
  const candidates = spaces.filter((s) => s.kind !== "company").map((s) => ({ ...s, name: s.clientName }));
  const named = (namedMemories(message, candidates).length ? namedMemories(message, candidates) : namedMemories(query, candidates)).slice(0, 3);
  // A named client brings its projects; the company's and the team's memories always count.
  const namedClients = new Set(named.map((s) => s.clientId).filter(Boolean));
  const scope = named.length
    ? spaces.filter((s) => s.kind === "company" || s.kind === "team" || named.some((n) => n.spaceId === s.spaceId) || (s.projectClientId && namedClients.has(s.projectClientId)))
    : spaces;
  const [keyFacts, found, listed, { data: notes }] = await Promise.all([
    Promise.all(named.map((s) => clientBrief(supabase, s, names, NAMED_FACTS))).then((all) => all.flat()),
    needsSearch(query)
      ? // About a memory kept away from the embeddings provider: searched by its words, nothing leaves.
        blockedProvidersOf(named).includes(embeddingsConfig().provider)
        ? searchSpaces(supabase, ctx, scope, { query, embedding: null, names, limit: PASSAGES })
        : maskedQuery(supabase, ctx, query).then((embeddingQuery) => searchSpaces(supabase, ctx, scope, { query, embeddingQuery, names, limit: PASSAGES }))
      : Promise.resolve([]),
    hints.recent || hints.todo ? latest(supabase, scope, names, hints.todo) : Promise.resolve([]),
    supabase.from("personal_memory").select("content").eq("company_id", ctx.active.companyId).eq("user_id", ctx.user.id).order("created_at").limit(30),
  ]);
  const seen = new Set<string>();
  // What answers the question first: the general portrait of a named client comes last, and is what the limit cuts.
  const passages = [...listed, ...found, ...keyFacts]
    .filter((p) => !seen.has(p.id) && seen.add(p.id))
    .slice(0, 24)
    .map((p, i) => ({ ...p, position: i + 1 }));
  return { passages, named, notes: (notes ?? []).map((n) => n.content) };
}

/** The question as the embeddings provider receives it: masked like in the chat when Hide is automatic. */
async function maskedQuery(supabase: Client, ctx: MemberContext, query: string): Promise<string> {
  const settings = await getHideSettings(supabase, ctx.active.companyId);
  if (!settings.defaultModes.includes("automatic")) return query;
  const masker = createEphemeralMasker(await loadDetectionLists(supabase, ctx));
  const [{ masked }] = await masker.mask([{ text: query, spans: autoSpans(masker.detect(query), new Set(settings.autoCategories)) }]);
  return masked;
}

/** The latest facts of these memories, or what must be done and by when: asked by their nature, not by their words. */
async function latest(supabase: Client, scope: SpaceSummary[], names: Map<string, string>, todo: boolean): Promise<KnowledgePassage[]> {
  if (scope.length === 0) return [];
  let query = currentFacts(
    supabase
      .from("memory_entries")
      .select("id, space_id, title, content, kind, subject_key, effective_at, expires_at, updated_at, confirmed_at, confidence, source_type")
      // A company with very many clients: its latest facts among the memories asked first.
      .in("space_id", scope.slice(0, 200).map((s) => s.spaceId)),
  );
  if (todo) query = query.in("kind", ["task", "deadline", "commitment"]);
  const { data } = await query.order("updated_at", { ascending: false }).limit(todo ? 15 : 10);
  const bySpace = new Map(scope.map((s) => [s.spaceId, s]));
  return (data ?? []).map((e, i) => {
    const fresh = freshness({ kind: e.kind, updatedAt: e.updated_at, confirmedAt: e.confirmed_at, expiresAt: e.expires_at });
    const origin = originOf(e.source_type);
    return {
      position: i + 1,
      sourceType: "memory_entry" as const,
      id: e.id,
      documentId: null,
      spaceId: e.space_id,
      spaceKind: bySpace.get(e.space_id)?.kind ?? "company",
      clientName: names.get(e.space_id) ?? null,
      title: e.title,
      content: e.content.slice(0, 600),
      page: null,
      charStart: null,
      charEnd: null,
      sourceDate: e.effective_at ?? e.updated_at,
      reason: "search" as const,
      kind: e.kind,
      subjectKey: e.subject_key,
      why: { via: "brief" as const, terms: [], freshAt: fresh.freshAt, stale: fresh.stale, validUntil: e.expires_at, confidence: origin === "learned" ? e.confidence : null, origin },
    };
  });
}

// ─── What it asks the model ─────────────────────────────────────────────────────────────────────

type Asked = { spaces: SpaceSummary[]; message: string; history: ConscienceExchange[]; passages: KnowledgePassage[]; named: SpaceSummary[]; notes: string[] };

async function ask(
  supabase: Client,
  ctx: MemberContext,
  input: Asked,
): Promise<{ ok: true; draft: ConscienceDraft; targets: Map<string, SpaceSummary>; read: string[]; passages?: KnowledgePassage[] } | { ok: false; error: ConscienceError }> {
  const { spaces, message, history, passages, notes } = input;
  // Where it may file: only memories this person may write in, the likeliest ones first.
  const likely = [
    ...input.named,
    ...spaces.filter((s) => s.kind === "company" || s.kind === "team"),
    ...passages.flatMap((p) => spaces.filter((s) => s.spaceId === p.spaceId)),
    ...spaces.filter((s) => s.projectClientId && input.named.some((n) => n.clientId === s.projectClientId)),
  ];
  const picked = [...new Map(likely.map((s) => [s.spaceId, s])).values()].slice(0, MAX_TARGETS);
  const targets = new Map(picked.map((s, i) => [`M${i + 1}`, s]));
  const label = (s: SpaceSummary) =>
    s.kind === "company" ? "the company itself (procedures, offers, tone, rules)" : `${s.kind} ${neutralizePlaceholders(s.clientName ?? "")}`;

  // Hide: with Automatic on by default, one ephemeral set of placeholders for everything sent, so a client is the
  // same [CLIENT_1] in the message, in the list of memories and in the passages. Nothing of it is stored.
  const settings = await getHideSettings(supabase, ctx.active.companyId);
  const masker = settings.defaultModes.includes("automatic") ? createEphemeralMasker(await loadDetectionLists(supabase, ctx)) : null;
  const categories = new Set(settings.autoCategories);
  const texts = {
    message: [message],
    history: history.flatMap((h) => [h.message, h.reply ?? ""]),
    labels: [...targets.values()].map(label),
    titles: passages.map((p) => p.title),
    owners: passages.map((p) => p.clientName ?? ""),
    passages: passages.map((p) => p.content),
    notes,
  };
  const flat = Object.values(texts).flat().map((text) => neutralizePlaceholders(text));
  const masked = masker ? (await masker.mask(flat.map((text) => ({ text, spans: autoSpans(masker.detect(text), categories) })))).map((m) => m.masked) : flat;
  let cursor = 0;
  const take = (n: number) => masked.slice(cursor, (cursor += n));
  const [askedMessage] = take(1);
  const askedHistory = take(texts.history.length);
  const labels = take(texts.labels.length);
  const titles = take(texts.titles.length);
  const owners = take(texts.owners.length);
  const contents = take(texts.passages.length);
  const ownNotes = take(notes.length);

  const system = `${conscienceSystem([...[...targets.keys()].map((ref, i) => ({ ref, label: labels[i] })), { ref: PERSONAL_REF, label: "the person's own notes, seen by them only" }])}\n\n${DATA_RULE}`;
  const user = [
    `Today: ${new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date())}`,
    passages.length ? "What you know that may help:" : "What you know that may help: (nothing found)",
    ...passages.map((p, i) =>
      `[S${i + 1}]${asData(contents[i], {
        source: p.sourceType === "document_chunk" ? "document" : "memory",
        title: titles[i],
        belongs_to: p.spaceKind === "company" ? "the company" : `${p.spaceKind} ${owners[i]}`,
        kind: p.kind,
        date: p.sourceDate?.slice(0, 10),
      })}`,
    ),
    ...(ownNotes.length ? [asData(ownNotes.join("\n"), { source: "person_notes" })] : []),
    ...(askedHistory.length ? ["Earlier in this exchange:", ...history.map((h, i) => `Person: ${askedHistory[i * 2]}${h.reply ? `\n${asData(askedHistory[i * 2 + 1], { source: "conversation", from: "you" })}` : ""}`)] : []),
    "The person's message:",
    askedMessage,
  ].join("\n\n");

  // Everything sent decides who may receive it: the passages' memories, those the message names, and those the earlier
  // answers in this exchange were given.
  const read = [...new Set([...passages.flatMap((p) => p.spaceId ?? []), ...input.named.map((s) => s.spaceId), ...history.flatMap((h) => h.read)])];
  const result = await runMemoryTask(supabase, ctx, { system, user, blockedProviders: blockedProvidersOf(spaces.filter((s) => read.includes(s.spaceId))), timeoutMs: 60_000 });
  if (!result.ok) return result;
  const draft = parseConscience(result.text, {
    passages: passages.length,
    targets: [...targets.keys(), PERSONAL_REF],
    ...(masker ? { restore: (s: string) => masker.restore(s) } : {}),
  });
  // Only the memories with a rule: all the page has to say again with this exchange.
  return { ok: true, draft, targets, read: read.filter((id) => spaces.some((s) => s.spaceId === id && s.blockedProviders.length > 0)) };
}

// ─── What it does ───────────────────────────────────────────────────────────────────────────────

/** Files each fact by the learning's rules; what is not plainly the person's own word waits for them. */
async function file(
  supabase: Client,
  ctx: MemberContext,
  input: { spaces: SpaceSummary[]; passages: KnowledgePassage[]; draft: ConscienceDraft; message: string; said: string; targets: Map<string, SpaceSummary> },
): Promise<ConscienceOutcome[]> {
  const { spaces, passages, message, said, targets } = input;
  const outcomes: ConscienceOutcome[] = [];
  const known = new Map<string, KnownFact[]>();
  // The subjects these facts are about and the entries they would replace: looked up however old they are.
  const lookFor = { keys: input.draft.facts.map((f) => f.fact.key), ids: input.draft.facts.flatMap((f) => (f.replaces !== null && passages[f.replaces - 1]?.sourceType === "memory_entry" ? [passages[f.replaces - 1].id] : [])) };
  const leftover = new RegExp(PLACEHOLDER_PATTERN.source);
  for (const { fact, memory, replaces } of input.draft.facts) {
    // A placeholder left is a value this person was not shown: never stored.
    if (leftover.test(`${fact.title}\n${fact.content}\n${fact.key}`)) continue;
    if (memory === PERSONAL_REF) {
      // Only what they said themselves: a note about someone is never made up.
      if (!saidByPerson(fact, message, said)) continue;
      const { data } = await supabase.from("personal_memory").insert({ company_id: ctx.active.companyId, content: fact.content.slice(0, 500) }).select("id, content").single();
      if (data) outcomes.push({ type: "personal", noteId: data.id, content: data.content });
      continue;
    }
    // The passage it replaces says where it belongs.
    const replaced = replaces !== null ? passages[replaces - 1] : null;
    const old = replaced?.sourceType === "memory_entry" ? replaced : null;
    const target = memory ? targets.get(memory) : undefined;
    const space = (old ? spaces.find((s) => s.spaceId === old.spaceId) : undefined) ?? target;
    // It names one memory and replaces a fact of another: one of the two is wrong, the person says which.
    if (!space || (target && target.spaceId !== space.spaceId)) {
      outcomes.push({ type: "where", draft: { title: fact.title, content: fact.content, kind: fact.kind, key: fact.key }, choices: destinations(spaces, targets) });
      continue;
    }
    if (!space.canWrite) {
      outcomes.push({ type: "readonly", content: fact.content, where: whereOf(space) });
      continue;
    }
    if (!known.has(space.spaceId)) known.set(space.spaceId, await knownFacts(supabase, space.spaceId, { limit: KNOWN_FACTS, ...lookFor }));
    outcomes.push(await fileFact(supabase, ctx, { space, fact, known: known.get(space.spaceId)!, replaces: old?.id ?? null, sure: fact.confidence >= 0.6 && saidByPerson(fact, message, `${said}\n${old?.content ?? ""}`) }));
  }
  return outcomes;
}

const SOURCE = { via: "conscience" };

/**
 * One fact into one memory, with the write rules of the learning (`planWrite`): already known, a newer value
 * (the older one becomes history), a contradiction (proposed to the person) or something new.
 */
export async function fileFact(
  supabase: Client,
  ctx: MemberContext,
  input: { space: SpaceSummary; fact: CandidateFact; known: KnownFact[]; replaces: string | null; sure: boolean },
): Promise<ConscienceOutcome> {
  const { space, fact, known, sure } = input;
  const where = whereOf(space);
  const target = input.replaces ? known.find((k) => k.id === input.replaces) : undefined;
  const plan = target ? ({ action: "supersede", existingId: target.id } as const) : planWrite(fact, known);
  const existing = "existingId" in plan ? known.find((k) => k.id === plan.existingId) : undefined;

  if (plan.action === "confirm" && existing) {
    await supabase.rpc("confirm_memory_entry", { p_entry: existing.id });
    return { type: "known", entryId: existing.id, content: existing.content, where };
  }
  if (!sure || plan.action === "conflict") {
    const conflict = plan.action === "conflict" || (plan.action === "supersede" && !sure) ? existing : undefined;
    const { data } = await supabase
      .from("memory_suggestions")
      .insert({
        space_id: space.spaceId,
        kind: "new_entry",
        title: fact.title,
        content: fact.content,
        source_ref: SOURCE,
        fact_kind: fact.kind,
        subject_key: fact.key,
        attributes: fact.attributes as { [key: string]: Json },
        reason: conflict ? "conflict" : "uncertain",
        ...(conflict ? { conflicts_with: conflict.id } : {}),
      })
      .select("id")
      .single();
    if (!data) return { type: "readonly", content: fact.content, where };
    return conflict
      ? { type: "conflict", suggestionId: data.id, content: fact.content, where, conflict: { title: conflict.title, content: conflict.content, sameSubject: conflict.key === fact.key } }
      : { type: "confirm", suggestionId: data.id, content: fact.content, where };
  }
  // A correction keeps the subject of what it corrects, so the next change finds it.
  const key = existing?.key ?? fact.key;
  const { data: created } = await supabase
    .from("memory_entries")
    .insert({
      space_id: space.spaceId,
      title: fact.title,
      content: fact.content,
      source_type: "manual",
      source_ref: SOURCE,
      kind: fact.kind,
      subject_key: key,
      attributes: fact.attributes as { [key: string]: Json },
      effective_at: fact.effectiveDate ? `${fact.effectiveDate}T00:00:00Z` : null,
    })
    .select("id, title, content")
    .single();
  if (!created) return { type: "readonly", content: fact.content, where };
  const replaced = existing && (await supersede(supabase, space.spaceId, key, existing.id, created.id)) ? existing : null;
  if (replaced) known.splice(known.indexOf(replaced), 1);
  known.unshift({ id: created.id, key, title: created.title, content: created.content, attributes: fact.attributes, kind: fact.kind, effectiveAt: fact.effectiveDate });
  await indexEntry(supabase, ctx, created);
  return { type: "filed", entryId: created.id, content: created.content, where, replaced: replaced?.content ?? null };
}

/** Where a fact may go when Conscience is not sure: the likeliest writable memories, then the others (bounded). */
function destinations(spaces: SpaceSummary[], targets: Map<string, SpaceSummary>): Where[] {
  const all = [...targets.values(), ...spaces].filter((s) => s.canWrite);
  return [...new Map(all.map((s) => [s.spaceId, whereOf(s)])).values()].slice(0, 100);
}

/**
 * What the model points at, sorted by what is possible: entries this person may erase, and the places it cannot be
 * forgotten from here (a document is deleted whole, another's memory is not theirs to change). Nothing is erased here.
 */
function forgettable(draft: ConscienceDraft, passages: KnowledgePassage[], spaces: SpaceSummary[]): ConscienceOutcome[] {
  const byId = new Map(spaces.map((s) => [s.spaceId, s]));
  const pointed = draft.forget.flatMap((n) => {
    const p = passages[n - 1];
    const space = p?.spaceId ? byId.get(p.spaceId) : undefined;
    return p && space ? [{ p, space }] : [];
  });
  const erasable = ({ p, space }: (typeof pointed)[number]) => p.sourceType === "memory_entry" && space.canWrite;
  const entries = pointed.filter(erasable).map(({ p, space }) => ({ id: p.id, content: p.content, where: whereOf(space) }));
  const places = [...new Map(pointed.filter((x) => !erasable(x)).map(({ p, space }) => [p.documentId ?? p.id, { id: p.id, title: p.title, where: whereOf(space), documentId: p.documentId }])).values()];
  return [...(entries.length ? [{ type: "forget" as const, entries }] : []), ...(places.length ? [{ type: "elsewhere" as const, places }] : [])];
}

/**
 * Forgets entries for good, their earlier versions included: deleting only the current one would bring the
 * previous value back (`memory_entries_restore_previous`), which is what an undo wants and "forget" does not.
 * RLS decides what may be deleted.
 */
export async function forgetEntries(supabase: Client, ids: string[]): Promise<number> {
  let forgotten = 0;
  for (const id of ids) {
    const chain: string[] = [];
    let level = [id];
    while (level.length > 0 && chain.length < 200) {
      const { data } = await supabase.from("memory_entries").select("id").in("superseded_by", level);
      level = (data ?? []).map((r) => r.id).filter((r) => !chain.includes(r));
      chain.push(...level);
    }
    // The oldest first: each deletion finds nothing left to bring back.
    for (const older of chain.reverse()) await supabase.from("memory_entries").delete().eq("id", older);
    const { data: gone } = await supabase.from("memory_entries").delete().eq("id", id).select("id").maybeSingle();
    if (gone) forgotten++;
  }
  return forgotten;
}

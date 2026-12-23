import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import { logEvent } from "@/lib/log";
import type { Json } from "@/lib/supabase/database.types";
import type { UserClient } from "@/lib/supabase/server";
import { PLACEHOLDER_PATTERN } from "@/modules/hide/categories";
import { autoSpans, neutralizePlaceholders } from "@/modules/hide/mask";
import { createEphemeralMasker, getHideSettings, loadDetectionLists } from "@/modules/hide/server/masker";
import { asData, DATA_RULE } from "@/modules/providers/untrusted";
import { CARE_MAX_CHARS, CARE_MAX_ENTRIES, careSystem, parseCare, planCare, planGaps, type CareEntry, type CareGap, type CareStep } from "../care";
import { freshAt } from "../freshness";
import type { FactAttributes } from "../learning";
import type { MemoryKind } from "../types";
import { runMemoryTask } from "./ai-tasks";
import { indexEntry } from "./indexer";
import { currentFacts, ownerNamesOf, type MemorySpace } from "./retrieval";

/**
 * Conscience looks after a memory by itself (docs/CONSCIOUSNESS.md §12): when enough changed in it, a model reads its
 * current facts again and the rules (`care.ts`) decide what is done alone, what is asked, what is left.
 *
 * It runs after the answer or the page, never before (`after`), with the session of the person whose visit or message
 * made it due: the database gives it one memory they may WRITE in, and checks that right again at every change. One
 * memory at a time, so nothing goes from one to another. Same gate as every request: Hide, the memory's provider
 * rule, credits (feature "memory"). Off when the company switched automatic learning off. Logs carry counts only.
 */

export type CareOutcome = { spaceId: string; merged: number; replaced: number; combined: number; expired: number; asked: number; gaps: number };

export type StoredGap = CareGap & { id: string; status: "open" | "closed" };

/** Entries a person wrote, corrected, kept or approved themselves. */
const BY_PERSON = ["manual", "chat", "correction", "ai_suggestion", "promotion"];
/** How many answered or refused questions are remembered, so they are not asked again. */
const CLOSED_GAPS = 30;

const COLUMNS = "id, title, content, kind, subject_key, attributes, source_type, updated_at, confirmed_at, confirmed_by, effective_at";

export function storedGaps(raw: Json | null | undefined): StoredGap[] {
  return (Array.isArray(raw) ? raw : []).flatMap((g) => {
    const x = (g && typeof g === "object" && !Array.isArray(g) ? g : {}) as Record<string, unknown>;
    return typeof x.id === "string" && typeof x.question === "string" && typeof x.start === "string"
      ? [{ id: x.id, question: x.question, start: x.start, status: x.status === "closed" ? ("closed" as const) : ("open" as const) }]
      : [];
  });
}

/**
 * Reads again the memory that needs it most among those this person may write in (or `spaceId`), if any is due.
 * Null when there is nothing to do. Never throws: a memory left as it is loses nothing.
 */
export async function careForMemory(supabase: UserClient, ctx: MemberContext, options: { spaceId?: string } = {}): Promise<CareOutcome | null> {
  const { data: spaceId, error } = await supabase.rpc("claim_memory_care", { p_company: ctx.active.companyId, ...(options.spaceId ? { p_space: options.spaceId } : {}) });
  // Also a database without this migration yet: nothing is read again.
  if (error || !spaceId) return null;
  const finish = (ok: boolean, gaps?: StoredGap[]) => supabase.rpc("finish_memory_care", { p_space: spaceId, p_ok: ok, ...(gaps ? { p_gaps: gaps as unknown as Json } : {}) });
  try {
    const read = await understand(supabase, ctx, spaceId);
    if (!read) {
      await finish(false);
      return null;
    }
    const outcome: CareOutcome = { spaceId, merged: 0, replaced: 0, combined: 0, expired: 0, asked: 0, gaps: read.gaps.filter((g) => g.status === "open").length };
    for (const step of read.steps) if (await apply(supabase, ctx, spaceId, step)) outcome[step.action === "ask" ? "asked" : step.action]++;
    await finish(true, read.gaps);
    logEvent("info", "memory.cared", { merged: outcome.merged, replaced: outcome.replaced, combined: outcome.combined, expired: outcome.expired, asked: outcome.asked });
    return outcome;
  } catch (e) {
    logEvent("error", "memory.care_failed", { message: e instanceof Error ? e.name : "unknown" });
    await finish(false);
    return null;
  }
}

/** What the model understands of this memory, and what the rules keep of it. Null when no model could read it. */
async function understand(supabase: UserClient, ctx: MemberContext, spaceId: string): Promise<{ steps: CareStep[]; gaps: StoredGap[] } | null> {
  const [{ data: space }, { data: latest }, { data: flags }, { data: care }] = await Promise.all([
    supabase.from("memory_spaces").select("id, kind, client_id, team_id, project_id, blocked_providers").eq("id", spaceId).single(),
    currentFacts(supabase.from("memory_entries").select(COLUMNS).eq("space_id", spaceId)).order("updated_at", { ascending: false }).limit(CARE_MAX_ENTRIES),
    supabase.from("memory_flags").select("entry_a, entry_b, status").eq("space_id", spaceId).order("detected_at", { ascending: false }).limit(500),
    supabase.from("memory_care").select("gaps").eq("space_id", spaceId).maybeSingle(),
  ]);
  if (!space || !latest) return null;
  // What our nightly comparison found close, however old: the model says whether it is really the same thing.
  const open = (flags ?? []).filter((f) => f.status === "open").slice(0, 20);
  const missing = [...new Set(open.flatMap((f) => [f.entry_a, f.entry_b]))].filter((id) => !latest.some((e) => e.id === id));
  const { data: flagged } = missing.length ? await currentFacts(supabase.from("memory_entries").select(COLUMNS).eq("space_id", spaceId)).in("id", missing) : { data: [] };
  const rows = [...latest, ...(flagged ?? [])].filter((e) => e.content.length <= CARE_MAX_CHARS);
  const entries: CareEntry[] = rows.map((e) => {
    const byPerson = BY_PERSON.includes(e.source_type) || e.confirmed_by !== null;
    return {
      id: e.id,
      kind: e.kind,
      key: e.subject_key,
      title: e.title,
      content: e.content,
      attributes: (e.attributes ?? {}) as FactAttributes,
      at: freshAt({ updatedAt: e.updated_at, confirmedAt: e.confirmed_at }),
      effectiveAt: e.effective_at,
      byPerson,
      said: byPerson || e.source_type === "auto",
    };
  });
  const before = storedGaps(care?.gaps);
  const closed = before.filter((g) => g.status === "closed").slice(-CLOSED_GAPS);
  if (entries.length < 2) return { steps: [], gaps: before };

  const scope = { spaceId, kind: space.kind as MemoryKind, clientId: space.client_id, teamId: space.team_id, projectId: space.project_id } as MemorySpace;
  const name = space.kind === "company" ? ctx.active.companyName : ((await ownerNamesOf(supabase, [scope])).get(spaceId) ?? "");
  const label = space.kind === "company" ? "itself (its procedures, offers, tone and rules)" : `the ${space.kind} ${name}`;

  // Hide, as for every AI task: one set of placeholders for the whole reading, nothing of it stored.
  const settings = await getHideSettings(supabase, ctx.active.companyId);
  const masker = settings.defaultModes.includes("automatic") ? createEphemeralMasker(await loadDetectionLists(supabase, ctx)) : null;
  const categories = new Set(settings.autoCategories);
  const flat = [label, ...entries.flatMap((e) => [e.title, e.content]), ...closed.map((g) => g.question)].map((text) => neutralizePlaceholders(text));
  const sent = masker ? (await masker.mask(flat.map((text) => ({ text, spans: autoSpans(masker.detect(text), categories) })))).map((m) => m.masked) : flat;
  const ref = new Map(entries.map((e, i) => [e.id, `E${i + 1}`]));
  const close = open.flatMap((f) => (ref.has(f.entry_a) && ref.has(f.entry_b) ? [`${ref.get(f.entry_a)} and ${ref.get(f.entry_b)}`] : []));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  const user = [
    `Today: ${today}`,
    ...entries.map(
      (e, i) =>
        `[E${i + 1}]${asData(sent[2 + i * 2], {
          source: "memory",
          title: sent[1 + i * 2],
          kind: e.kind,
          date: e.at.slice(0, 10),
          true_since: e.effectiveAt?.slice(0, 10),
          from: e.byPerson ? "a person" : e.said ? "learned from what a person said" : "a document or an import",
        })}`,
    ),
    ...(close.length ? [`These pairs look close, say what they are: ${close.join("; ")}.`] : []),
    ...(closed.length ? [`Already asked:\n${asData(sent.slice(1 + entries.length * 2).join("\n"), { source: "memory" })}`] : []),
  ].join("\n\n");

  const result = await runMemoryTask(supabase, ctx, { system: `${careSystem(sent[0])}\n\n${DATA_RULE}`, user, blockedProviders: space.blocked_providers ?? [] });
  if (!result.ok) return null;
  const draft = parseCare(result.text, entries.length, masker ? (s) => masker.restore(s) : undefined);
  const leftover = new RegExp(PLACEHOLDER_PATTERN.source);
  const clean = (...texts: string[]) => !texts.some((s) => leftover.test(s));
  const settled = new Set((flags ?? []).filter((f) => f.status === "dismissed").map((f) => `${f.entry_a}|${f.entry_b}`));
  const steps = planCare({ ...draft, combine: draft.combine.filter((c) => clean(c.title, c.content)) }, entries, { today, owner: name, settled }).map((s) => ("why" in s && !clean(s.why) ? { ...s, why: "" } : s));
  const known = [name, ...entries.map((e) => `${e.title} ${e.content}`)].join("\n");
  const wanted = planGaps(draft.missing.filter((g) => clean(g.question, g.start)), closed.map((g) => g.question), known);
  return { steps, gaps: [...closed, ...wanted.map((g): StoredGap => ({ ...g, id: crypto.randomUUID(), status: "open" }))] };
}

/** One change, through the database functions: the right to write is checked there, and the reason kept. */
async function apply(supabase: UserClient, ctx: MemberContext, spaceId: string, step: CareStep): Promise<boolean> {
  if (step.action === "ask") return (await supabase.rpc("flag_memory_pair", { p_a: step.a, p_b: step.b, p_kind: step.about })).data === true;
  if (step.action !== "combined") {
    const { error } = await supabase.rpc("apply_memory_care", { p_action: step.action, p_old: step.old, p_new: (step.action === "expired" ? null : step.by) as string, p_why: step.why });
    return !error;
  }
  const { data: created } = await supabase
    .from("memory_entries")
    .insert({
      space_id: spaceId,
      title: step.title,
      content: step.content,
      source_type: "auto",
      source_ref: { via: "care", from: step.from },
      kind: step.kind,
      subject_key: step.key,
      attributes: step.attributes as { [key: string]: Json },
    })
    .select("id, title, content")
    .single();
  if (!created) return false;
  for (const old of step.from) {
    const { error } = await supabase.rpc("apply_memory_care", { p_action: "combined", p_old: old, p_new: created.id, p_why: step.why });
    if (error) {
      // One of them changed meanwhile: nothing is put together, those already replaced come back with this deletion.
      await supabase.from("memory_entries").delete().eq("id", created.id);
      return false;
    }
  }
  await indexEntry(supabase, ctx, created);
  return true;
}

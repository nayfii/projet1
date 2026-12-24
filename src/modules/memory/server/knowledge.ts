import "server-only";
import type { MemoryKind } from "../types";
import type { MemberContext } from "@/lib/auth/guards";
import { createClient, type UserClient } from "@/lib/supabase/server";
import { currentFacts, myMemorySpaces, ownerNamesOf, type MemorySpace } from "./retrieval";
import { STALE_AFTER_DAYS } from "../freshness";
import { storedGaps } from "./care";
import { embeddingModelName, embeddingsAvailable } from "@/modules/providers/server/embeddings";

/**
 * What Cendr knows, for people (Client Room brief, Consciousness hub). Read with the viewer's own
 * session: RLS shows only memories they may read, so these pages never reveal more than the AI would.
 */

export type KnownFact = {
  id: string;
  title: string;
  content: string;
  kind: string;
  date: string;
  sourceType: string;
  author: string | null;
  confirmedAt: string | null;
};

export type FactChange = { id: string; before: string; after: string | null; at: string };

const FACT_COLUMNS = "id, title, content, kind, effective_at, updated_at, created_at, source_type, confirmed_at, author:profiles!memory_entries_author_id_fkey(full_name, email)";

type FactRow = {
  id: string;
  title: string;
  content: string;
  kind: string;
  effective_at: string | null;
  updated_at: string;
  created_at: string;
  source_type: string;
  confirmed_at: string | null;
  author: { full_name: string | null; email: string } | null;
};

const toFact = (e: FactRow): KnownFact => ({
  id: e.id,
  title: e.title,
  content: e.content,
  kind: e.kind,
  date: e.effective_at ?? e.updated_at,
  sourceType: e.source_type,
  author: e.author?.full_name ?? e.author?.email ?? null,
  confirmedAt: e.confirmed_at,
});

/** The living brief of a client: current facts by kind, and what changed lately (with the old value). */
export async function clientKnowledge(spaceId: string) {
  const supabase = await createClient();
  const since = new Date(Date.now() - 60 * 24 * 3600_000).toISOString();
  const [{ data: current }, { data: replaced }] = await Promise.all([
    supabase.from("memory_entries").select(FACT_COLUMNS).eq("space_id", spaceId).eq("status", "active").order("updated_at", { ascending: false }).limit(80),
    supabase
      .from("memory_entries")
      .select("id, content, superseded_at, superseded_by")
      .eq("space_id", spaceId)
      .eq("status", "superseded")
      .gte("superseded_at", since)
      .order("superseded_at", { ascending: false })
      .limit(10),
  ]);
  const facts = ((current ?? []) as FactRow[]).map(toFact);
  const byId = new Map(facts.map((f) => [f.id, f]));
  const changes: FactChange[] = (replaced ?? []).map((r) => ({ id: r.id, before: r.content, after: r.superseded_by ? (byId.get(r.superseded_by)?.content ?? null) : null, at: r.superseded_at! }));
  const of = (...kinds: string[]) => facts.filter((f) => kinds.includes(f.kind));
  return {
    decisions: of("decision"),
    commitments: of("commitment"),
    facts: of("fact"),
    contacts: of("contact"),
    preferences: of("preference", "procedure"),
    notes: of("note"),
    changes,
    total: facts.length,
    learnedThisWeek: facts.filter((f) => f.sourceType === "auto" && Date.now() - new Date(f.date).getTime() < 7 * 24 * 3600_000).length,
  };
}
export type ClientKnowledge = Awaited<ReturnType<typeof clientKnowledge>>;

/**
 * History of a memory's facts, newest first: replaced versions (with what replaced them) and facts past
 * their "valid until" date (expired: `after` is null, `expired` true; "Restore" makes them current again).
 */
export async function listFactHistory(spaceId: string) {
  const supabase = await createClient();
  const [{ data }, { data: expiredRows }] = await Promise.all([
    supabase
      .from("memory_entries")
      .select("id, title, content, superseded_at, superseded_by")
      .eq("space_id", spaceId)
      .eq("status", "superseded")
      .order("superseded_at", { ascending: false })
      .limit(30),
    supabase.from("memory_entries").select("id, title, content, expires_at").eq("space_id", spaceId).eq("status", "expired").order("expires_at", { ascending: false }).limit(30),
  ]);
  const next = [...new Set((data ?? []).map((h) => h.superseded_by).filter((id): id is string => Boolean(id)))];
  const { data: replacements } = next.length ? await supabase.from("memory_entries").select("id, content").in("id", next) : { data: [] as { id: string; content: string }[] };
  const after = new Map((replacements ?? []).map((r) => [r.id, r.content]));
  const replaced = (data ?? []).map((h) => ({ id: h.id, title: h.title, before: h.content, after: h.superseded_by ? (after.get(h.superseded_by) ?? null) : null, at: h.superseded_at!, expired: false }));
  const expired = (expiredRows ?? []).map((h) => ({ id: h.id, title: h.title, before: h.content, after: null, at: h.expires_at!, expired: true }));
  return [...replaced, ...expired].sort((a, b) => b.at.localeCompare(a.at));
}

/** One thing Conscience did by itself: what became history, what says it now, why. */
export type CareItem = {
  id: string;
  action: "merged" | "replaced" | "combined" | "expired";
  before: string[];
  now: string | null;
  why: string;
  at: string;
  canWrite: boolean;
  where: { kind: MemoryKind; clientName: string | null; spaceId: string };
};

export type ActivityItem = {
  id: string;
  kind: string;
  title: string;
  content: string;
  at: string;
  sourceType: string;
  status: string;
  where: { kind: MemoryKind; clientName: string | null; spaceId: string };
  author: string | null;
};

/**
 * What saying yes to each proposal would replace: the current fact on the same subject, which may be newer than the
 * proposal. Shown with it, so an old proposal never replaces a newer value unseen.
 */
export async function wouldReplace(
  supabase: UserClient,
  proposals: readonly { id: string; space_id: string; subject_key: string | null; content: string }[],
): Promise<Map<string, { title: string; content: string; sameSubject: boolean }>> {
  const keyed = proposals.filter((p) => p.subject_key);
  if (keyed.length === 0) return new Map();
  const { data } = await currentFacts(
    supabase
      .from("memory_entries")
      .select("space_id, subject_key, title, content, updated_at")
      .in("space_id", [...new Set(keyed.map((p) => p.space_id))])
      .in("subject_key", [...new Set(keyed.map((p) => p.subject_key!))]),
  ).order("updated_at", { ascending: false });
  return new Map(
    keyed.flatMap((p) => {
      const current = (data ?? []).find((e) => e.space_id === p.space_id && e.subject_key === p.subject_key);
      return current && current.content.trim() !== p.content.trim() ? [[p.id, { title: current.title, content: current.content, sameSubject: true }] as const] : [];
    }),
  );
}

/** The Consciousness hub: real counts, recent memory activity, what waits for this person. */
export async function consciousnessOverview(ctx: MemberContext, readable?: MemorySpace[] | Promise<MemorySpace[]>) {
  const supabase = await createClient();
  // The page's own list when it has one (the rights of every memory are checked once per page).
  const spaces = await (readable ?? myMemorySpaces(supabase, ctx.active.companyId));
  const ids = spaces.map((s) => s.spaceId);
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
  const [{ data: recent }, { count: learnedWeek }, { data: proposals }, { data: requests }, ownerNames, { data: careRows, count: tidied }, { data: gapRows }] = await Promise.all([
    ids.length
      ? supabase
          .from("memory_entries")
          .select("id, space_id, kind, title, content, created_at, source_type, status, author:profiles!memory_entries_author_id_fkey(full_name, email)")
          .in("space_id", ids)
          .order("created_at", { ascending: false })
          .limit(12)
      : Promise.resolve({ data: [] as never[] }),
    // What it knows since this week, however it came: told here, written by hand, learned from a conversation. Not what it
    // wrote itself by putting older facts together.
    ids.length
      ? supabase
          .from("memory_entries")
          .select("id", { count: "exact", head: true })
          .in("space_id", ids)
          .eq("status", "active")
          .gte("created_at", weekAgo)
          .or("source_ref->>via.is.null,source_ref->>via.neq.care")
      : Promise.resolve({ count: 0 }),
    supabase
      .from("memory_suggestions")
      // A contradiction shows the fact it contradicts (read with the viewer's rights).
      .select("id, space_id, kind, title, content, reason, created_at, subject_key, conflict:memory_entries!memory_suggestions_conflicts_with_fkey(id, title, content, subject_key, status)")
      .eq("company_id", ctx.active.companyId)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(20),
    supabase
      .from("client_access_requests")
      .select("id, client_id, requester_id, reason, duration_days, status, created_at, decided_at, expires_at, client:clients(name), requester:profiles!client_access_requests_requester_id_fkey(full_name, email)")
      .eq("company_id", ctx.active.companyId)
      .order("created_at", { ascending: false })
      .limit(30),
    ownerNamesOf(supabase, spaces),
    // What Conscience did by itself this week, and what it would like to know (docs/CONSCIOUSNESS.md §12): RLS shows this
    // person's memories only. Nothing on a database before that migration.
    supabase
      .from("memory_care_log")
      .select("id, action, why, created_at, space_id, kept_id, entry:memory_entries!memory_care_log_entry_id_fkey(content), kept:memory_entries!memory_care_log_kept_id_fkey(content)", { count: "exact" })
      .eq("company_id", ctx.active.companyId)
      .is("undone_at", null)
      .gte("created_at", weekAgo)
      .order("created_at", { ascending: false })
      .limit(20),
    supabase.from("memory_care").select("space_id, gaps").eq("company_id", ctx.active.companyId).neq("gaps", "[]").limit(200),
  ]);
  const where = (spaceId: string) => {
    const s = spaces.find((x) => x.spaceId === spaceId);
    return { kind: s?.kind ?? "company", clientName: ownerNames.get(spaceId) ?? null, spaceId } as ActivityItem["where"];
  };
  const activity: ActivityItem[] = (recent ?? []).map((e) => ({
    id: e.id,
    kind: e.kind,
    title: e.title,
    content: e.content,
    at: e.created_at,
    sourceType: e.source_type,
    status: e.status,
    where: where(e.space_id),
    author: e.author?.full_name ?? e.author?.email ?? null,
  }));
  const allRequests = requests ?? [];
  const replacing = await wouldReplace(supabase, proposals ?? []);
  // Several entries put together make one line.
  const cared = new Map<string, CareItem>();
  for (const r of careRows ?? []) {
    const line = cared.get(r.action === "combined" ? r.kept_id! : r.id);
    if (line) line.before.push(r.entry?.content ?? "");
    else
      cared.set(r.action === "combined" ? r.kept_id! : r.id, {
        id: r.id,
        action: r.action as CareItem["action"],
        before: [r.entry?.content ?? ""],
        now: r.kept?.content ?? null,
        why: r.why,
        at: r.created_at,
        canWrite: spaces.some((s) => s.spaceId === r.space_id && s.canWrite),
        where: where(r.space_id),
      });
  }
  return {
    cared: [...cared.values()],
    // One question per memory, the clients with the most in memory first; only to someone who may write the answer.
    gaps: (gapRows ?? [])
      .flatMap((r) => {
        const space = spaces.find((s) => s.spaceId === r.space_id && s.canWrite);
        const gap = storedGaps(r.gaps).find((g) => g.status === "open");
        return space && gap ? [{ ...gap, facts: space.entryCount, where: where(r.space_id) }] : [];
      })
      .sort((a, b) => b.facts - a.facts)
      .slice(0, 3),
    stats: {
      facts: spaces.reduce((n, s) => n + s.entryCount, 0),
      documents: spaces.reduce((n, s) => n + s.documentCount, 0),
      clients: spaces.filter((s) => s.kind === "client" && s.entryCount + s.documentCount > 0).length,
      learnedThisWeek: learnedWeek ?? 0,
      tidied: tidied ?? 0,
    },
    activity,
    proposals: (proposals ?? []).map(({ conflict, subject_key, ...p }) => ({
      ...p,
      canWrite: spaces.some((s) => s.spaceId === p.space_id && s.canWrite),
      where: where(p.space_id),
      conflict: replacing.get(p.id) ?? (conflict?.status === "active" ? { title: conflict.title, content: conflict.content, sameSubject: Boolean(subject_key) && subject_key === conflict.subject_key } : null),
    })),
    // Requests this person may decide (pending, not their own), and their own requests.
    toDecide: allRequests.filter((r) => r.status === "pending" && r.requester_id !== ctx.user.id),
    mine: allRequests.filter((r) => r.requester_id === ctx.user.id).slice(0, 5),
  };
}
export type ConsciousnessOverview = Awaited<ReturnType<typeof consciousnessOverview>>;

export type ControlLevel = {
  level: MemoryKind | "personal";
  memories: number;
  facts: number;
  documents: number;
  toConfirm: number;
  contradictions: number;
  duplicates: number;
  stale: number;
  /** Entries and passages to index again with the configured model (null: no embeddings provider). */
  toReindex: number | null;
};

export type AttentionEntry = { id: string; title: string; content: string; kind: string; freshAt: string };

export type AttentionItem = {
  type: "contradiction" | "duplicate" | "stale";
  flagId: string | null;
  reason: string;
  spaceId: string;
  canWrite: boolean;
  where: { kind: MemoryKind; clientName: string | null };
  a: AttentionEntry;
  b: AttentionEntry | null;
};

const LEVEL_ORDER: Record<ControlLevel["level"], number> = { personal: 0, company: 1, team: 2, project: 3, client: 4 };

/**
 * The Control Center of the Conscience page (Consciousness 2.0), in one SQL call (`memory_control_center`):
 * per level of memory the viewer may read, real counts; what needs a person (contradictions, duplicates,
 * stale facts); when our maintenance last ran. Read with the viewer's session; the function checks every
 * memory with the viewer's own rights, so nothing about a memory they may not read appears. `spaces` only
 * names the memories (the page's own list). Null on a database before the migration (section hidden).
 */
export async function memoryControlCenter(
  ctx: MemberContext,
  spaces: { spaceId: string; kind: MemoryKind; clientName: string | null }[] | Promise<{ spaceId: string; kind: MemoryKind; clientName: string | null }[]>,
) {
  const supabase = await createClient();
  const model = embeddingsAvailable() ? embeddingModelName() : null;
  // One call: the memories the viewer may read are checked once there, with their own rights.
  const { data, error } = await supabase.rpc("memory_control_center", { p_company: ctx.active.companyId, p_stale: STALE_AFTER_DAYS, p_limit: 12, ...(model ? { p_model: model } : {}) });
  if (error || !data) return null;
  type Raw = {
    levels: { level: string; memories: number; facts: number; documents: number; to_confirm: number; contradictions: number; duplicates: number; stale: number; to_reindex: number | null }[];
    attention: {
      item: string;
      flag_id: string | null;
      reason: string;
      space_id: string;
      can_write: boolean;
      a_id: string;
      a_title: string;
      a_content: string;
      a_kind: string;
      a_date: string;
      b_id: string | null;
      b_title: string | null;
      b_content: string | null;
      b_kind: string | null;
      b_date: string | null;
    }[];
    last_run_at: string | null;
  };
  const raw = data as unknown as Raw;
  const bySpace = new Map((await spaces).map((s) => [s.spaceId, s]));
  const rows: ControlLevel[] = (raw.levels ?? [])
    .map((r) => ({
      level: r.level as ControlLevel["level"],
      memories: Number(r.memories),
      facts: Number(r.facts),
      documents: Number(r.documents),
      toConfirm: Number(r.to_confirm),
      contradictions: Number(r.contradictions),
      duplicates: Number(r.duplicates),
      stale: Number(r.stale),
      // Null when no embeddings provider is configured (nothing to count then).
      toReindex: r.to_reindex === null ? null : Number(r.to_reindex),
    }))
    .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  const items: AttentionItem[] = (raw.attention ?? []).map((r) => {
    const space = bySpace.get(r.space_id);
    return {
      type: r.item as AttentionItem["type"],
      flagId: r.flag_id,
      reason: r.reason,
      spaceId: r.space_id,
      canWrite: r.can_write,
      where: { kind: space?.kind ?? "company", clientName: space?.clientName ?? null },
      a: { id: r.a_id, title: r.a_title, content: r.a_content, kind: r.a_kind, freshAt: r.a_date },
      b: r.b_id ? { id: r.b_id, title: r.b_title ?? "", content: r.b_content ?? "", kind: r.b_kind ?? "note", freshAt: r.b_date ?? r.a_date } : null,
    };
  });
  return { levels: rows, attention: items, lastRunAt: raw.last_run_at ?? null, reindexAvailable: model !== null };
}
export type MemoryControlCenter = NonNullable<Awaited<ReturnType<typeof memoryControlCenter>>>;

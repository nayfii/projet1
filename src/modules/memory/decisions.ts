import type { Where } from "./assistant";

/**
 * What Conscience needs a person for, as one list, the most useful first: a colleague who waits, then what the AI
 * would otherwise get wrong (two values for one subject), then what to keep, what is late, what is written twice and
 * what may have aged, then what it would like to know. The page asks one at a time (docs/CONSCIOUSNESS.md §11).
 */

export type DecisionEntry = { id: string; title: string; content: string; at: string };

export type Decision =
  | { type: "access"; id: string; person: string; client: string; reason: string | null; days: number | null }
  | { type: "conflict"; id: string; where: Where; content: string; conflict: { title: string; content: string; sameSubject: boolean } }
  | { type: "contradiction" | "duplicate"; id: string; where: Where; a: DecisionEntry; b: DecisionEntry }
  | { type: "proposal"; id: string; where: Where; content: string; why: "assistant_claim" | "uncertain" | "promotion" | "asked" }
  | { type: "overdue" | "stale"; id: string; where: Where; entry: DecisionEntry }
  /** Something useful nobody told it yet; `start` begins the sentence that answers. */
  | { type: "gap"; id: string; where: Where; question: string; start: string };

const ORDER: Record<Decision["type"], number> = { access: 0, conflict: 1, contradiction: 2, proposal: 3, overdue: 4, duplicate: 5, stale: 6, gap: 7 };

type Attention = {
  type: "contradiction" | "duplicate" | "stale";
  flagId: string | null;
  spaceId: string;
  canWrite: boolean;
  where: { kind: Where["kind"]; clientName: string | null };
  a: { id: string; title: string; content: string; kind: string; freshAt: string };
  b: { id: string; title: string; content: string; freshAt: string } | null;
};
type Proposal = {
  id: string;
  kind: string;
  content: string;
  reason: string | null;
  canWrite: boolean;
  where: { kind: Where["kind"]; clientName: string | null; spaceId: string };
  conflict: { title: string; content: string; sameSubject: boolean } | null;
};
type Access = {
  id: string;
  reason: string | null;
  duration_days: number | null;
  client: { name: string } | null;
  requester: { full_name: string | null; email: string } | null;
};

type Gap = { id: string; question: string; start: string; where: { kind: Where["kind"]; clientName: string | null; spaceId: string } };

/** Only what this person may decide: something they can read but not change is not a question for them. */
export function decisionsFor(input: { attention: readonly Attention[]; proposals: readonly Proposal[]; access: readonly Access[]; gaps?: readonly Gap[] }): Decision[] {
  const entry = (e: { id: string; title: string; content: string; freshAt: string }): DecisionEntry => ({ id: e.id, title: e.title, content: e.content, at: e.freshAt });
  const out: Decision[] = [];
  for (const r of input.access) out.push({ type: "access", id: r.id, person: r.requester?.full_name ?? r.requester?.email ?? "", client: r.client?.name ?? "", reason: r.reason, days: r.duration_days });
  for (const p of input.proposals) {
    if (!p.canWrite) continue;
    const where: Where = { spaceId: p.where.spaceId, kind: p.where.kind, name: p.where.clientName };
    if (p.conflict) out.push({ type: "conflict", id: p.id, where, content: p.content, conflict: p.conflict });
    else out.push({ type: "proposal", id: p.id, where, content: p.content, why: p.kind === "promotion" ? "promotion" : p.reason === "assistant_claim" || p.reason === "uncertain" ? p.reason : "asked" });
  }
  for (const i of input.attention) {
    if (!i.canWrite) continue;
    const where: Where = { spaceId: i.spaceId, kind: i.where.kind, name: i.where.clientName };
    if (i.type === "stale") out.push({ type: i.a.kind === "task" ? "overdue" : "stale", id: i.a.id, where, entry: entry(i.a) });
    else if (i.b && i.flagId) out.push({ type: i.type, id: i.flagId, where, a: entry(i.a), b: entry(i.b) });
  }
  for (const g of input.gaps ?? []) out.push({ type: "gap", id: g.id, where: { spaceId: g.where.spaceId, kind: g.where.kind, name: g.where.clientName }, question: g.question, start: g.start });
  // A stable sort: inside a kind, the order the records came in.
  return out.map((d, i) => ({ d, i })).sort((x, y) => ORDER[x.d.type] - ORDER[y.d.type] || x.i - y.i).map(({ d }) => d);
}

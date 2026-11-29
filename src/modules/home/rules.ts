/**
 * The home page's daily view (Mission 26, docs/ARCHITECTURE.md §A3 "Daily view"): pure rules shared by our
 * server, the page and the tests. Nothing here reads anything: every item was already read with the person's
 * own session (RLS), from the module that owns it.
 */

/**
 * How many items a list shows at most (every list is bounded; the full lists stay on their own pages).
 * "Aujourd'hui" holds 30 at most (`TODAY_MAX`, its first 8 shown); each source reads 10–40 rows.
 */
export const HOME_LIMITS = {
  attention: 8,
  continue: 6,
  clients: 6,
} as const;

/** A day as YYYY-MM-DD in Paris (the company's day for our French-speaking customers; never the server's UTC day). */
export function dayOf(date: Date, timeZone = "Europe/Paris"): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/** A stored date (YYYY-MM-DD, or an ISO time whose day is kept) when it is one; anything else is not a date. */
export function readDay(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== `${m[1]}-${m[2]}-${m[3]}` ? null : `${m[1]}-${m[2]}-${m[3]}`;
}

/** Days from `today` to `day` (both YYYY-MM-DD): negative when past. */
export function daysBetween(today: string, day: string): number {
  return Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
}

export type DueState = "overdue" | "today" | "soon" | "later";

/** Overdue, today, within the week, or later. */
export function dueState(day: string | null, today: string): DueState | null {
  if (!day) return null;
  const n = daysBetween(today, day);
  return n < 0 ? "overdue" : n === 0 ? "today" : n <= 7 ? "soon" : "later";
}

/** Lower-case, no accents, single spaces: how names are compared ("Hélène  Dupont" = "helene dupont"). */
export function plainName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}' -]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Is a memory task's owner (free text written by a person or the learning: "Olivier", "Olivier Martin") this
 * person? Their full name, or their first name when no other active colleague has the same one — the rule
 * Cendr Meeting uses to assign a report's actions (docs/MEETINGS.md §11.3). A task without an owner concerns
 * its author (`authoredByMe`).
 */
export function concernsMe(input: { owner: string | null; authoredByMe: boolean; myName: string | null; colleagueFirstNames: string[] }): boolean {
  const owner = input.owner ? plainName(input.owner) : "";
  if (!owner) return input.authoredByMe;
  const mine = input.myName ? plainName(input.myName) : "";
  if (!mine) return false;
  if (owner === mine) return true;
  const first = mine.split(" ")[0];
  if (owner !== first) return false;
  return !input.colleagueFirstNames.some((n) => plainName(n).split(" ")[0] === first);
}

/** One thing that is mine to do, with where it comes from (each kind links back to its own page). */
export type TodayItem =
  | { kind: "task"; id: string; title: string; dueOn: string | null; createdAt: string; done: boolean }
  | { kind: "meeting_action"; id: string; title: string; dueText: string | null; dueOn: string | null; createdAt: string; meetingId: string; meetingTitle: string }
  | {
      kind: "memory";
      id: string;
      entryKind: "task" | "deadline";
      title: string;
      dueOn: string | null;
      createdAt: string;
      spaceId: string;
      where: { kind: "company" | "client" | "team" | "project"; name: string | null };
    }
  | { kind: "approval"; id: string; title: string; message: string; expiresAt: string; createdAt: string; workflowId: string }
  | {
      kind: "plugin";
      id: string;
      capability: string;
      provider: string;
      expiresAt: string;
      createdAt: string;
      conversationId: string | null;
      meetingId: string | null;
      sourceTitle: string | null;
    };

/** Approvals and confirmation cards expire: within this many hours they come first. */
export const EXPIRES_SOON_HOURS = 24;

/** The day an item is due, or the day it expires (approvals, cards). */
export function itemDay(item: TodayItem, timeZone?: string): string | null {
  if (item.kind === "approval" || item.kind === "plugin") return dayOf(new Date(item.expiresAt), timeZone);
  return item.dueOn;
}

/**
 * The order of "Aujourd'hui": what expires soon, then what is late, due today, waiting for an answer, due this
 * week, the rest; within a rank, the nearest date, then the newest.
 */
export function sortToday(items: TodayItem[], now: Date, timeZone?: string): TodayItem[] {
  const today = dayOf(now, timeZone);
  const rank = (item: TodayItem) => {
    if (item.kind === "approval" || item.kind === "plugin") return Date.parse(item.expiresAt) - now.getTime() <= EXPIRES_SOON_HOURS * 3_600_000 ? 0 : 3;
    const state = dueState(item.dueOn, today);
    return state === "overdue" ? 1 : state === "today" ? 2 : state === "soon" ? 4 : 5;
  };
  return [...items].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r) return r;
    const da = itemDay(a, timeZone);
    const dbb = itemDay(b, timeZone);
    if (da && dbb && da !== dbb) return da.localeCompare(dbb);
    if (da && !dbb) return -1;
    if (!da && dbb) return 1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

/** What the briefing line says (counts only, from the lists themselves: always true, no model). */
export function briefingCounts(items: TodayItem[], attention: number, now: Date, timeZone?: string) {
  const today = dayOf(now, timeZone);
  const open = items.filter((i) => !(i.kind === "task" && i.done));
  return {
    todo: open.length,
    late: open.filter((i) => i.kind !== "approval" && i.kind !== "plugin" && dueState(i.dueOn, today) === "overdue").length,
    dueToday: open.filter((i) => itemDay(i, timeZone) === today).length,
    waiting: open.filter((i) => i.kind === "approval" || i.kind === "plugin").length,
    attention,
  };
}

/** A recent piece of work to continue, newest first (conversations: the sidebar's own list). */
export type ContinueItem =
  | { kind: "conversation"; id: string; title: string | null; at: string; clientName: string | null; shared: boolean }
  | { kind: "meeting"; id: string; title: string; at: string; status: string }
  | { kind: "document"; id: string; title: string; at: string; spaceId: string }
  | { kind: "artifact"; id: string; title: string; at: string; conversationId: string; artifactKind: string };

/** The newest pieces of work across kinds, at most `limit`, with at most `perKind` of each (one kind never fills it). */
export function mixRecent(items: ContinueItem[], limit: number, perKind = 3): ContinueItem[] {
  const count = new Map<string, number>();
  return [...items]
    .sort((a, b) => b.at.localeCompare(a.at))
    .filter((item) => {
      const n = count.get(item.kind) ?? 0;
      if (n >= perKind) return false;
      count.set(item.kind, n + 1);
      return true;
    })
    .slice(0, limit);
}

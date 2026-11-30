import { describe, expect, it } from "vitest";
import { briefingCounts, concernsMe, dayOf, dueState, mixRecent, plainName, readDay, sortToday, type ContinueItem, type TodayItem } from "@/modules/home/rules";
import { companyTodos } from "@/modules/organizations/company-todos";
import { PROVIDERS } from "@/modules/integrations/providers";

/** The home page's daily view (Mission 26): the pure rules behind "Aujourd'hui", "À regarder" and "Reprendre". */

const now = new Date("2026-11-29T09:00:00Z");
const task = (id: string, dueOn: string | null, createdAt = "2026-11-20T10:00:00Z"): TodayItem => ({ kind: "task", id, title: id, dueOn, createdAt, done: false });
const approval = (id: string, expiresAt: string): TodayItem => ({ kind: "approval", id, title: "Relances", message: "", expiresAt, createdAt: "2026-11-28T10:00:00Z", workflowId: "w" });

describe("days", () => {
  it("reads a stored day, refuses what is not one", () => {
    expect(readDay("2026-12-01")).toBe("2026-12-01");
    expect(readDay("2026-12-01T08:00:00Z")).toBe("2026-12-01");
    expect(readDay("vendredi")).toBeNull();
    expect(readDay("2026-02-30")).toBeNull();
    expect(readDay(42)).toBeNull();
  });

  it("counts the day in Paris, not the server's UTC day", () => {
    expect(dayOf(new Date("2026-11-29T23:30:00Z"))).toBe("2026-11-30");
    expect(dayOf(new Date("2026-06-30T22:30:00Z"))).toBe("2026-07-01");
  });

  it("tells late, today, this week and later apart", () => {
    expect(dueState("2026-11-28", "2026-11-29")).toBe("overdue");
    expect(dueState("2026-11-29", "2026-11-29")).toBe("today");
    expect(dueState("2026-12-06", "2026-11-29")).toBe("soon");
    expect(dueState("2026-12-07", "2026-11-29")).toBe("later");
    expect(dueState(null, "2026-11-29")).toBeNull();
  });
});

describe("whose task", () => {
  const base = { authoredByMe: false, myName: "Olivier Martin", colleagueFirstNames: [] as string[] };
  it("is mine by my full name, without accents or case mattering", () => {
    expect(concernsMe({ ...base, owner: "olivier  martin" })).toBe(true);
    expect(plainName("Hélène  DUPONT")).toBe("helene dupont");
    expect(concernsMe({ ...base, myName: "Hélène Dupont", owner: "Helene Dupont" })).toBe(true);
  });
  it("is mine by my first name only when no active colleague shares it (the meetings' rule)", () => {
    expect(concernsMe({ ...base, owner: "Olivier" })).toBe(true);
    expect(concernsMe({ ...base, owner: "Olivier", colleagueFirstNames: ["Olivier Durand"] })).toBe(false);
  });
  it("is a colleague's when it names them, even if I wrote it; mine when it names nobody and I wrote it", () => {
    expect(concernsMe({ ...base, owner: "Nathalie", authoredByMe: true })).toBe(false);
    expect(concernsMe({ ...base, owner: null, authoredByMe: true })).toBe(true);
    expect(concernsMe({ ...base, owner: null, authoredByMe: false })).toBe(false);
    expect(concernsMe({ ...base, myName: null, owner: "Olivier" })).toBe(false);
  });
});

describe("the order of Aujourd'hui", () => {
  it("puts what expires soon first, then late, today, waiting, this week, the rest (newest first)", () => {
    const items = [
      task("later", null, "2026-11-21T10:00:00Z"),
      task("newer", null, "2026-11-28T10:00:00Z"),
      task("week", "2026-12-03"),
      approval("waiting", "2026-12-04T10:00:00Z"),
      task("today", "2026-11-29"),
      task("late", "2026-11-27"),
      approval("soon", "2026-11-29T20:00:00Z"),
    ];
    expect(sortToday(items, now).map((i) => i.id)).toEqual(["soon", "late", "today", "waiting", "week", "newer", "later"]);
  });

  it("counts the briefing from the same items: to do, late, due today, waiting, to look at", () => {
    const items = [task("a", "2026-11-27"), task("b", "2026-11-29"), approval("c", "2026-11-29T20:00:00Z"), task("d", null)];
    expect(briefingCounts(items, 2, now)).toEqual({ todo: 4, late: 1, dueToday: 2, waiting: 1, attention: 2 });
  });
});

describe("Reprendre", () => {
  it("mixes kinds by date, at most three of one kind", () => {
    const at = (h: number) => `2026-11-29T0${h}:00:00Z`;
    const items: ContinueItem[] = [
      ...[1, 2, 3, 4, 5].map((h): ContinueItem => ({ kind: "conversation", id: `c${h}`, title: null, at: at(h), clientName: null, shared: false })),
      { kind: "meeting", id: "m", title: "Revue", at: at(0), status: "ready" },
    ];
    expect(mixRecent(items, 6).map((i) => i.id)).toEqual(["c5", "c4", "c3", "m"]);
  });
});

describe("the administration's À faire (shared with the home page)", () => {
  it("lists what the scopes show, nothing when all is well", () => {
    expect(companyTodos({ pendingTools: 0, credits: { used: 10, limit: 100 }, video: null, nearLimit: [], seats: { limit: 10, active: 3 } })).toEqual([]);
    const todos = companyTodos({ pendingTools: 2, credits: { used: 85, limit: 100 }, video: { used: 10, limit: 10 }, nearLimit: ["Olivier"], seats: { limit: 3, active: 3 } });
    expect(todos.map((t) => [t.key, t.text])).toEqual([
      ["tools", "todo.tools"],
      ["credits", "todo.creditsLow"],
      ["video", "todo.videoOut"],
      ["people", "todo.people"],
      ["seats", "todo.seats"],
    ]);
    expect(todos.find((t) => t.key === "credits")?.values).toEqual({ percent: 85 });
  });
  it("never shows what a scope hides (no credits read: no credits line; no members scope: no seats line)", () => {
    expect(companyTodos({ pendingTools: 0, credits: null, video: null, nearLimit: [], seats: null })).toEqual([]);
  });
});

describe("the home page reads only the person's own mail and calendar, through the registry", () => {
  it("registers the home use on mail and calendar reads only (never a write)", () => {
    const home = Object.values(PROVIDERS).flatMap((p) => p.capabilities.filter((c) => c.uses.includes("home")));
    expect(home.map((c) => c.id).sort()).toEqual(["calendar.events", "gmail.search", "outlook.search", "outlook_calendar.events", "sim_mail.search"]);
    expect(home.every((c) => c.kind === "read" && (c.data === "email" || c.data === "calendar") && !c.shared)).toBe(true);
  });
});

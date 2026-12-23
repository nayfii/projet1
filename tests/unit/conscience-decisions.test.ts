import { describe, expect, it } from "vitest";
import { decisionsFor } from "@/modules/memory/decisions";

const where = { kind: "client" as const, clientName: "Atlas", spaceId: "s" };
const entry = (id: string, kind = "fact") => ({ id, title: id, content: id, kind, freshAt: "2026-12-01T00:00:00Z" });
const attention = (type: "contradiction" | "duplicate" | "stale", id: string, over = {}) => ({ type, flagId: type === "stale" ? null : `flag-${id}`, spaceId: "s", canWrite: true, where, a: entry(id), b: type === "stale" ? null : entry(`${id}-b`), ...over });
const proposal = (id: string, reason: string | null, over = {}) => ({ id, kind: "new_entry", content: id, reason, canWrite: true, where, conflict: null, ...over });

describe("What Conscience asks a person", () => {
  it("asks the most useful first: someone waiting, two truths, what to keep, what is late, what is twice, what aged", () => {
    const list = decisionsFor({
      attention: [attention("stale", "old"), attention("duplicate", "twice"), attention("contradiction", "two"), attention("stale", "late", { a: entry("late", "task") })],
      proposals: [proposal("claim", "assistant_claim"), proposal("clash", "conflict", { conflict: { title: "", content: "x", sameSubject: true } }), proposal("lesson", null, { kind: "promotion" }), proposal("asked", null)],
      access: [{ id: "bob", reason: null, duration_days: 7, client: { name: "Vega" }, requester: { full_name: null, email: "bob@x.fr" } }],
    });
    expect(list.map((d) => `${d.type}:${d.id}`)).toEqual(["access:bob", "conflict:clash", "contradiction:flag-two", "proposal:claim", "proposal:lesson", "proposal:asked", "overdue:late", "duplicate:flag-twice", "stale:old"]);
    expect(list.flatMap((d) => (d.type === "proposal" ? [d.why] : []))).toEqual(["assistant_claim", "promotion", "asked"]);
    expect(list[0]).toMatchObject({ person: "bob@x.fr", client: "Vega", days: 7 });
  });

  it("never asks someone what they may not decide", () => {
    expect(decisionsFor({ attention: [attention("contradiction", "x", { canWrite: false }), attention("stale", "y", { canWrite: false })], proposals: [proposal("promotion", null, { kind: "promotion", canWrite: false })], access: [] })).toEqual([]);
  });

  it("an old proposal shows the value it would replace, whatever it was proposed for (flaw hunt, 2026-12-23)", () => {
    const newer = { title: "Budget", content: "52 000 €", sameSubject: true };
    expect(decisionsFor({ attention: [], proposals: [proposal("48 000 €", "uncertain", { conflict: newer })], access: [] })).toMatchObject([{ type: "conflict", conflict: newer }]);
  });
});

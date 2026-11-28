import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import fr from "../../messages/fr.json";
import en from "../../messages/en.json";
import { createDraftSaver, type SaveOutcome } from "@/modules/workflows/draft-saver";
import { addStep, arrange, removeItems, sameSteps } from "@/modules/workflows/editing";
import { GRID, validateGraph, type WfGraph } from "@/modules/workflows/graph";
import { historyReducer, initialHistory } from "@/modules/workflows/history";
import { applyOps, linkAllowed } from "@/modules/workflows/ops";
import { templateGraph, TEMPLATES } from "@/modules/workflows/templates";

/**
 * The workflow editor's rules (ui/editor.tsx and the copilot's changes): steps never land on each
 * other, links stay valid, one change is one undo, the autosave never overwrites nor runs an old draft.
 */

const g = (nodes: [string, string, number?][], edges: [string, string, string?][]): WfGraph => ({
  nodes: nodes.map(([id, type, row], i) => ({ id, type, position: { x: 0, y: (row ?? i) * GRID.row }, config: {} })),
  edges: edges.map(([source, target, handle], i) => ({ id: `e${i}`, source, target, handle: handle ?? "out" })),
});
const chain = g([["n1", "trigger.manual"], ["n2", "ai.summarize"], ["n3", "ai.extract"], ["n4", "action.memory_entry"]], [["n1", "n2"], ["n2", "n3"], ["n3", "n4"]]);

/** Two steps overlap when their boxes (240 × 80) meet. */
function overlaps(graph: WfGraph): string[] {
  const out: string[] = [];
  for (const a of graph.nodes) for (const b of graph.nodes) {
    if (a.id >= b.id) continue;
    if (Math.abs(a.position.x - b.position.x) < 240 && Math.abs(a.position.y - b.position.y) < 80) out.push(`${a.id}/${b.id}`);
  }
  return out;
}

describe("adding a step never puts it on top of another (bug: the copilot and the library stacked steps)", () => {
  it("inserting in the middle of a chain moves what follows down a row", () => {
    const { graph } = applyOps(chain, [{ op: "add_node", type: "ai.generate", after: "n1", config: {} }]);
    expect(overlaps(graph)).toEqual([]);
    expect(graph.nodes.find((n) => n.id === "n2")!.position.y).toBe(2 * GRID.row);
    expect(graph.nodes.find((n) => n.id === "n1")!.position.y).toBe(0);
    expect(validateGraph(graph).filter((i) => i.code !== "missing_field")).toEqual([]);
  });
  it("the copilot's morning digest on a template: three steps added, nothing overlaps", () => {
    const template = templateGraph("meeting_minutes", "fr")!;
    const { graph, applied } = applyOps(template, [
      { op: "update_node", id: "n1", type: "trigger.schedule", config: { frequency: "weekdays", time: "08:00" } },
      { op: "add_node", id: "mail", type: "app.search_email", after: "n1", config: {} },
      { op: "add_node", id: "digest", type: "ai.summarize", after: "mail", config: {} },
    ]);
    expect(applied).toBe(3);
    expect(overlaps(graph)).toEqual([]);
  });
  it("from the library: after the chosen step and exit, or dropped where the person let go", () => {
    const branch = g([["n1", "trigger.manual"], ["n2", "logic.condition"], ["n3", "ai.generate"]], [["n1", "n2"], ["n2", "n3", "true"]]);
    const no = addStep(branch, "ai.summarize", { anchor: { id: "n2", handle: "false" } })!;
    expect(no.graph.edges.find((e) => e.target === no.id)).toMatchObject({ source: "n2", handle: "false" });
    expect(overlaps(no.graph)).toEqual([]);
    const dropped = addStep(branch, "ai.classify", { position: { x: 600.4, y: 33.7 } })!;
    expect(dropped.graph.nodes.find((n) => n.id === dropped.id)!.position).toEqual({ x: 600, y: 34 });
    expect(dropped.graph.edges).toHaveLength(branch.edges.length);
    expect(addStep(branch, "trigger.document", {})).toBeNull();
  });
  it("a trigger from the library replaces the trigger, keeping its links", () => {
    const changed = addStep(chain, "trigger.schedule", { anchor: { id: "n3" } })!;
    expect(changed.id).toBe("n1");
    expect(changed.graph.nodes.filter((n) => n.type.startsWith("trigger."))).toHaveLength(1);
    expect(changed.graph.nodes.find((n) => n.id === "n1")!.type).toBe("trigger.schedule");
    expect(changed.graph.edges).toEqual(chain.edges);
  });
  it("Organiser lines every template up without overlaps", () => {
    for (const t of TEMPLATES) expect(overlaps(arrange(templateGraph(t.key, "fr")!))).toEqual([]);
  });
});

describe("links (bug: a link could not be removed; the copilot could link into the trigger)", () => {
  it("refuses a link into the trigger, to itself, twice, or closing a loop", () => {
    expect(linkAllowed(chain, "n2", "n1")).toBe(false);
    expect(linkAllowed(chain, "n2", "n2")).toBe(false);
    expect(linkAllowed(chain, "n1", "n2")).toBe(false);
    expect(linkAllowed(chain, "n4", "n2")).toBe(false);
    expect(linkAllowed(chain, "n2", "n4")).toBe(true);
    expect(linkAllowed(chain, "n2", "n4", "true")).toBe(false);
    expect(applyOps(chain, [{ op: "connect", source: "n4", target: "n2", handle: "out" }]).rejected).toBe(1);
  });
  it("removing steps and links is one change; the trigger stays; a step in the middle leaves the chain linked", () => {
    const next = removeItems(chain, ["n1", "n3"], ["e0"]);
    expect(next.nodes.map((n) => n.id)).toEqual(["n1", "n2", "n4"]);
    expect(next.edges.map((e) => `${e.source}>${e.target}`)).toEqual(["n2>n4"]);
    expect(removeItems(chain, ["n1"], [])).toBe(chain);
    expect(removeItems(chain, ["n2", "n3"]).edges.map((e) => `${e.source}>${e.target}`)).toEqual(["n1>n4"]);
    expect(validateGraph(removeItems(chain, ["n3"])).filter((i) => i.code !== "missing_field")).toEqual([]);
  });
  it("joining the neighbours of a removed step never doubles a link, and link ids stay unique", () => {
    const diamond = g([["n1", "trigger.manual"], ["n2", "ai.summarize"], ["n3", "ai.generate"]], [["n1", "n2"], ["n2", "n3"], ["n1", "n3"]]);
    const { graph } = applyOps(diamond, [{ op: "remove_node", id: "n2" }]);
    expect(graph.edges.filter((e) => e.source === "n1" && e.target === "n3")).toHaveLength(1);
    const again = applyOps(chain, [{ op: "add_node", type: "ai.generate", after: "n1", config: {} }, { op: "remove_node", id: "n5" }, { op: "add_node", type: "ai.generate", after: "n1", config: {} }]).graph;
    expect(new Set(again.edges.map((e) => e.id)).size).toBe(again.edges.length);
  });
});

describe("undo / redo (bug: a change was recorded twice when React replayed it)", () => {
  it("a change is one step back, also when the reducer runs twice", () => {
    const start = initialHistory(chain);
    const moved = { ...chain, nodes: chain.nodes.map((n) => (n.id === "n2" ? { ...n, position: { x: 50, y: 140 } } : n)) };
    const action = { type: "commit" as const, graph: (current: WfGraph) => (current === chain ? moved : current) };
    const once = historyReducer(start, action);
    expect(historyReducer(start, action)).toEqual(once);
    expect(once.past).toEqual([chain]);
    const back = historyReducer(once, { type: "undo" });
    expect(back.graph).toBe(chain);
    expect(historyReducer(back, { type: "redo" }).graph).toBe(moved);
  });
  it("a drag is previewed while it moves, then recorded once from where it started", () => {
    let h = initialHistory(chain);
    const at = (y: number) => ({ ...chain, nodes: chain.nodes.map((n) => (n.id === "n4" ? { ...n, position: { x: 0, y } } : n)) });
    h = historyReducer(h, { type: "preview", graph: at(500) });
    h = historyReducer(h, { type: "preview", graph: at(520) });
    h = historyReducer(h, { type: "commit", graph: at(540), before: chain });
    expect(h.past).toEqual([chain]);
    expect(historyReducer(h, { type: "undo" }).graph).toBe(chain);
  });
  it("the draft and the version that runs are compared on steps, settings and links, not positions", () => {
    const moved = { ...chain, nodes: chain.nodes.map((n) => ({ ...n, position: { x: 9, y: 9 }, config: { b: 1, a: 2 } })) };
    const reordered = { ...chain, nodes: chain.nodes.map((n) => ({ ...n, config: { a: 2, b: 1 } })) };
    expect(sameSteps(moved, reordered)).toBe(true);
    expect(sameSteps(chain, removeItems(chain, [], ["e2"]))).toBe(false);
  });
});

describe("autosave of the draft (bug: overlapping saves were refused as a conflict; a test could run an older draft)", () => {
  const deferred = () => {
    let resolve!: (v: SaveOutcome) => void;
    const promise = new Promise<SaveOutcome>((r) => (resolve = r));
    return { promise, resolve };
  };
  it("saves one at a time, always the latest, and flush waits for the save in flight", async () => {
    const calls: string[] = [];
    const gates: ReturnType<typeof deferred>[] = [];
    const saver = createDraftSaver<string>({
      initial: "a",
      save: (value) => {
        calls.push(value);
        const d = deferred();
        gates.push(d);
        return d.promise;
      },
    });
    saver.set("b");
    const first = saver.flush();
    await Promise.resolve();
    saver.set("c");
    saver.set("d");
    let done = false;
    const second = saver.flush().then((ok) => (done = ok));
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual(["b"]);
    gates[0].resolve("ok");
    await new Promise((r) => setTimeout(r, 0));
    // "c" was replaced by "d" before its turn: only the latest is saved, after "b".
    expect(calls).toEqual(["b", "d"]);
    expect(done).toBe(false);
    gates[1].resolve("ok");
    await Promise.all([first, second]);
    expect(done).toBe(true);
    expect(saver.dirty()).toBe(false);
    saver.set("d");
    await saver.flush();
    expect(calls).toEqual(["b", "d"]);
  });
  it("a conflict stops the autosave (nothing is overwritten); an error is tried again", async () => {
    const outcomes: SaveOutcome[] = ["error", "ok", "conflict"];
    const states: string[] = [];
    const saver = createDraftSaver<number>({ initial: 0, save: async () => outcomes.shift()!, onState: (s) => states.push(s) });
    saver.set(1);
    expect(await saver.flush()).toBe(false);
    expect(saver.dirty()).toBe(true);
    expect(await saver.flush()).toBe(true);
    saver.set(2);
    expect(await saver.flush()).toBe(false);
    saver.set(3);
    expect(await saver.flush()).toBe(false);
    expect(states).toEqual(["saving", "error", "saving", "saved", "saving", "conflict"]);
  });
});

describe("the workflows texts (bug: a description with {{…}} broke the message)", () => {
  it("every message of the editor parses, in French and English", () => {
    const keys = (obj: object, prefix = ""): string[] => Object.entries(obj).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
    for (const [locale, messages] of [["fr", fr], ["en", en]] as const) {
      const broken: string[] = [];
      const t = createTranslator({ locale, messages, namespace: "workflows", onError: (e) => e.code === "INVALID_MESSAGE" && broken.push(e.message) });
      for (const key of keys(messages.workflows)) t(key as never, { count: 1, version: 1, when: "", step: "", exit: "" } as never);
      expect(broken).toEqual([]);
    }
    expect(createTranslator({ locale: "fr", messages: fr, namespace: "workflows" })("desc.logic_set")).toContain("{{vars.nom}}");
  });
});

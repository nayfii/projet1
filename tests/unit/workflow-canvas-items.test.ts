import { describe, expect, it } from "vitest";
import { setStepConfig } from "@/modules/workflows/editing";
import type { WfGraph } from "@/modules/workflows/graph";
import { itemCache, structureCache } from "@/modules/workflows/ui/canvas-items";

/**
 * The workflow editor keeps each step and link on the canvas as the same object while nothing about it changed, so
 * React Flow redraws only what changed (PERFORMANCE_BASELINE §7.25): a drag moves one step, typing changes one step.
 */
const graph = (): WfGraph => ({
  nodes: ["t", "a", "b"].map((id, i) => ({ id, type: i === 0 ? "trigger.manual" : "logic.set", position: { x: 0, y: i * 100 }, config: { name: id } })),
  edges: [
    { id: "e1", source: "t", target: "a", handle: "out" },
    { id: "e2", source: "a", target: "b", handle: "out" },
  ],
});
const moved = (g: WfGraph, id: string): WfGraph => ({ ...g, nodes: g.nodes.map((n) => (n.id === id ? { ...n, position: { x: 50, y: 50 } } : n)) });

describe("canvas items", () => {
  it("keeps an item while its inputs are the same, makes a new one when one changes, forgets items that are gone", () => {
    const cache = itemCache<{ id: string }>();
    let made = 0;
    const pass = (items: [string, unknown][]) => {
      const out = items.map(([id, dep]) => cache.get(id, [dep], () => ({ id, n: ++made })));
      cache.done();
      return out;
    };
    const first = pass([["a", 1], ["b", 1]]);
    const second = pass([["a", 1], ["b", 2]]);
    expect(second[0]).toBe(first[0]);
    expect(second[1]).not.toBe(first[1]);
    pass([["a", 1]]);
    // "b" was not asked for in the last pass: it is made again.
    expect(pass([["a", 1], ["b", 2]])[1]).not.toBe(second[1]);
  });

  it("the structure stays the same object while only positions change, and follows a change of settings or links", () => {
    const of = structureCache();
    const g = graph();
    const s = of(g);
    expect(of(moved(g, "a"))).toBe(s);
    const edited = setStepConfig(g, "a", { name: "z" });
    expect(of(edited)).toBe(edited);
    const relinked = { ...edited, edges: edited.edges.slice(0, 1) };
    expect(of(relinked)).toBe(relinked);
    expect(of({ ...relinked, settings: { budget: 3 } })).not.toBe(relinked);
  });

  it("changing a step's settings changes that step only: the other steps and the links stay the same objects", () => {
    const g = graph();
    const edited = setStepConfig(g, "a", { name: "z" });
    expect(edited.edges).toBe(g.edges);
    expect(edited.nodes[0]).toBe(g.nodes[0]);
    expect(edited.nodes[2]).toBe(g.nodes[2]);
    expect(edited.nodes[1]).not.toBe(g.nodes[1]);
  });
});

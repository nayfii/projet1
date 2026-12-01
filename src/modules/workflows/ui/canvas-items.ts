import type { WfGraph } from "../graph";

/**
 * Keeps each canvas item (a step, a link) as the same object while what it is made from is the same, so
 * React Flow only redraws the items that changed: a drag moves one step, typing changes one step's settings
 * (PERFORMANCE_BASELINE §7.25: every step on the canvas was drawn again on each move and each key).
 * `get` during a pass, then `done` to forget the items that are gone. Held once per editor (`useState`).
 */
export function itemCache<T>() {
  let previous = new Map<string, { deps: readonly unknown[]; item: T }>();
  let next = new Map<string, { deps: readonly unknown[]; item: T }>();
  return {
    get(id: string, deps: readonly unknown[], make: () => T): T {
      const hit = previous.get(id);
      const item = hit && hit.deps.length === deps.length && hit.deps.every((d, i) => Object.is(d, deps[i])) ? hit.item : make();
      next.set(id, { deps, item });
      return item;
    },
    done() {
      previous = next;
      next = new Map();
    },
  };
}

/**
 * The graph as far as its steps, links and settings go: the same object as long as only positions change
 * (dragging a step, arranging), so what depends on the steps alone (the problems, the variables, the draft
 * compared with the version that runs) is not worked out again on every move. Positions in it may be old.
 */
export function structureCache() {
  let last: WfGraph | null = null;
  return (graph: WfGraph): WfGraph => {
    if (last && sameStructure(last, graph)) return last;
    last = graph;
    return graph;
  };
}

function sameStructure(a: WfGraph, b: WfGraph): boolean {
  if (a === b) return true;
  if (a.edges !== b.edges || a.settings !== b.settings || a.nodes.length !== b.nodes.length) return false;
  return a.nodes.every((n, i) => {
    const m = b.nodes[i];
    return n.id === m.id && n.type === m.type && n.config === m.config;
  });
}

import { GRID, type WfGraph, type WfNode, type WfSettings } from "./graph";
import { handlesOf, nodeDef } from "./nodes";
import { applyOps } from "./ops";

/**
 * What the editor does to a workflow, as plain functions (shared rules with the copilot's changes in
 * ops.ts, tested in tests/unit/workflows-editor.test.ts): add a step where the person asked, remove
 * steps and links in one change, arrange the canvas, tell whether the draft differs from the version
 * that runs.
 */

export const isTrigger = (n: WfNode) => nodeDef(n.type)?.category === "trigger";

/** Where a new step goes: after this step, through this exit (between it and what followed). */
export type Anchor = { id: string; handle?: string };

/** The step a new one follows when none is chosen: the lowest one at the end of a path. */
export function lastStep(graph: WfGraph): WfNode | undefined {
  const ends = graph.nodes.filter((n) => !graph.edges.some((e) => e.source === n.id));
  return [...(ends.length ? ends : graph.nodes)].sort((a, b) => b.position.y - a.position.y || a.position.x - b.position.x)[0];
}

/**
 * Adds a step of `type`: after `anchor` (the steps below move down a row, so nothing overlaps), or at
 * `position` (dropped on the canvas, not linked yet). A trigger replaces the workflow's trigger (one per
 * workflow), keeping its links. Returns null for a type that cannot be added.
 */
export function addStep(graph: WfGraph, type: string, where: { anchor?: Anchor | null; position?: { x: number; y: number } }): { graph: WfGraph; id: string } | null {
  const def = nodeDef(type);
  if (!def || def.status !== "available") return null;
  if (def.category === "trigger") {
    const trigger = graph.nodes.find(isTrigger);
    if (trigger) {
      if (trigger.type === type) return { graph, id: trigger.id };
      return { graph: { ...graph, nodes: graph.nodes.map((n) => (n.id === trigger.id ? { ...n, type, config: {} } : n)) }, id: trigger.id };
    }
  }
  const known = new Set(graph.nodes.map((n) => n.id));
  const anchor = def.category === "trigger" || where.position ? null : (where.anchor ?? null);
  const result = applyOps(graph, [{ op: "add_node", type, config: {}, ...(anchor ? { after: anchor.id, handle: anchor.handle } : {}) }]);
  const added = result.graph.nodes.find((n) => !known.has(n.id));
  if (!added) return null;
  if (where.position) added.position = { x: Math.round(where.position.x), y: Math.round(where.position.y) };
  else if (def.category === "trigger") added.position = { x: graph.nodes[0]?.position.x ?? 0, y: Math.min(GRID.row, ...graph.nodes.map((n) => n.position.y)) - GRID.row };
  return { graph: result.graph, id: added.id };
}

/**
 * Removes steps (never the trigger) and links, as one change (one undo). A step in the middle of a
 * chain leaves its neighbours linked, as the copilot's removals do.
 */
export function removeItems(graph: WfGraph, nodeIds: Iterable<string>, edgeIds: Iterable<string> = []): WfGraph {
  const nodes = [...new Set(nodeIds)].filter((id) => graph.nodes.some((n) => n.id === id && !isTrigger(n)));
  const edges = new Set(edgeIds);
  if (nodes.length === 0 && !graph.edges.some((e) => edges.has(e.id))) return graph;
  const unlinked = { ...graph, edges: graph.edges.filter((e) => !edges.has(e.id)) };
  return nodes.length ? applyOps(unlinked, nodes.map((id) => ({ op: "remove_node" as const, id }))).graph : unlinked;
}

/** A copy of a step, a little lower and to the right, not linked (never the trigger). */
export function duplicateStep(graph: WfGraph, id: string): { graph: WfGraph; id: string } | null {
  const node = graph.nodes.find((n) => n.id === id);
  if (!node || isTrigger(node)) return null;
  let i = graph.nodes.length + 1;
  while (graph.nodes.some((n) => n.id === `n${i}`)) i++;
  const copy: WfNode = { ...node, id: `n${i}`, position: { x: node.position.x + 40, y: node.position.y + 40 }, config: structuredClone(node.config) };
  return { graph: { ...graph, nodes: [...graph.nodes, copy] }, id: copy.id };
}

/** "Organiser": one row per step from the trigger, the steps of a row side by side, centred. */
export function arrange(graph: WfGraph): WfGraph {
  const trigger = graph.nodes.find(isTrigger);
  if (!trigger) return graph;
  const depth = new Map<string, number>([[trigger.id, 0]]);
  const queue = [trigger.id];
  while (queue.length) {
    const id = queue.shift()!;
    for (const e of graph.edges) {
      if (e.source !== id || depth.has(e.target)) continue;
      depth.set(e.target, depth.get(id)! + 1);
      queue.push(e.target);
    }
  }
  // Steps not linked yet go on a row of their own, below the others.
  const loose = Math.max(0, ...depth.values()) + 1;
  const rows = new Map<number, string[]>();
  for (const n of graph.nodes) {
    const d = depth.get(n.id) ?? loose;
    rows.set(d, [...(rows.get(d) ?? []), n.id]);
  }
  // Within a row, keep the order the steps had left to right.
  for (const ids of rows.values()) ids.sort((a, b) => graph.nodes.find((n) => n.id === a)!.position.x - graph.nodes.find((n) => n.id === b)!.position.x);
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      const d = depth.get(n.id) ?? loose;
      const row = rows.get(d)!;
      return { ...n, position: { x: (row.indexOf(n.id) - (row.length - 1) / 2) * GRID.column, y: d * GRID.row } };
    }),
  };
}

/** A value written the same way whatever the order of its keys (the database reorders them). */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>)
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Whether two graphs do the same thing: same steps, settings, links and run limits (where steps sit aside). */
export function sameSteps(a: WfGraph, b: WfGraph): boolean {
  const steps = (g: WfGraph) => canonical(g.nodes.map((n) => ({ id: n.id, type: n.type, config: n.config })).sort((x, y) => x.id.localeCompare(y.id)));
  const links = (g: WfGraph) => g.edges.map((e) => `${e.source}>${e.target}:${e.handle}`).sort().join("|");
  return steps(a) === steps(b) && links(a) === links(b) && canonical(a.settings ?? {}) === canonical(b.settings ?? {});
}

/** A step's settings changed: links leaving by an exit it no longer has (an error branch turned off) go. */
export function setStepConfig(graph: WfGraph, id: string, config: Record<string, unknown>): WfGraph {
  const nodes = graph.nodes.map((n) => (n.id === id ? { ...n, config } : n));
  const node = nodes.find((n) => n.id === id);
  if (!node) return graph;
  const exits = handlesOf(node);
  const edges = graph.edges.filter((e) => e.source !== id || exits.includes(e.handle));
  // The links stay the same list when none goes (typing in a step's settings changes that step only).
  return { ...graph, nodes, edges: edges.length === graph.edges.length ? graph.edges : edges };
}

/** The workflow's run settings (budget, steps, approval of sensitive actions); empty values are removed. */
export function setRunSettings(graph: WfGraph, patch: Partial<WfSettings>): WfGraph {
  const merged: Record<string, unknown> = { ...graph.settings, ...patch };
  const settings = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== undefined && v !== null && v !== false)) as WfSettings;
  const { settings: _old, ...rest } = graph;
  void _old;
  return Object.keys(settings).length ? { ...rest, settings } : rest;
}

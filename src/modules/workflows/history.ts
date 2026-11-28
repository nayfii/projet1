import type { WfGraph } from "./graph";

/**
 * The editor's undo / redo, as a reducer (one state, so a change is recorded once, also when React
 * replays an update). "commit" is a change that can be undone; "preview" shows a change in progress
 * (a step being dragged) without recording it; "commit" with `before` records the drag as one change.
 */

export type History = { graph: WfGraph; past: WfGraph[]; future: WfGraph[] };
type Next = WfGraph | ((current: WfGraph) => WfGraph);
export type HistoryAction = { type: "commit"; graph: Next; before?: WfGraph } | { type: "preview"; graph: Next } | { type: "undo" } | { type: "redo" };

const LIMIT = 50;

const resolve = (next: Next, current: WfGraph) => (typeof next === "function" ? next(current) : next);

export function initialHistory(graph: WfGraph): History {
  return { graph, past: [], future: [] };
}

export function historyReducer(state: History, action: HistoryAction): History {
  switch (action.type) {
    case "commit": {
      const graph = resolve(action.graph, state.graph);
      const before = action.before ?? state.graph;
      if (graph === before) return state.graph === graph ? state : { ...state, graph };
      return { graph, past: [...state.past.slice(-(LIMIT - 1)), before], future: [] };
    }
    case "preview": {
      const graph = resolve(action.graph, state.graph);
      return graph === state.graph ? state : { ...state, graph };
    }
    case "undo": {
      if (!state.past.length) return state;
      return { graph: state.past[state.past.length - 1], past: state.past.slice(0, -1), future: [state.graph, ...state.future] };
    }
    case "redo": {
      if (!state.future.length) return state;
      return { graph: state.future[0], past: [...state.past, state.graph], future: state.future.slice(1) };
    }
  }
}

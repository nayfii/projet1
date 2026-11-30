import { fillKnown, type RunScope, type WfGraph, type WfNode } from "./graph";
import { nodeDef, WORKFLOW_LIMITS } from "./nodes";

/**
 * What an approval shows the person asked (docs/WORKFLOWS.md "Approvals"): the next action(s) of the
 * run with the inputs they will receive — as far as the run knows them now (a value from a step that
 * has not run yet stays `{{steps.n5.text}}`) — and, per value, the passages Hide finds sensitive (the
 * screen blurs them until clicked). Pure: shared by the engine and the tests.
 */

export type PreviewSpan = { start: number; end: number; category: string };
export type PreviewField = { key: string; value: string; spans?: PreviewSpan[] };
export type ActionPreview = { node: string; type: string; fields: PreviewField[] };

/** Text kept per value shown (a long body is cut: the person sees its start). */
const VALUE_CHARS = 4000;
/** Actions shown at most (several branches may follow an approval). */
const MAX_ACTIONS = 3;

/**
 * The first action on each path leaving `from` (through `handle`), at most three: what the approval
 * lets happen. Steps between (AI, logic) are walked through; a path that ends without an action shows none.
 */
export function nextActions(graph: WfGraph, from: string, handle = "out"): WfNode[] {
  const found: WfNode[] = [];
  const seen = new Set<string>([from]);
  const queue = graph.edges.filter((e) => e.source === from && e.handle === handle).map((e) => e.target);
  while (queue.length && found.length < MAX_ACTIONS) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = graph.nodes.find((n) => n.id === id);
    if (!node) continue;
    if (nodeDef(node.type)?.category === "action") {
      found.push(node);
      continue;
    }
    for (const e of graph.edges) if (e.source === id) queue.push(e.target);
  }
  return found;
}

/** An action's inputs as the run knows them (connections are not shown: they say which account, not what is sent). */
export function previewAction(node: WfNode, scope: RunScope): ActionPreview {
  const def = nodeDef(node.type);
  const fields = (def?.fields ?? [])
    .filter((f) => f.kind !== "connection" && f.kind !== "space" && f.kind !== "workflow" && f.kind !== "conversation")
    .map((f) => ({ key: f.key, value: fillKnown(node.config[f.key], scope).slice(0, VALUE_CHARS) }))
    .filter((f) => f.value.trim() !== "");
  return { node: node.id, type: node.type, fields };
}

/** How long the person has to answer, in hours (the step's setting, 1 to 168; 24 by default). */
export function approvalHours(config: Record<string, unknown>): number {
  const hours = Number(config.expires);
  if (!Number.isFinite(hours) || hours <= 0) return WORKFLOW_LIMITS.defaultApprovalHours;
  return Math.min(Math.max(1, Math.round(hours)), WORKFLOW_LIMITS.approvalHours);
}

/** The step id of the automatic approval in front of a sensitive action (workflow setting "approveSensitive"). */
export const gateId = (actionId: string) => `${actionId}~ok`;
/** The action a recorded step belongs to (an automatic approval is shown on its action). */
export const stepNodeId = (recorded: string) => recorded.replace(/~ok$/, "");

/** An approval as the person asked sees it (the "À valider" list, the editor's run). */
export type ApprovalView = {
  id: string;
  runId: string;
  workflowId: string;
  workflowName: string;
  /** The approval's step, or `<action>~ok` for the automatic one in front of a sensitive action. */
  nodeId: string;
  message: string;
  preview: ActionPreview[];
  expiresAt: string;
  createdAt: string;
};

/** A stored preview read back (anything unexpected is dropped, never shown). */
export function readPreview(value: unknown): ActionPreview[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((p) => {
    if (!p || typeof p !== "object" || typeof (p as ActionPreview).type !== "string" || !Array.isArray((p as ActionPreview).fields)) return [];
    const fields = (p as ActionPreview).fields.flatMap((f) =>
      f && typeof f.key === "string" && typeof f.value === "string"
        ? [{ key: f.key, value: f.value, spans: (Array.isArray(f.spans) ? f.spans : []).filter((s) => Number.isInteger(s?.start) && Number.isInteger(s?.end) && s.start >= 0 && s.end <= f.value.length && s.start < s.end && typeof s.category === "string") }]
        : [],
    );
    return [{ node: String((p as ActionPreview).node ?? ""), type: (p as ActionPreview).type, fields }];
  });
}

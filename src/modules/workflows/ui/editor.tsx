"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Background, ConnectionLineType, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow, type Connection, type Edge, type EdgeChange, type Node, type NodeChange, type OnDelete } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./editor.css";
import {
  ArrowLeftIcon,
  CircleAlertIcon,
  EllipsisIcon,
  FlaskConicalIcon,
  LayoutListIcon,
  LoaderIcon,
  MaximizeIcon,
  MinusIcon,
  PanelRightIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  Redo2Icon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SparklesIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { DURATION } from "@/lib/motion";
import { createDraftSaver, type SaveState } from "../draft-saver";
import { stepNodeId } from "../approval";
import { addStep, arrange, duplicateStep, isTrigger, lastStep, removeItems, sameSteps, setRunSettings, setStepConfig, type Anchor } from "../editing";
import { validateGraph, type GraphIssue, type WfGraph } from "../graph";
import { historyReducer, initialHistory } from "../history";
import { nodeDef, type Sensitivity } from "../nodes";
import { applyOps, linkAllowed, type GraphOp } from "../ops";
import { deleteWorkflowAction, getRunAction, pauseWorkflowAction, playWorkflowAction, rotateWebhookAction, runWorkflowAction, saveDraftAction, type RunView } from "../server/actions";
import { CopilotPanel, DRAG_TYPE, Library, RunsPanel, type EditorStart, type RunSummary } from "./panels";
import { useRunEstimate } from "./estimate";
import { taskName } from "../chat-task";
import { RunSettingsPanel, SettingsPanel, type EditorContext } from "./settings-panel";
import { CanvasActions, nodeKey, StepEdge, StepNode, type LinkData, type StepData } from "./step-node";
import { itemCache, structureCache } from "./canvas-items";
import { useActionTransition, runAction } from "@/lib/action-client";

const NODE_TYPES = { step: StepNode };
const EDGE_TYPES = { step: StepEdge };
const TERMINAL = new Set(["succeeded", "failed", "cancelled"]);
const TABS = ["settings", "copilot", "runs"] as const;
type Tab = (typeof TABS)[number];
/** A step on the canvas is 240 px wide and about 80 px high: its centre, from its position. */
const CENTER = { x: 120, y: 40 };

export type EditorWorkflow = {
  id: string;
  name: string;
  status: "active" | "paused";
  graph: WfGraph;
  revision: number;
  activeVersion: number | null;
  /** The version that runs (to tell whether the draft has changes not turned on yet). */
  activeGraph: WfGraph | null;
  runs: RunSummary[];
  hasWebhookSecret: boolean;
};

// The side panel sits beside the canvas from 1024 px; below, it is a full sheet over the canvas.
const isWide = () => window.matchMedia("(min-width: 1024px)").matches;
const motionMs = () => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : DURATION.standard * 1000);

/** The interface's light or dark (`data-scheme` on <html>), for the canvas. */
function subscribeScheme(callback: () => void) {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-scheme"] });
  return () => observer.disconnect();
}
const schemeNow = (): "light" | "dark" => (document.documentElement.dataset.scheme === "dark" ? "dark" : "light");
const schemeOnServer = (): "light" | "dark" => "light";

export function WorkflowEditor(props: { workflow: EditorWorkflow; context: EditorContext; canEdit: boolean; start?: EditorStart | null }) {
  return (
    <ReactFlowProvider>
      <EditorInner {...props} />
    </ReactFlowProvider>
  );
}

// Guided mode's checklist (Mission 22) loads with guided mode only.
const GuidedChecklist = dynamic(() => import("./guided").then((m) => m.GuidedChecklist), { ssr: false });

/**
 * The workflow editor (CLAUDE.md §12): a top bar (name, save state, Test, Play / Pause), the canvas,
 * and ONE side panel showing the selected step's settings, Cendr AI or the tests and runs. The step
 * library opens as a drawer over the canvas; on a phone, the library and the panel are full sheets.
 * `start`: opened in guided mode, or from a conversation (Cendr AI begins there).
 */
function EditorInner({ workflow, context, canEdit, start: opened = null }: { workflow: EditorWorkflow; context: EditorContext; canEdit: boolean; start?: EditorStart | null }) {
  // How the editor was opened stays for this visit: our server's page, drawn again after a run, no longer sees it
  // (the address forgot the conversation; a workflow with steps is not opened in guided mode).
  const [opening] = React.useState(opened);
  const t = useTranslations("workflows");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const flow = useReactFlow();
  const scheme = React.useSyncExternalStore(subscribeScheme, schemeNow, schemeOnServer);
  const readOnly = !canEdit;

  // ─── The graph, with undo / redo ───
  const [history, dispatch] = React.useReducer(historyReducer, workflow.graph, initialHistory);
  const graph = history.graph;
  // The steps, links and settings alone: the same object while a step is only being moved (canvas-items.ts).
  const [structureOf] = React.useState(structureCache);
  const structure = structureOf(graph);
  const latest = React.useRef(graph);
  React.useLayoutEffect(() => {
    latest.current = graph;
  });
  const commit = React.useCallback((next: WfGraph | ((g: WfGraph) => WfGraph)) => dispatch({ type: "commit", graph: next }), []);
  const dragStart = React.useRef<WfGraph | null>(null);
  const [name, setName] = React.useState(workflow.name);
  const [measured, setMeasured] = React.useState<Record<string, { width: number; height: number }>>({});

  // ─── Selection, side panel, library ───
  const [selection, setSelection] = React.useState<{ nodes: string[]; edges: string[] }>({ nodes: [], edges: [] });
  const selectedNodes = selection.nodes.filter((id) => graph.nodes.some((n) => n.id === id));
  const primary = graph.nodes.find((n) => n.id === selectedNodes.at(-1)) ?? null;
  const [tab, setTab] = React.useState<Tab>("copilot");
  const shownTab: Tab = tab === "settings" && !primary ? "copilot" : tab;
  const [panel, setPanel] = React.useState({ wide: true, narrow: false });
  const [library, setLibrary] = React.useState<{ open: boolean; anchor: Anchor | null }>({ open: false, anchor: null });

  // The same function on every drawing (the canvas's handlers use it).
  const [openPanel] = React.useState(() => (next: Tab) => {
    setTab(next);
    setPanel({ wide: true, narrow: true });
    if (!isWide()) setLibrary((l) => ({ ...l, open: false }));
  });
  const closePanel = () => setPanel({ wide: false, narrow: false });
  const togglePanel = () => ((isWide() ? panel.wide : panel.narrow) ? closePanel() : openPanel(shownTab));
  const openLibrary = (anchor: Anchor | null) => {
    setLibrary({ open: true, anchor });
    if (!isWide()) setPanel((p) => ({ ...p, narrow: false }));
  };
  const closeLibrary = () => setLibrary({ open: false, anchor: null });

  // ─── Autosave of the draft (the version that runs only changes with Play / Mettre à jour) ───
  const [save, setSave] = React.useState<SaveState>("saved");
  const [saver] = React.useState(() => {
    // The revision the next save starts from (a stale one is refused: no silent overwrite).
    let revision = workflow.revision;
    return createDraftSaver<{ graph: WfGraph; name: string }>({
      initial: { graph: workflow.graph, name: workflow.name },
      save: async (value) => {
        const result = await saveDraftAction({ id: workflow.id, graph: value.graph, revision, name: value.name });
        if (result.ok) {
          revision = result.data!.revision;
          return "ok";
        }
        return result.error === "conflict" ? "conflict" : "error";
      },
      onState: setSave,
    });
  });
  React.useEffect(() => {
    if (readOnly) return;
    saver.set({ graph, name });
    if (!saver.dirty()) return;
    const timer = window.setTimeout(() => void saver.flush(), 700);
    return () => window.clearTimeout(timer);
  }, [graph, name, readOnly, saver]);
  // Leaving the editor (back, another page, closing the tab): what is not saved yet is saved.
  React.useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!saver.dirty()) return;
      void saver.flush();
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("beforeunload", onLeave);
      void saver.flush();
    };
  }, [saver]);

  // ─── Problems: what the editor sees, plus what our server found at the last Play ───
  const connectionOk = React.useCallback(
    (type: string, id: string) => {
      const apps = context.connections.find((c) => c.id === id)?.apps ?? [];
      return Object.keys(nodeDef(type)?.capabilities ?? {}).some((a) => apps.includes(a));
    },
    [context.connections],
  );
  const [serverIssues, setServerIssues] = React.useState<GraphIssue[]>([]);
  const [issuesOpen, setIssuesOpen] = React.useState(false);
  const conversationOk = React.useCallback((id: string) => context.conversations.some((c) => c.id === id), [context.conversations]);
  const issues = React.useMemo(() => {
    const local = validateGraph(structure, connectionOk, conversationOk);
    const extra = serverIssues.filter((i) => !local.some((l) => l.node === i.node && l.code === i.code && l.field === i.field) && (!i.node || structure.nodes.some((n) => n.id === i.node)));
    return [...local, ...extra];
  }, [structure, connectionOk, conversationOk, serverIssues]);
  const issueCount = React.useMemo(() => {
    const count = new Map<string, number>();
    for (const i of issues) if (i.node) count.set(i.node, (count.get(i.node) ?? 0) + 1);
    return count;
  }, [issues]);
  const stepName = (id: string) => {
    const node = graph.nodes.find((n) => n.id === id);
    return node ? t(`node.${nodeKey(node.type)}` as "node.trigger_manual") : id;
  };
  const issueText = (i: GraphIssue) => `${i.node ? `${stepName(i.node)} · ` : ""}${t(`issue.${i.code}`)}${i.field ? ` (${t(`field.${i.field}` as "field.prompt")})` : ""}`;

  // ─── Tests and runs (kept here: they go on while another tab is open) ───
  const sample = String(workflow.graph.nodes.find((n) => n.type === "trigger.manual")?.config.sample ?? "");
  const [testInput, setTestInput] = React.useState(sample);
  const testInputRef = React.useRef<HTMLTextAreaElement>(null);
  const [run, setRun] = React.useState<RunView | null>(null);
  const [starting, setStarting] = React.useState(false);
  const [localRuns, setLocalRuns] = React.useState<RunSummary[]>([]);
  const runs = React.useMemo(() => [...localRuns.filter((r) => !workflow.runs.some((w) => w.id === r.id)), ...workflow.runs].slice(0, 20), [localRuns, workflow.runs]);
  const runId = run?.id ?? null;
  const runDone = !run || TERMINAL.has(run.status);
  const showRun = React.useCallback((view: RunView) => {
    setRun(view);
    setLocalRuns((list) => list.map((r) => (r.id === view.id ? { ...r, status: view.status } : r)));
  }, []);
  React.useEffect(() => {
    if (!runId || runDone) return;
    let stopped = false;
    let timer = 0;
    // Every 0.9 s while it runs; every 5 s while it waits (a delay, someone's approval).
    const poll = async (waiting: boolean) => {
      timer = window.setTimeout(async () => {
        // Offline: asked again at the next tick.
        const next = await getRunAction({ runId }).catch(() => null);
        if (stopped) return;
        if (next?.ok) {
          showRun(next.data!);
          // Finished: the history and "last run" come from our server again.
          if (TERMINAL.has(next.data!.status)) {
            router.refresh();
            return;
          }
        }
        void poll(next?.ok ? next.data!.status === "waiting" : waiting);
      }, waiting ? 5000 : 900);
    };
    void poll(false);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [runId, runDone, router, showRun]);
  // The person answered: the run is read again at once (it goes on, or stops).
  const reloadRun = async () => {
    if (!runId) return;
    const next = await getRunAction({ runId }).catch(() => null);
    if (next?.ok) showRun(next.data!);
  };
  // An automatic approval ("x~ok") shows on its action while that action has not run.
  const stepStatus = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const s of run?.steps ?? []) {
      const id = stepNodeId(s.nodeId);
      if (id === s.nodeId || !map.has(id)) map.set(id, s.status);
    }
    return map;
  }, [run]);

  const startRun = async (mode: "test" | "live", data = testInput) => {
    if (readOnly || starting) return;
    setStarting(true);
    try {
      // A test runs the draft as saved: everything the person sees is saved first.
      if (!(await saver.flush())) {
        toast.error(t("saveFirst"));
        return;
      }
      const result = await runAction(() => runWorkflowAction({ id: workflow.id, mode, data }));
      if (!result) return;
      if (!result.ok) {
        toast.error(result.error === "rate_limited" ? tErrors("rate_limited_wait", { seconds: Number(result.fields?.retryAfter) || 1 }) : tErrors(result.error));
        return;
      }
      const first = await getRunAction({ runId: result.data!.runId }).catch(() => null);
      if (first?.ok) {
        const view = first.data!;
        setRun(view);
        setLocalRuns((list) => [{ id: view.id, mode: view.mode, status: view.status, createdAt: view.createdAt }, ...list]);
      }
    } finally {
      setStarting(false);
    }
  };
  const test = () => {
    openPanel("runs");
    const trigger = latest.current.nodes.find(isTrigger);
    // A manual or webhook start needs data to work on: the field is shown first when it is empty.
    if ((trigger?.type === "trigger.manual" || trigger?.type === "trigger.webhook") && !testInput.trim()) {
      window.requestAnimationFrame(() => testInputRef.current?.focus());
      return;
    }
    void startRun("test");
  };
  // Guided mode's "Tester": the test starts where the person is (its steps stay one click away, in Exécutions);
  // a manual start gets a sample text when no test data was typed.
  const guidedTest = () => {
    const trigger = latest.current.nodes.find(isTrigger);
    const needsData = (trigger?.type === "trigger.manual" || trigger?.type === "trigger.webhook") && !testInput.trim();
    if (needsData) setTestInput(t("guided.sample"));
    void startRun("test", needsData ? t("guided.sample") : testInput);
  };
  const openRun = async (id: string) => {
    const result = await runAction(() => getRunAction({ runId: id }));
    if (!result) return;
    if (result.ok) setRun(result.data!);
    else toast.error(tErrors(result.error));
  };

  // ─── Canvas ───
  const canvasRef = React.useRef<HTMLDivElement>(null);
  /** Brings a step into view, only when it is not already well visible (the canvas stays calm). */
  const reveal = (x: number, y: number) =>
    window.requestAnimationFrame(() => {
      const area = canvasRef.current?.getBoundingClientRect();
      const topLeft = flow.flowToScreenPosition({ x, y });
      const bottomRight = flow.flowToScreenPosition({ x: x + 2 * CENTER.x, y: y + 2 * CENTER.y });
      const inside = area && topLeft.x >= area.left + 16 && topLeft.y >= area.top + 56 && bottomRight.x <= area.right - 16 && bottomRight.y <= area.bottom - 64;
      if (!inside) void flow.setCenter(x + CENTER.x, y + CENTER.y, { zoom: Math.max(flow.getZoom(), 0.6), duration: motionMs() });
    });
  const fitSoon = () => window.setTimeout(() => void flow.fitView({ padding: 0.25, maxZoom: 1, duration: motionMs() }), 60);
  const focusStep = (id: string, settings: boolean) => {
    const node = latest.current.nodes.find((n) => n.id === id);
    if (!node) return;
    setSelection({ nodes: [id], edges: [] });
    if (settings) openPanel("settings");
    else if (!isWide()) setPanel((p) => ({ ...p, narrow: false }));
    reveal(node.position.x, node.position.y);
  };

  const insert = (type: string, where: { anchor?: Anchor | null; position?: { x: number; y: number } }) => {
    if (readOnly) return;
    const result = addStep(latest.current, type, where);
    if (!result) return;
    commit(result.graph);
    setSelection({ nodes: [result.id], edges: [] });
    closeLibrary();
    openPanel("settings");
    const node = result.graph.nodes.find((n) => n.id === result.id)!;
    reveal(node.position.x, node.position.y);
  };
  const duplicate = (id = primary?.id) => {
    if (readOnly || !id) return;
    const result = duplicateStep(latest.current, id);
    if (!result) return;
    commit(result.graph);
    setSelection({ nodes: [result.id], edges: [] });
  };
  const removeSelected = () => {
    if (readOnly) return;
    commit((g) => removeItems(g, selectedNodes, selection.edges));
    setSelection({ nodes: [], edges: [] });
  };
  const applyCopilot = React.useCallback(
    (ops: GraphOp[]) => {
      const result = applyOps(latest.current, ops);
      if (result.applied > 0) {
        commit(result.graph);
        window.setTimeout(() => void flow.fitView({ padding: 0.25, maxZoom: 1, duration: motionMs() }), 60);
      }
      return { applied: result.applied, rejected: result.rejected };
    },
    [commit, flow],
  );
  const getGraph = React.useCallback(() => latest.current, []);
  const organise = () => {
    commit((g) => arrange(g));
    fitSoon();
  };

  // The canvas's handlers keep their identity from one drawing to the next (each new one was written into React
  // Flow's store, which asked every step and link whether it changed, on every move and key).
  const updateSelection = React.useCallback(
    (kind: "nodes" | "edges", changes: Map<string, boolean>) =>
      setSelection((s) => {
        const list = s[kind].filter((id) => changes.get(id) !== false);
        for (const [id, on] of changes) if (on && !list.includes(id)) list.push(id);
        return { ...s, [kind]: list };
      }),
    [],
  );
  const onNodesChange = React.useCallback(
    (changes: NodeChange[]) => {
      const moved = new Map<string, { x: number; y: number }>();
      let dragEnd = false;
      const select = new Map<string, boolean>();
      const dims: Record<string, { width: number; height: number }> = {};
      for (const c of changes) {
        if (c.type === "position") {
          const p = c.position;
          if (p) moved.set(c.id, { x: Math.round(p.x), y: Math.round(p.y) });
          if (c.dragging === false) dragEnd = true;
        } else if (c.type === "select") select.set(c.id, c.selected);
        else if (c.type === "dimensions" && c.dimensions) dims[c.id] = c.dimensions;
        // Removals arrive through onDelete, as one change.
      }
      if (Object.keys(dims).length) setMeasured((m) => ({ ...m, ...dims }));
      if (select.size) {
        updateSelection("nodes", select);
        if ([...select.values()].some(Boolean)) openPanel("settings");
      }
      // Only the moved steps are new objects; the others stay as they were (their canvas items are kept).
      const move = (g: WfGraph) => (moved.size ? { ...g, nodes: g.nodes.map((n) => moved.get(n.id) ? { ...n, position: moved.get(n.id)! } : n) } : g);
      if (dragEnd) {
        dispatch({ type: "commit", graph: move, before: dragStart.current ?? undefined });
        dragStart.current = null;
      } else if (moved.size) dispatch({ type: "preview", graph: move });
    },
    [openPanel, updateSelection],
  );
  const onEdgesChange = React.useCallback(
    (changes: EdgeChange[]) => {
      const select = new Map<string, boolean>();
      for (const c of changes) if (c.type === "select") select.set(c.id, c.selected);
      if (select.size) updateSelection("edges", select);
    },
    [updateSelection],
  );
  const onDelete: OnDelete = React.useCallback(
    ({ nodes: gone, edges: cut }) => {
      if (readOnly) return;
      // The links of a removed step go with it (its neighbours are joined); other links were chosen.
      const ids = new Set(gone.map((n) => n.id));
      commit((g) => removeItems(g, ids, cut.filter((e) => !ids.has(e.source) && !ids.has(e.target)).map((e) => e.id)));
    },
    [readOnly, commit],
  );
  const onConnect = React.useCallback(
    (c: Connection) => {
      if (readOnly) return;
      const result = applyOps(latest.current, [{ op: "connect", source: c.source, target: c.target, handle: c.sourceHandle ?? "out" }]);
      if (result.applied) commit(result.graph);
    },
    [readOnly, commit],
  );
  const isValidConnection = React.useCallback(
    (c: Connection | Edge) => !readOnly && linkAllowed(latest.current, c.source, c.target, c.sourceHandle ?? "out"),
    [readOnly],
  );
  const onNodeDragStart = React.useCallback(() => {
    dragStart.current = latest.current;
  }, []);
  const onPaneClick = React.useCallback(() => setSelection({ nodes: [], edges: [] }), []);

  // Each step and link on the canvas is the same object while nothing about it changed (canvas-items.ts).
  const [nodeItems] = React.useState(() => itemCache<Node>());
  const [edgeItems] = React.useState(() => itemCache<Edge>());
  const selectedKey = selectedNodes.join(",");
  const nodes: Node[] = React.useMemo(() => {
    const selected = new Set(selectedKey.split(","));
    const list = graph.nodes.map((n) => {
      const on = selected.has(n.id);
      const count = issueCount.get(n.id) ?? 0;
      const run = stepStatus.get(n.id);
      const size = measured[n.id];
      const deletable = !readOnly && !isTrigger(n);
      return nodeItems.get(n.id, [n, on, count, run, size, deletable], () => ({
        id: n.id,
        type: "step",
        position: n.position,
        selected: on,
        data: { type: n.type, config: n.config, issues: count, run } satisfies StepData as unknown as Record<string, unknown>,
        deletable,
        ...(size ? { measured: size } : {}),
      }));
    });
    nodeItems.done();
    return list;
  }, [graph.nodes, selectedKey, issueCount, stepStatus, readOnly, measured, nodeItems]);
  const edgeKey = selection.edges.join(",");
  const edges: Edge[] = React.useMemo(() => {
    const selected = new Set(edgeKey.split(","));
    const list = graph.edges.map((e) => {
      const on = selected.has(e.id);
      return edgeItems.get(e.id, [e, on, readOnly], () => ({
        id: e.id,
        type: "step",
        source: e.source,
        target: e.target,
        sourceHandle: e.handle,
        selected: on,
        deletable: !readOnly,
        data: { label: e.handle === "out" ? undefined : t(`handle.${e.handle}` as "handle.true") } satisfies LinkData,
      }));
    });
    edgeItems.done();
    return list;
  }, [graph.edges, edgeKey, readOnly, t, edgeItems]);

  const canvasActions = React.useMemo(
    () => ({
      readOnly,
      addAfter: (id: string, handle: string) => openLibrary({ id, handle }),
      removeLink: (id: string) => {
        commit((g) => removeItems(g, [], [id]));
        setSelection((s) => ({ ...s, edges: s.edges.filter((x) => x !== id) }));
      },
    }),
    [readOnly, commit],
  );

  // Keyboard: undo / redo, duplicate, Escape closes the library.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.key === "Escape" && library.open) {
        closeLibrary();
        return;
      }
      if (readOnly || target.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu]")) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === "z") {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "redo" : "undo" });
      } else if (mod && key === "y") {
        e.preventDefault();
        dispatch({ type: "redo" });
      } else if (mod && key === "d") {
        e.preventDefault();
        duplicate();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ─── Play, Pause, Mettre à jour, delete ───
  const [pending, start] = useActionTransition();
  const [confirm, setConfirm] = React.useState<Sensitivity[] | null>(null);
  // The Play dialog's "approve each sensitive action": set when the dialog opens, then the person's.
  const [askEach, setAskEach] = React.useState(false);
  const [webhook, setWebhook] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const active = workflow.status === "active";
  const draftChanged = React.useMemo(
    () => active && workflow.activeGraph !== null && !sameSteps(structure, workflow.activeGraph),
    [active, structure, workflow.activeGraph],
  );

  const play = (confirmed = false, next?: WfGraph) =>
    start(async () => {
      // A setting changed in the Play dialog is saved first, then the version is made from it.
      if (next) {
        commit(next);
        saver.set({ graph: next, name });
      }
      if (!(await saver.flush())) {
        toast.error(t("saveFirst"));
        return;
      }
      const result = await playWorkflowAction({ id: workflow.id, confirmed });
      if (!result.ok) {
        toast.error(tErrors(result.error));
        return;
      }
      const data = result.data!;
      if (data.status === "confirm") {
        setAskEach(latest.current.settings?.approveSensitive === true);
        setConfirm(data.sensitivities);
      }
      else if (data.status === "invalid") {
        setServerIssues(data.issues);
        setIssuesOpen(true);
      } else {
        setServerIssues([]);
        setConfirm(null);
        toast.success(active ? t("updated") : t("activated"));
        if (data.webhookSecret) setWebhook(data.webhookSecret);
        router.refresh();
      }
    });
  const pause = () =>
    start(async () => {
      const result = await pauseWorkflowAction({ id: workflow.id });
      if (!result.ok) toast.error(tErrors(result.error));
      else {
        toast.success(t("paused", { count: result.data!.cancelled }));
        router.refresh();
      }
    });
  const remove = () =>
    start(async () => {
      const result = await deleteWorkflowAction({ id: workflow.id });
      if (!result.ok) {
        toast.error(tErrors(result.error));
        return;
      }
      saver.stop();
      toast.success(t("deleted"));
      router.push("/workflows");
    });

  const anchorName = library.anchor ? stepName(library.anchor.id) : null;
  const hasTrigger = graph.nodes.some(isTrigger);
  // "Limites et validation": the trigger's settings, scrolled to "Chaque exécution".
  const openRunSettings = () => {
    const trigger = latest.current.nodes.find(isTrigger);
    if (!trigger) return;
    focusStep(trigger.id, true);
    window.setTimeout(() => document.getElementById("run-settings-section")?.scrollIntoView({ block: "nearest", behavior: motionMs() ? "smooth" : "auto" }), 60);
  };
  // The Play dialog's own choice (each sensitive action waits for a yes), from the workflow's setting.

  const tabLabel: Record<Tab, string> = { settings: t("tab.settings"), copilot: t("tab.copilot"), runs: t("tab.runs") };
  // Made from a conversation: a reload does not ask again (the address forgets where it came from).
  const onCopilotStarted = React.useCallback(() => window.history.replaceState(null, "", `/workflows/${workflow.id}`), [workflow.id]);
  const onFirstSentence = React.useCallback((text: string) => setName((current) => (current === workflow.name ? taskName(text) : current)), [workflow.name]);
  // Mission 22: guided mode, and the cost of one run — asked of our server only while it is shown.
  const guided = opening?.kind === "guided";
  const estimate = useRunEstimate(structure, !readOnly && (guided || (shownTab === "runs" && (panel.wide || panel.narrow))));

  return (
    <CanvasActions.Provider value={canvasActions}>
      <div className="flex h-[calc(100dvh-3.5rem)] flex-col md:h-dvh" data-testid="workflow-editor">
        {/* ─── Top bar ─── */}
        <header className="flex h-14 shrink-0 items-center gap-1.5 border-b px-2 sm:gap-2 sm:px-3">
          <Button asChild variant="ghost" size="icon-sm" aria-label={t("back")}>
            <Link href="/workflows">
              <ArrowLeftIcon />
            </Link>
          </Button>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={readOnly}
              maxLength={120}
              aria-label={t("name")}
              className="h-8 min-w-24 max-w-[18rem] truncate rounded-lg border border-transparent bg-transparent px-2 text-sm font-medium outline-none transition-colors field-sizing-content hover:border-input focus-visible:border-ring disabled:hover:border-transparent max-sm:flex-1"
            />
            <Badge variant={active ? "brand" : "outline"} className="hidden shrink-0 md:inline-flex" data-testid="workflow-status">
              {active ? t("statusActive") : t("statusPaused")}
            </Badge>
            <SaveStatus state={readOnly ? null : save} draftChanged={draftChanged} version={workflow.activeVersion} onRetry={() => void saver.flush()} />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!readOnly ? (
              <div className="hidden items-center md:flex">
                <Tooltip content={t("undo")}>
                  <Button variant="ghost" size="icon-sm" onClick={() => dispatch({ type: "undo" })} disabled={!history.past.length} aria-label={t("undo")}>
                    <Undo2Icon />
                  </Button>
                </Tooltip>
                <Tooltip content={t("redo")}>
                  <Button variant="ghost" size="icon-sm" onClick={() => dispatch({ type: "redo" })} disabled={!history.future.length} aria-label={t("redo")}>
                    <Redo2Icon />
                  </Button>
                </Tooltip>
              </div>
            ) : null}
            {issues.length > 0 ? (
              <DropdownMenu open={issuesOpen} onOpenChange={setIssuesOpen}>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="gap-1.5 px-2 text-warning sm:px-2.5" aria-label={t("issuesCount", { count: issues.length })}>
                    <CircleAlertIcon />
                    <span className="hidden xl:inline">{t("issuesCount", { count: issues.length })}</span>
                    <span className="xl:hidden">{issues.length}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-80 w-80 max-w-[calc(100vw-1rem)] overflow-y-auto" data-testid="issues">
                  <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{t("issuesTitle")}</DropdownMenuLabel>
                  {issues.slice(0, 15).map((i, k) => (
                    <DropdownMenuItem key={k} onSelect={() => i.node && focusStep(i.node, true)} className="items-start text-[13px]">
                      <CircleAlertIcon className="mt-0.5 !text-warning" />
                      <span className="min-w-0 flex-1 whitespace-normal">{issueText(i)}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            {canEdit ? (
              <>
                <Button variant="outline" size="sm" onClick={test} disabled={starting} aria-label={t("test")} className="max-lg:size-8 max-lg:px-0">
                  {starting ? <LoaderIcon className="animate-spin motion-reduce:animate-none" /> : <FlaskConicalIcon />}
                  <span className="hidden lg:inline">{t("test")}</span>
                </Button>
                {active ? (
                  <>
                    {draftChanged ? (
                      <Button size="sm" onClick={() => play(false)} disabled={pending} data-testid="publish" aria-label={t("publish")} className="max-sm:size-8 max-sm:px-0">
                        <RefreshCwIcon />
                        <span className="hidden sm:inline">{t("publish")}</span>
                      </Button>
                    ) : null}
                    <Button size="sm" variant="outline" onClick={pause} disabled={pending} data-testid="pause" aria-label={t("pause")} className="max-sm:size-8 max-sm:px-0">
                      <PauseIcon />
                      <span className="hidden sm:inline">{t("pause")}</span>
                    </Button>
                  </>
                ) : (
                  <Button size="sm" onClick={() => play(false)} disabled={pending} data-testid="play" aria-label={t("play")} className="max-sm:size-8 max-sm:px-0">
                    {pending ? <LoaderIcon className="animate-spin motion-reduce:animate-none" /> : <PlayIcon />}
                    <span className="hidden sm:inline">{t("play")}</span>
                  </Button>
                )}
              </>
            ) : null}
            <Tooltip content={t("togglePanel")}>
              <Button variant="ghost" size="icon-sm" onClick={togglePanel} aria-label={t("togglePanel")} aria-pressed={panel.wide}>
                <PanelRightIcon />
              </Button>
            </Tooltip>
            {canEdit ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={t("more")}>
                    <EllipsisIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => dispatch({ type: "undo" })} disabled={!history.past.length} className="md:hidden">
                    <Undo2Icon />
                    {t("undo")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => dispatch({ type: "redo" })} disabled={!history.future.length} className="md:hidden">
                    <Redo2Icon />
                    {t("redo")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={organise}>
                    <LayoutListIcon />
                    {t("arrange")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={openRunSettings} disabled={!hasTrigger}>
                    <ShieldCheckIcon />
                    {t("runSettings.open")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem destructive onSelect={() => setDeleting(true)}>
                    <Trash2Icon />
                    {t("deleteWorkflow")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </header>

        <div className="relative flex min-h-0 flex-1">
          {/* ─── Canvas (and the library drawer over it) ─── */}
          <div
            ref={canvasRef}
            className="wf-canvas relative min-w-0 flex-1"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault();
            }}
            onDrop={(e) => {
              const type = e.dataTransfer.getData(DRAG_TYPE);
              if (!type) return;
              e.preventDefault();
              const at = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
              insert(type, { position: { x: at.x - CENTER.x, y: at.y - CENTER.y } });
            }}
          >
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={NODE_TYPES}
              edgeTypes={EDGE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onDelete={onDelete}
              onConnect={onConnect}
              isValidConnection={isValidConnection}
              onNodeDragStart={onNodeDragStart}
              onPaneClick={onPaneClick}
              nodesDraggable={!readOnly}
              nodesConnectable={!readOnly}
              selectNodesOnDrag={false}
              deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
              multiSelectionKeyCode={["Shift", "Meta", "Control"]}
              connectionLineType={ConnectionLineType.SmoothStep}
              snapToGrid
              snapGrid={[10, 10]}
              fitView
              fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
              minZoom={0.2}
              maxZoom={1.75}
              proOptions={{ hideAttribution: true }}
              colorMode={scheme}
            >
              <Background gap={20} size={1} />
              {graph.nodes.length > 8 ? <MiniMap pannable zoomable className="!bottom-14 !right-1 max-lg:!hidden" /> : null}
            </ReactFlow>

            {!readOnly && !library.open ? (
              <Button
                variant="outline"
                size="sm"
                className="absolute left-3 top-3 z-10 bg-card shadow-xs"
                onClick={() => openLibrary(primary ? { id: primary.id } : lastStep(graph) ? { id: lastStep(graph)!.id } : null)}
              >
                <PlusIcon />
                {t("addStep")}
              </Button>
            ) : null}

            {/* The panel closed: Cendr AI stays one click away. */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => openPanel("copilot")}
              className={cn("motion-fade absolute bottom-3 left-3 z-10 bg-card shadow-xs", panel.narrow ? "max-lg:hidden" : "max-lg:inline-flex", panel.wide ? "lg:hidden" : "lg:inline-flex")}
            >
              <SparklesIcon />
              {t("tab.copilot")}
            </Button>

            <div className="absolute bottom-3 right-3 z-10 flex items-center gap-0.5 rounded-full border bg-card p-1 shadow-xs" role="toolbar" aria-label={t("canvasTools")}>
              <Tooltip content={t("zoomOut")}>
                <Button variant="ghost" size="icon-sm" className="size-7" onClick={() => void flow.zoomOut({ duration: motionMs() })} aria-label={t("zoomOut")}>
                  <MinusIcon />
                </Button>
              </Tooltip>
              <Tooltip content={t("zoomIn")}>
                <Button variant="ghost" size="icon-sm" className="size-7" onClick={() => void flow.zoomIn({ duration: motionMs() })} aria-label={t("zoomIn")}>
                  <PlusIcon />
                </Button>
              </Tooltip>
              <Tooltip content={t("fit")}>
                <Button variant="ghost" size="icon-sm" className="size-7" onClick={() => void flow.fitView({ padding: 0.25, maxZoom: 1, duration: motionMs() })} aria-label={t("fit")}>
                  <MaximizeIcon />
                </Button>
              </Tooltip>
              {!readOnly ? (
                <Tooltip content={t("arrangeHint")}>
                  <Button variant="ghost" size="sm" className="h-7 px-2.5 text-xs" onClick={organise}>
                    <LayoutListIcon />
                    <span className="hidden md:inline">{t("arrange")}</span>
                  </Button>
                </Tooltip>
              ) : null}
            </div>

            {selectedNodes.length + selection.edges.length > 1 && !readOnly ? (
              <div className="absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border bg-card py-1 pl-3 pr-1 text-xs shadow-xs motion-pop">
                {t("selectedCount", { count: selectedNodes.length + selection.edges.length })}
                <Button variant="ghost" size="sm" className="h-7 px-2.5 text-xs hover:text-destructive" onClick={removeSelected}>
                  <Trash2Icon />
                  {t("remove")}
                </Button>
              </div>
            ) : null}

            {library.open && !readOnly ? (
              <aside
                data-testid="node-library"
                aria-label={t("addStep")}
                className="absolute inset-0 z-30 flex flex-col bg-background animate-in fade-in-0 slide-in-from-left-2 duration-[var(--dur-standard)] ease-[var(--ease-out)] md:right-auto md:w-72 md:border-r md:shadow-[12px_0_32px_-24px_var(--glass-shadow-color)]"
              >
                <Library context={context} after={anchorName} hasTrigger={hasTrigger} onAdd={(type) => insert(type, { anchor: library.anchor })} onClose={closeLibrary} />
              </aside>
            ) : null}
          </div>

          {/* ─── The side panel: settings, Cendr AI, tests and runs ─── */}
          <aside
            aria-label={tabLabel[shownTab]}
            data-testid="side-panel"
            className={cn(
              "z-30 flex-col bg-background",
              "max-lg:absolute max-lg:inset-0 max-lg:animate-in max-lg:fade-in-0 max-lg:slide-in-from-bottom-2 max-lg:duration-[var(--dur-standard)] max-lg:ease-[var(--ease-out)]",
              "lg:w-[22.5rem] lg:shrink-0 lg:border-l xl:w-96",
              panel.narrow ? "max-lg:flex" : "max-lg:hidden",
              panel.wide ? "lg:flex" : "lg:hidden",
            )}
          >
            <div className="flex h-12 shrink-0 items-center gap-1 border-b px-2">
              {/* A tab's content switches at once (docs/MOTION.md); the selection's pill changes colour only (a
                  gliding pill would bring motion's layout code into this page, docs/MOTION_AUDIT.md O2). */}
              <div role="tablist" aria-label={t("panelTabs")} className="flex items-center gap-0.5">
                {TABS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    id={`wf-tab-${k}`}
                    aria-controls={`wf-tabpanel-${k}`}
                    aria-selected={shownTab === k}
                    disabled={k === "settings" && !primary}
                    onClick={() => setTab(k)}
                    className={cn(
                      "h-8 rounded-full px-3 text-[13px] transition-colors disabled:pointer-events-none disabled:opacity-40",
                      shownTab === k ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tabLabel[k]}
                  </button>
                ))}
              </div>
              <Button variant="ghost" size="icon-sm" className="ml-auto" onClick={closePanel} aria-label={t("closePanel")}>
                <XIcon />
              </Button>
            </div>
            <div className="relative min-h-0 flex-1">
              <div role="tabpanel" id="wf-tabpanel-settings" aria-labelledby="wf-tab-settings" hidden={shownTab !== "settings"} className="h-full overflow-y-auto overscroll-contain px-4 py-4">
                {primary ? (
                  <SettingsPanel
                    key={primary.id}
                    graph={structure}
                    node={primary}
                    context={context}
                    issues={issues}
                    readOnly={readOnly}
                    onChange={(config) => commit((g) => setStepConfig(g, primary.id, config))}
                    onRemove={() => {
                      commit((g) => removeItems(g, [primary.id]));
                      setSelection({ nodes: [], edges: [] });
                    }}
                    onDuplicate={() => duplicate(primary.id)}
                    onChangeTrigger={() => openLibrary(null)}
                  >
                    {isTrigger(primary) ? <RunSettingsPanel settings={graph.settings} readOnly={readOnly} onChange={(patch) => commit((g) => setRunSettings(g, patch))} /> : null}
                    {primary.type === "trigger.webhook" && canEdit ? (
                      <div className="space-y-2 rounded-xl border p-3 text-xs">
                        <p>{t("webhookHint")}</p>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            start(async () => {
                              const result = await rotateWebhookAction({ id: workflow.id });
                              if (result.ok) setWebhook(result.data!.secret);
                              else toast.error(tErrors(result.error));
                            })
                          }
                        >
                          {workflow.hasWebhookSecret ? t("webhookRotate") : t("webhookCreate")}
                        </Button>
                      </div>
                    ) : null}
                  </SettingsPanel>
                ) : null}
              </div>
              <div role="tabpanel" id="wf-tabpanel-copilot" aria-labelledby="wf-tab-copilot" hidden={shownTab !== "copilot"} className="h-full">
                <CopilotPanel
                  workflowId={workflow.id}
                  getGraph={getGraph}
                  selected={primary?.id ?? null}
                  readOnly={readOnly}
                  onApply={applyCopilot}
                  start={opening}
                  onStarted={onCopilotStarted}
                  onFirstSentence={onFirstSentence}
                  checklist={
                    guided ? (
                      <GuidedChecklist
                        graph={graph}
                        context={context}
                        issues={issues}
                        run={run}
                        starting={starting}
                        active={active}
                        pending={pending}
                        estimate={estimate}
                        onTest={guidedTest}
                        onActivate={() => play(false)}
                        onShowRun={() => openPanel("runs")}
                        onFocusStep={(id) => focusStep(id, true)}
                      />
                    ) : null
                  }
                />
              </div>
              <div role="tabpanel" id="wf-tabpanel-runs" aria-labelledby="wf-tab-runs" hidden={shownTab !== "runs"} className="h-full">
                <RunsPanel
                  input={testInput}
                  onInput={setTestInput}
                  inputRef={testInputRef}
                  run={run}
                  runs={runs}
                  starting={starting}
                  active={active}
                  readOnly={readOnly}
                  onTest={() => void startRun("test")}
                  onRunNow={() => void startRun("live")}
                  onOpenRun={(id) => void openRun(id)}
                  onFocusStep={(id) => focusStep(id, false)}
                  onDecided={() => void reloadRun()}
                  estimate={estimate}
                />
              </div>
            </div>
          </aside>
        </div>

        <Dialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
          <DialogContent className="max-w-md" closeLabel={t("cancel")}>
            <DialogHeader>
              <DialogTitle>{t("confirmTitle")}</DialogTitle>
              <DialogDescription>{t("confirmBody")}</DialogDescription>
            </DialogHeader>
            <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="play-warnings">
              {(confirm ?? []).map((s) => (
                <li key={s}>{t(`sensitivity.${s}`)}</li>
              ))}
            </ul>
            <label className="flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm">
              <input type="checkbox" checked={askEach} onChange={(e) => setAskEach(e.target.checked)} className="mt-1" data-testid="confirm-approval" />
              <span>
                {t("confirmApproval")}
                <span className="mt-0.5 block text-xs text-muted-foreground">{askEach ? t("confirmApprovalOn") : t("runSettings.approveSensitiveHint")}</span>
              </span>
            </label>
            <p className="text-xs text-muted-foreground">{t("confirmNote")}</p>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setConfirm(null)}>
                {t("cancel")}
              </Button>
              <Button onClick={() => play(true, askEach !== (graph.settings?.approveSensitive === true) ? setRunSettings(latest.current, { approveSensitive: askEach }) : undefined)} disabled={pending}>
                {t("confirmPlay")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={webhook !== null} onOpenChange={(o) => !o && setWebhook(null)}>
          <DialogContent className="max-w-lg" closeLabel={t("cancel")}>
            <DialogHeader>
              <DialogTitle>{t("webhookTitle")}</DialogTitle>
              <DialogDescription>{t("webhookBody")}</DialogDescription>
            </DialogHeader>
            <div className="space-y-2 text-xs">
              <p className="font-medium">{t("webhookUrl")}</p>
              <code className="block break-all rounded-lg border bg-muted/40 px-2 py-1.5">{typeof window !== "undefined" ? `${window.location.origin}/api/workflows/hooks/${workflow.id}` : ""}</code>
              <p className="font-medium">{t("webhookSecret")}</p>
              <code className="block break-all rounded-lg border bg-muted/40 px-2 py-1.5" data-testid="webhook-secret">
                {webhook}
              </code>
            </div>
            <DialogFooter>
              <Button onClick={() => setWebhook(null)}>{t("done")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={deleting} onOpenChange={setDeleting}>
          <DialogContent className="max-w-md" closeLabel={t("cancel")}>
            <DialogHeader>
              <DialogTitle>{t("deleteTitle")}</DialogTitle>
              <DialogDescription>{t("deleteBody")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setDeleting(false)}>
                {t("cancel")}
              </Button>
              <Button variant="destructive" onClick={remove} disabled={pending}>
                {t("deleteConfirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </CanvasActions.Provider>
  );
}

/** "Brouillon enregistré", "Enregistrement…", a failed save with "Réessayer", or a conflict with "Recharger". */
function SaveStatus({ state, draftChanged, version, onRetry }: { state: SaveState | null; draftChanged: boolean; version: number | null; onRetry: () => void }) {
  const t = useTranslations("workflows");
  if (state === null) return <span className="hidden shrink-0 text-xs text-muted-foreground lg:inline">{t("readOnly")}</span>;
  if (state === "error" || state === "conflict") {
    return (
      <span className="flex shrink-0 items-center gap-1 text-xs text-destructive" aria-live="polite">
        <span className="hidden lg:inline">{t(`save.${state}`)}</span>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-destructive" onClick={state === "conflict" ? () => window.location.reload() : onRetry}>
          {state === "conflict" ? t("reload") : t("retry")}
        </Button>
      </span>
    );
  }
  return (
    <span className="hidden min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground lg:flex" aria-live="polite">
      {state === "saving" ? <LoaderIcon className="size-3 shrink-0 animate-spin motion-reduce:animate-none" /> : null}
      <span className="truncate">{t(`save.${state}`)}</span>
      {draftChanged && version ? <span className="truncate">{` · ${t("draftPending", { version })}`}</span> : null}
    </span>
  );
}

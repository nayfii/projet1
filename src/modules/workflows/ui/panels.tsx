"use client";

import * as React from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { ArrowUpIcon, CheckIcon, CircleCheckIcon, CircleDashedIcon, CircleXIcon, FlaskConicalIcon, HourglassIcon, LoaderIcon, MinusIcon, SearchIcon, SparklesIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ComingSoon } from "@/components/ui/coming-soon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { readPreview, stepNodeId } from "../approval";
import type { WfGraph } from "../graph";
import { CATEGORIES, NODES, nodeDef } from "../nodes";
import type { GraphOp } from "../ops";
import { copilotAction } from "../server/copilot";
import type { RunView } from "../server/actions";
import type { RunEstimate } from "../cost";
import type { EditorContext } from "./settings-panel";
import { ApprovalReview, PreviewList } from "./approval";
import { Estimate } from "./estimate";
import { nodeKey } from "./step-node";
import { runAction } from "@/lib/action-client";

export const DRAG_TYPE = "application/x-cendr-node";

/**
 * The node library (a drawer over the canvas, a full sheet on a phone): the steps by family; a click
 * adds one after the chosen step, a drag places it on the canvas. App steps say when an app must be
 * connected first; steps not built yet are "Bientôt".
 */
export function Library({ context, after, hasTrigger, onAdd, onClose }: { context: EditorContext; after: string | null; hasTrigger: boolean; onAdd: (type: string) => void; onClose: () => void }) {
  const t = useTranslations("workflows");
  const [query, setQuery] = React.useState("");
  const apps = new Set(context.connections.flatMap((c) => c.apps));
  const q = query.trim().toLowerCase();
  const name = (type: string) => t(`node.${nodeKey(type)}` as "node.trigger_manual");
  const desc = (type: string) => t(`desc.${nodeKey(type)}` as "desc.trigger_manual");
  return (
    <div className="flex h-full flex-col" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="flex items-start gap-2 px-4 pb-2 pt-3.5">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{t("addStep")}</h2>
          <p className="truncate text-xs text-muted-foreground">{after ? t("addAfterNamed", { step: after }) : t("addHint")}</p>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label={t("closeLibrary")} className="-mr-1.5 -mt-1">
          <XIcon />
        </Button>
      </div>
      <div className="relative px-4 pb-2">
        <SearchIcon className="pointer-events-none absolute left-6.5 top-[calc(50%-4px)] size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("searchNodes")} aria-label={t("searchNodes")} className="h-8 pl-8 text-[13px]" autoFocus />
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-2 pb-4 pt-1">
        {CATEGORIES.map((category) => {
          const items = NODES.filter((n) => n.category === category && `${name(n.type)} ${desc(n.type)}`.toLowerCase().includes(q));
          if (items.length === 0) return null;
          return (
            <section key={category} className="space-y-0.5" aria-label={t(`category.${category}`)}>
              <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {t(`category.${category}`)}
                {category === "trigger" && hasTrigger ? <span className="ml-1.5 normal-case tracking-normal">{t("replacesTrigger")}</span> : null}
              </p>
              {items.map((n) => {
                const needsApp = n.fields.find((f) => f.kind === "connection")?.apps;
                const missingApp = needsApp && !needsApp.some((a) => apps.has(a));
                const soon = n.status === "soon";
                return (
                  <button
                    key={n.type}
                    type="button"
                    disabled={soon}
                    draggable={!soon}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG_TYPE, n.type);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onClick={() => onAdd(n.type)}
                    title={missingApp ? t("needsApp") : undefined}
                    className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:pointer-events-none disabled:opacity-55"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px]">{name(n.type)}</span>
                      {soon ? null : <span className="block truncate text-[11.5px] text-muted-foreground">{desc(n.type)}</span>}
                    </span>
                    {soon ? <ComingSoon className="mt-0.5 text-[10px]" /> : missingApp ? <span className="mt-0.5 shrink-0 text-[10.5px] text-muted-foreground">{t("toConnect")}</span> : null}
                  </button>
                );
              })}
            </section>
          );
        })}
      </div>
    </div>
  );
}

type Message = { role: "user" | "assistant"; text: string; ops?: GraphOp[]; state?: "applied" | "pending" | "ignored"; note?: string };

/**
 * How the editor was opened: in guided mode (one sentence → a workflow, Mission 22), or from a conversation
 * (CHAT_PARITY 17.3: Cendr AI starts from it at once).
 */
export type EditorStart = { kind: "guided" } | { kind: "conversation"; conversationId: string; title: string | null };

/**
 * Cendr AI, docked in the side panel: the conversation scrolls, the box stays at the bottom. It really
 * edits the workflow (undo puts it back); a change that touches an action writing outside waits for
 * the person's "Appliquer". The same copilot in guided mode and from a conversation: only its first request
 * differs (`guided`, `fromConversation`), and guided mode shows its checklist once a proposal is applied.
 */
export const CopilotPanel = React.memo(function CopilotPanel({
  workflowId,
  getGraph,
  selected,
  readOnly,
  onApply,
  start = null,
  onStarted,
  onFirstSentence,
  checklist = null,
}: {
  workflowId: string;
  /** The workflow as it is when a request is sent (read then, so moving a step does not redraw the panel). */
  getGraph: () => WfGraph;
  selected: string | null;
  readOnly: boolean;
  onApply: (ops: GraphOp[]) => { applied: number; rejected: number };
  start?: EditorStart | null;
  /** The first request from the conversation was sent (the address forgets it: a reload does not send it again). */
  onStarted?: () => void;
  /** Guided mode: the person's sentence (the workflow takes its name). */
  onFirstSentence?: (text: string) => void;
  /** Guided mode: shown under the conversation once Cendr AI's proposal is applied. */
  checklist?: React.ReactNode;
}) {
  const t = useTranslations("workflows");
  const tErrors = useTranslations("errors");
  const [messages, setMessages] = React.useState<Message[]>([]);
  const [draft, setDraft] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const list = React.useRef<HTMLDivElement>(null);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const guided = start?.kind === "guided";
  const proposed = messages.some((m) => m.role === "assistant" && m.state === "applied");
  const examples = guided ? [t("guided.example1"), t("guided.example2"), t("guided.example3")] : [t("copilotExample1"), t("copilotExample2"), t("copilotExample3")];

  // The latest message stays in view.
  React.useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);
  // The box grows with the text, up to a few lines.
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [draft]);

  const update = (i: number, patch: Partial<Message>) => setMessages((all) => all.map((m, j) => (j === i ? { ...m, ...patch } : m)));

  const send = async (text: string, fromConversation: string | null = null) => {
    if (!text.trim() || busy || readOnly) return;
    const history = messages.slice(-6).map((m) => ({ role: m.role, text: m.text }));
    // Guided mode: the first sentence describes the whole workflow; what follows edits it as usual.
    const first = guided && !proposed;
    if (first) onFirstSentence?.(text);
    setMessages((m) => [...m, { role: "user", text }]);
    setDraft("");
    setBusy(true);
    const result = await runAction(() => copilotAction({ workflowId, graph: getGraph(), message: text, history, selected, fromConversation, guided: first }));
    setBusy(false);
    if (!result) {
      // Offline: the request is given back, to send again.
      setMessages((m) => m.slice(0, -1));
      setDraft(text);
      return;
    }
    if (!result.ok) {
      const wait = result.error === "rate_limited" && "fields" in result ? Number(result.fields?.retryAfter) || 1 : null;
      const error =
        wait !== null
          ? tErrors("rate_limited_wait", { seconds: wait })
          : t.has(`batchError.${result.error}` as "batchError.provider_error")
            ? t(`batchError.${result.error}` as "batchError.provider_error")
            : tErrors(result.error as "unknown");
      setMessages((m) => [...m, { role: "assistant", text: error }]);
      return;
    }
    const data = result.data!;
    const reply = data.reply || t("copilotDone");
    if (data.applied > 0 && data.sensitive) {
      setMessages((m) => [...m, { role: "assistant", text: reply, ops: data.ops, state: "pending" }]);
      return;
    }
    // Applied to the workflow as it is now (it may have changed while Cendr AI was answering).
    const applied = data.applied > 0 ? onApply(data.ops) : { applied: 0, rejected: data.rejected };
    const note = applied.rejected > 0 ? t("copilotRejected", { count: applied.rejected }) : undefined;
    setMessages((m) => [...m, { role: "assistant", text: reply, ...(applied.applied > 0 ? { state: "applied" as const } : {}), note }]);
  };

  // From a conversation: Cendr AI starts at once, given the conversation (masked and delimited by our server).
  const started = React.useRef(false);
  React.useEffect(() => {
    if (start?.kind !== "conversation" || started.current || readOnly) return;
    started.current = true;
    void send(t("fromChat.request", { title: start.title?.trim() || t("untitledConversation") }), start.conversationId);
    onStarted?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the editor opens from a conversation
  }, []);

  return (
    <div className="flex h-full flex-col" data-testid="copilot">
      <div ref={list} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4" aria-live="polite">
        {messages.length === 0 ? (
          <div className="space-y-3">
            <div className="flex items-start gap-2.5">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted">
                <SparklesIcon className="size-3.5" />
              </span>
              <p className="pt-1 text-[13px] leading-5">{guided ? t("guided.intro") : t("copilotIntro")}</p>
            </div>
            {guided ? (
              // Guided mode: the five steps ahead, in plain words.
              <ol className="list-decimal space-y-0.5 pl-12 text-xs text-muted-foreground" data-testid="guided-intro">
                {(["describe", "propose", "connect", "test", "activate"] as const).map((k) => (
                  <li key={k}>{t(`guided.step.${k}`)}</li>
                ))}
              </ol>
            ) : null}
            <div className="space-y-1.5">
              {examples.map((e) => (
                <button key={e} type="button" disabled={readOnly} onClick={() => void send(e)} className="block w-full rounded-xl border px-3 py-2 text-left text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50">
                  {e}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="flex justify-end pl-8 animate-message-in">
              <p className="max-w-full whitespace-pre-wrap break-words rounded-2xl bg-muted px-3.5 py-2 text-[13px] leading-5">{m.text}</p>
            </div>
          ) : (
            <div key={i} className="space-y-2 text-[13px] leading-5 animate-message-in">
              <p>
                {m.text}
                {m.note ? <span className="text-muted-foreground"> {m.note}</span> : null}
              </p>
              {m.state === "applied" ? (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CheckIcon className="size-3.5" />
                  {t("copilotApplied")}
                </p>
              ) : null}
              {m.state === "ignored" ? (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <MinusIcon className="size-3.5" />
                  {t("copilotIgnored")}
                </p>
              ) : null}
              {m.state === "pending" && m.ops ? (
                <div className="space-y-2 rounded-xl border bg-warning-soft/40 p-3">
                  <p className="flex items-start gap-2 text-xs">
                    <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
                    {t("copilotPreview", { count: m.ops.length })}
                  </p>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => {
                        const r = onApply(m.ops!);
                        update(i, { state: r.applied > 0 ? "applied" : "ignored", note: r.rejected > 0 ? t("copilotRejected", { count: r.rejected }) : undefined });
                      }}
                    >
                      {t("copilotApply")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => update(i, { state: "ignored" })}>
                      {t("copilotIgnore")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ),
        )}
        {busy ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <LoaderIcon className="size-3.5 animate-spin motion-reduce:animate-none" />
            {t("copilotThinking")}
          </p>
        ) : null}
        {guided && proposed ? checklist : null}
      </div>
      <form
        className="shrink-0 border-t p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <div className="flex items-end gap-2 rounded-[22px] border bg-card px-3 py-1.5 transition-colors focus-within:border-ring">
          <textarea
            ref={box}
            value={draft}
            rows={1}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send(draft);
              }
            }}
            placeholder={guided && !proposed ? t("guided.placeholder") : t("copilotPlaceholder")}
            aria-label={guided && !proposed ? t("guided.placeholder") : t("copilotPlaceholder")}
            disabled={readOnly}
            className="max-h-36 min-h-7 flex-1 resize-none bg-transparent py-1 text-[13px] leading-5 outline-none placeholder:text-muted-foreground disabled:opacity-50"
          />
          <Button type="submit" size="icon-sm" className="mb-0.5 size-7" disabled={readOnly || busy || !draft.trim()} aria-label={t("send")}>
            <ArrowUpIcon />
          </Button>
        </div>
      </form>
    </div>
  );
});

export type RunSummary = { id: string; mode: string; status: string; createdAt: string };

/**
 * Tests and runs: test data, "Lancer un test" (the draft; AI and reads for real, actions only shown),
 * the run step by step (a step opens on the canvas), and the recent runs.
 */
export function RunsPanel({
  input,
  onInput,
  inputRef,
  run,
  runs,
  starting,
  active,
  readOnly,
  onTest,
  onRunNow,
  onOpenRun,
  onFocusStep,
  onDecided,
  estimate,
}: {
  /** What one run should cost (Mission 22), read while this panel is shown. */
  estimate: RunEstimate | null;
  input: string;
  onInput: (value: string) => void;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  run: RunView | null;
  runs: RunSummary[];
  starting: boolean;
  active: boolean;
  readOnly: boolean;
  onTest: () => void;
  onRunNow: () => void;
  onOpenRun: (id: string) => void;
  onFocusStep: (nodeId: string) => void;
  /** The person answered the run's approval: the run is read again. */
  onDecided: () => void;
}) {
  const t = useTranslations("workflows");
  const format = useFormatter();
  // A run just started is "now", never "in 2 seconds" (the database's clock may be ahead of this one).
  const now = useNow({ updateInterval: 10_000 });
  const runLabel = (mode: string) => (mode === "test" ? t("testRun") : t("liveRun"));
  const duration = run?.finishedAt ? Date.parse(run.finishedAt) - Date.parse(run.createdAt) : null;
  return (
    <div className="h-full space-y-5 overflow-y-auto overscroll-contain px-4 py-4" data-testid="runs-panel">
      <div className="space-y-2">
        <label htmlFor="test-input" className="text-xs font-medium">
          {t("testInput")}
        </label>
        <textarea
          id="test-input"
          ref={inputRef}
          value={input}
          onChange={(e) => onInput(e.target.value)}
          rows={4}
          disabled={readOnly}
          className="w-full resize-y rounded-xl border bg-transparent px-3 py-2 text-[13px] outline-none transition-colors focus-visible:border-ring"
        />
        <p className="text-[11.5px] leading-4 text-muted-foreground">{t("testHint")}</p>
        <Estimate estimate={estimate} className="rounded-lg bg-muted/60 px-3 py-2 text-xs" />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={onTest} disabled={starting || readOnly}>
            {starting ? <LoaderIcon className="animate-spin motion-reduce:animate-none" /> : <FlaskConicalIcon />}
            {t("runTest")}
          </Button>
          {active ? (
            <Button size="sm" variant="outline" onClick={onRunNow} disabled={starting || readOnly}>
              {t("runNow")}
            </Button>
          ) : null}
        </div>
      </div>

      {run ? (
        <section className="space-y-2" data-testid="run-detail" aria-label={runLabel(run.mode)}>
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-medium">{runLabel(run.mode)}</h3>
            <Badge variant={run.status === "failed" ? "outline" : "neutral"} className={cn(run.status === "failed" && "text-destructive")}>
              {t(`runStatus.${run.status as "succeeded"}`)}
            </Badge>
            {duration !== null ? <span className="ml-auto text-xs text-muted-foreground">{format.number(duration / 1000, { style: "unit", unit: "second", unitDisplay: "narrow", maximumFractionDigits: 1 })}</span> : null}
          </div>
          {run.errorCode ? <p className={cn("text-xs", run.status === "cancelled" ? "text-muted-foreground" : "text-destructive")}>{runError(t, run.errorCode)}</p> : null}
          {run.credits > 0 ? <p className="text-xs text-muted-foreground">{t("credits", { credits: Math.round(run.credits * 10_000) / 10_000 })}</p> : null}
          {run.status === "waiting" ? (
            run.approval ? (
              <ApprovalReview approval={run.approval} onDecided={onDecided} className="motion-pop" />
            ) : (
              <p className="flex items-start gap-2 rounded-xl border px-3 py-2 text-xs text-muted-foreground" data-testid="run-waiting">
                <HourglassIcon className="mt-px size-3.5 shrink-0 text-warning" />
                {run.steps.some((s) => s.status === "waiting" && s.nodeType === "logic.approval") || !run.resumeAt
                  ? t("approval.waitingOther")
                  : t("approval.waitingUntil", { time: format.dateTime(new Date(run.resumeAt), { dateStyle: "short", timeStyle: "short" }) })}
              </p>
            )
          ) : null}
          <ol className="divide-y rounded-xl border">
            {run.steps.map((s) => (
              <li key={`${s.nodeId}-${s.iteration}`}>
                <button type="button" onClick={() => onFocusStep(stepNodeId(s.nodeId))} className="w-full space-y-1 px-3 py-2 text-left text-xs transition-colors hover:bg-accent/60">
                  <span className="flex items-center gap-2">
                    <StepIcon status={s.errorCode?.startsWith("approval_") ? "refused" : s.status} />
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {t(`node.${nodeKey(s.nodeType)}` as "node.trigger_manual")}
                      {s.iteration ? ` #${s.iteration}` : ""}
                    </span>
                    <span className="shrink-0 text-muted-foreground">
                      {s.errorCode === "approval_refused" ? t("stepStatus.refused") : s.errorCode === "approval_expired" ? t("stepStatus.expired") : t(`stepStatus.${s.status as "succeeded"}`)}
                      {s.durationMs !== null && s.durationMs > 0 ? ` · ${format.number(s.durationMs, { style: "unit", unit: "millisecond", unitDisplay: "narrow" })}` : ""}
                    </span>
                  </span>
                  {s.errorCode && !s.errorCode.startsWith("approval_") ? <span className="block pl-6 text-destructive">{runError(t, s.errorCode)}</span> : null}
                  {s.nodeType === "logic.parallel" || s.nodeType === "logic.join" ? (
                    <Branches type={s.nodeType} value={s.output} />
                  ) : s.output !== null && s.output !== undefined && nodeDef(s.nodeType)?.category !== "trigger" ? (
                    <Output value={s.output} />
                  ) : null}
                </button>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {runs.length > 0 ? (
        <section className="space-y-2" aria-labelledby="wf-history">
          <h3 id="wf-history" className="text-xs font-medium">
            {t("history")}
          </h3>
          <ul className="divide-y rounded-xl border text-xs" data-testid="run-history">
            {runs.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onOpenRun(r.id)} className={cn("flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/60", run?.id === r.id && "bg-accent/50")}>
                  <StepIcon status={r.status} />
                  <span className="min-w-0 flex-1 truncate">
                    {runLabel(r.mode)} · {format.relativeTime(new Date(Math.min(Date.parse(r.createdAt), now.getTime())), now)}
                  </span>
                  <span className="shrink-0 text-muted-foreground">{t(`runStatus.${r.status as "succeeded"}`)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function runError(t: ReturnType<typeof useTranslations<"workflows">>, code: string) {
  return t.has(`runError.${code}` as "runError.provider_error") ? t(`runError.${code}` as "runError.provider_error") : code;
}

function StepIcon({ status }: { status: string }) {
  const c = "size-4 shrink-0";
  if (status === "succeeded") return <CircleCheckIcon className={cn(c, "text-success")} aria-hidden />;
  if (status === "simulated") return <CircleDashedIcon className={cn(c, "text-brand")} aria-hidden />;
  if (status === "failed") return <CircleXIcon className={cn(c, "text-destructive")} aria-hidden />;
  if (status === "waiting") return <HourglassIcon className={cn(c, "text-warning")} aria-hidden />;
  if (status === "refused") return <CircleXIcon className={cn(c, "text-muted-foreground")} aria-hidden />;
  if (status === "running" || status === "queued") return <LoaderIcon className={cn(c, "animate-spin text-muted-foreground motion-reduce:animate-none")} aria-hidden />;
  return <MinusIcon className={cn(c, "text-muted-foreground")} aria-hidden />;
}

/** "En parallèle" and "Rejoindre les branches" in words: which branches ran, which arrived. */
function Branches({ type, value }: { type: string; value: unknown }) {
  const t = useTranslations("workflows");
  const o = (value ?? {}) as { branches?: unknown; arrived?: unknown; first?: unknown; mode?: unknown };
  const names = (list: unknown) => (Array.isArray(list) ? list.filter((b): b is string => typeof b === "string" && /^b[1-3]$/.test(b)).map((b) => t(`handle.${b}` as "handle.b1")).join(", ") : "");
  const text =
    type === "logic.parallel"
      ? names(o.branches) && t("branchesRan", { list: names(o.branches) })
      : names(o.arrived) && (o.mode === "any" && typeof o.first === "string" ? t("branchesFirst", { first: names([o.first]) }) : t("branchesArrived", { list: names(o.arrived) }));
  return text ? <span className="block pl-6 text-muted-foreground">{text}</span> : null;
}

/** A step's result, readable: a text as text, a simulated action as what it would have sent, else key: value. */
function Output({ value }: { value: unknown }) {
  const t = useTranslations("workflows");
  // A test's approval: what would have been asked, as the person asked would see it.
  if (value && typeof value === "object" && (value as { would_ask?: unknown }).would_ask) {
    const v = value as { message?: string; preview?: unknown };
    return (
      <span className="block space-y-1.5 pl-6 text-muted-foreground">
        <span className="block">{t("approval.simulated")}</span>
        {v.message ? <span className="block whitespace-pre-wrap break-words text-foreground/80">{v.message}</span> : null}
        <span className="block text-foreground">
          <PreviewList preview={readPreview(v.preview)} />
        </span>
      </span>
    );
  }
  // An answered approval, or a step the run stopped waiting for: nothing more to show.
  if (value && typeof value === "object" && ("decision" in (value as object) || "withdrawn" in (value as object) || "expires_at" in (value as object))) return null;
  // Posted into a conversation (CHAT_PARITY 17.2): said in words (the step's settings link to it).
  const posted = value && typeof value === "object" ? (value as { message?: unknown; conversation?: unknown; test?: unknown }) : null;
  if (typeof posted?.message === "string" && typeof posted.conversation === "string") {
    return <span className="block pl-6 text-muted-foreground">{posted.test ? t("postedInTest") : t("postedIn")}</span>;
  }
  const shown = value && typeof value === "object" && !Array.isArray(value) && (value as { not_sent?: unknown }).not_sent ? (value as { would?: unknown }).would : value;
  const text = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 1) ?? "");
  if (shown && typeof shown === "object" && !Array.isArray(shown)) {
    // The model that wrote a text is said where the text is posted, not here.
    const entries = Object.entries(shown as Record<string, unknown>).filter(([k]) => k !== "passages" && k !== "model");
    if (entries.length === 1 && entries[0][0] === "text") return <span className="block max-h-40 overflow-y-auto whitespace-pre-wrap break-words pl-6 text-muted-foreground">{text(entries[0][1]).slice(0, 2000)}</span>;
    return (
      <span className="block max-h-40 space-y-0.5 overflow-y-auto pl-6 text-muted-foreground">
        {entries.slice(0, 12).map(([k, v]) => (
          <span key={k} className="block whitespace-pre-wrap break-words">
            <span className="text-foreground/80">{k}</span>
            {": "}
            {v === null ? "—" : text(v).slice(0, 400)}
          </span>
        ))}
      </span>
    );
  }
  return <span className="block max-h-40 overflow-y-auto whitespace-pre-wrap break-words pl-6 text-muted-foreground">{text(shown).slice(0, 2000)}</span>;
}

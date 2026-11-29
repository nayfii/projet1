"use client";

import * as React from "react";
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, Handle, Position, type EdgeProps, type NodeProps } from "@xyflow/react";
import { useTranslations } from "next-intl";
import { BotIcon, CircleAlertIcon, CircleCheckIcon, CircleDashedIcon, CircleXIcon, GitBranchIcon, HourglassIcon, LoaderIcon, PlayIcon, PlugIcon, PlusIcon, XIcon, ZapIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { handlesOf, nodeDef, type NodeCategory } from "../nodes";

export type StepData = { type: string; config: Record<string, unknown>; issues: number; run?: string };
export type LinkData = { label?: string };

const ICONS: Record<NodeCategory, React.ComponentType<{ className?: string }>> = { trigger: PlayIcon, ai: BotIcon, apps: PlugIcon, logic: GitBranchIcon, action: ZapIcon };

export const nodeKey = (type: string) => type.replace(".", "_");

/** What the steps and links on the canvas may ask the editor (add a step after one, remove a link). */
export const CanvasActions = React.createContext<{ readOnly: boolean; addAfter: (id: string, handle: string) => void; removeLink: (id: string) => void }>({
  readOnly: true,
  addAfter: () => {},
  removeLink: () => {},
});

/** One step on the canvas: what it is, a hint of its settings, problems and the last test's result. */
export function StepNode({ id, data, selected }: NodeProps) {
  const t = useTranslations("workflows");
  const actions = React.useContext(CanvasActions);
  const d = data as unknown as StepData;
  const def = nodeDef(d.type);
  const category = def?.category ?? "logic";
  const Icon = ICONS[category];
  // The step's exits as configured (an error branch adds "Erreur").
  const handles = handlesOf({ type: d.type, config: d.config });
  const summary = d.type === "trigger.schedule" ? scheduleSummary(d.config, t) : summarize(d.config);
  const at = (i: number) => `${((i + 1) / (handles.length + 1)) * 100}%`;
  return (
    <div
      className={cn(
        "group/step relative w-60 rounded-xl border bg-card text-card-foreground shadow-xs transition-[border-color,box-shadow] duration-150 ease-out motion-reduce:transition-none",
        selected ? "border-foreground/45 ring-[3px] ring-ring/20" : "hover:border-foreground/25",
        !selected && d.issues > 0 && "border-warning/60",
        !selected && d.run === "failed" && "border-destructive/60",
      )}
      data-testid={`node-${d.type}`}
    >
      {category !== "trigger" ? <Handle type="target" position={Position.Top} className="wf-handle" /> : null}
      <div className="flex items-start gap-2.5 px-3 py-2.5">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Icon className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">{t(`category.${category}`)}</p>
          <p className="truncate text-[13px] font-medium leading-5">{t(`node.${nodeKey(d.type)}` as "node.trigger_manual")}</p>
          {summary ? <p className="truncate text-[11.5px] text-muted-foreground">{summary}</p> : null}
        </div>
        <StepStatus status={d.run} issues={d.issues} />
      </div>
      {handles.length > 1 ? (
        <div className="relative h-5 border-t" aria-hidden>
          {handles.map((h, i) => (
            <span key={h} className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 text-[10.5px] leading-none text-muted-foreground" style={{ left: at(i) }}>
              {t(`handle.${h}` as "handle.true")}
            </span>
          ))}
        </div>
      ) : null}
      {handles.map((h, i) => (
        <Handle key={h} id={h} type="source" position={Position.Bottom} style={{ left: at(i) }} className="wf-handle" />
      ))}
      {!actions.readOnly
        ? handles.map((h, i) => (
            // A small "+" under each exit (on hover, or when the step is selected): add a step right after.
            // Its area only catches the pointer while the step is hovered or selected (links stay clickable).
            <span
              key={h}
              className={cn("nodrag nopan pointer-events-none absolute top-[calc(100%+6px)] flex h-7 w-8 -translate-x-1/2 items-center justify-center group-hover/step:pointer-events-auto", selected && "pointer-events-auto")}
              style={{ left: at(i) }}
            >
              <button
                type="button"
                aria-label={handles.length > 1 ? t("addAfterExit", { exit: t(`handle.${h}` as "handle.true") }) : t("addAfter")}
                onClick={(e) => {
                  e.stopPropagation();
                  actions.addAfter(id, h);
                }}
                className={cn(
                  "flex size-5 items-center justify-center rounded-full border bg-card text-muted-foreground opacity-0 shadow-xs transition-opacity duration-150 hover:text-foreground focus-visible:opacity-100 group-hover/step:opacity-100 motion-reduce:transition-none",
                  selected && "opacity-100",
                )}
              >
                <PlusIcon className="size-3" />
              </button>
            </span>
          ))
        : null}
    </div>
  );
}

function StepStatus({ status, issues }: { status?: string; issues: number }) {
  const t = useTranslations("workflows");
  const icon = "size-4 shrink-0";
  if (status === "succeeded") return <CircleCheckIcon className={cn(icon, "text-success")} aria-label={t("stepStatus.succeeded")} />;
  if (status === "simulated") return <CircleDashedIcon className={cn(icon, "text-brand")} aria-label={t("stepStatus.simulated")} />;
  if (status === "failed") return <CircleXIcon className={cn(icon, "text-destructive")} aria-label={t("stepStatus.failed")} />;
  if (status === "running") return <LoaderIcon className={cn(icon, "animate-spin text-muted-foreground motion-reduce:animate-none")} aria-label={t("stepStatus.running")} />;
  if (status === "waiting") return <HourglassIcon className={cn(icon, "text-warning")} aria-label={t("stepStatus.waiting")} />;
  if (issues > 0) return <CircleAlertIcon className={cn(icon, "text-warning")} aria-label={t("needsSettings")} />;
  return null;
}

/** A link between two steps: its exit's name for branches; selected, a button removes it. */
export function StepEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, data, style }: EdgeProps) {
  const t = useTranslations("workflows");
  const actions = React.useContext(CanvasActions);
  const [path, labelX, labelY] = getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 14 });
  const label = (data as LinkData | undefined)?.label;
  const removable = selected && !actions.readOnly;
  return (
    <>
      <BaseEdge id={id} path={path} style={style} interactionWidth={20} />
      {label || removable ? (
        <EdgeLabelRenderer>
          <div className="nodrag nopan pointer-events-auto absolute flex items-center gap-1" style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}>
            {label ? <span className="rounded-full border bg-background px-1.5 py-px text-[10.5px] text-muted-foreground">{label}</span> : null}
            {removable ? (
              <button
                type="button"
                aria-label={t("removeLink")}
                onClick={() => actions.removeLink(id)}
                className="flex size-6 items-center justify-center rounded-full border bg-card text-muted-foreground shadow-xs transition-colors duration-150 hover:text-destructive"
              >
                <XIcon className="size-3.5" />
              </button>
            ) : null}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

/** "Du lundi au vendredi · 08:00": a schedule in words. */
function scheduleSummary(config: Record<string, unknown>, t: ReturnType<typeof useTranslations<"workflows">>): string {
  const frequency = String(config.frequency ?? "");
  if (!frequency) return "";
  const when = t.has(`option.${frequency}` as "option.daily") ? t(`option.${frequency}` as "option.daily") : frequency;
  if (frequency === "hourly") return when;
  const day = frequency === "weekly" ? ` · ${t(`weekday.${String(config.weekday ?? "1")}` as "weekday.1")}` : "";
  return `${when}${day} · ${String(config.time ?? "08:00")}`;
}

function summarize(config: Record<string, unknown>): string {
  for (const key of ["prompt", "input", "query", "subject", "text", "title", "question", "left", "frequency", "template"]) {
    const v = config[key];
    if (typeof v === "string" && v.trim()) return v.replace(/\s+/g, " ").slice(0, 60);
  }
  return "";
}

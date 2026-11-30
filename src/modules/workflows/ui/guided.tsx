"use client";

import * as React from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRightIcon, CircleAlertIcon, CircleCheckIcon, CircleDashedIcon, CircleXIcon, FlaskConicalIcon, LoaderIcon, PlayIcon, PlugIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RunEstimate } from "../cost";
import type { GraphIssue, WfGraph, WfNode } from "../graph";
import { nodeDef } from "../nodes";
import type { RunView } from "../server/actions";
import { Estimate } from "./estimate";
import type { EditorContext } from "./settings-panel";
import { nodeKey } from "./step-node";

export type GuidedChecklistProps = {
  graph: WfGraph;
  context: EditorContext;
  issues: GraphIssue[];
  /** The latest test (or run) shown in the editor. */
  run: RunView | null;
  starting: boolean;
  active: boolean;
  pending: boolean;
  estimate: RunEstimate | null;
  onTest: () => void;
  onActivate: () => void;
  onShowRun: () => void;
  onFocusStep: (id: string) => void;
};

/** The steps from the trigger down, in the order a run meets them. */
function inOrder(graph: WfGraph): WfNode[] {
  const trigger = graph.nodes.find((n) => nodeDef(n.type)?.category === "trigger");
  if (!trigger) return graph.nodes;
  const seen = new Set<string>([trigger.id]);
  const order: WfNode[] = [trigger];
  for (let i = 0; i < order.length; i++) {
    for (const e of graph.edges) {
      const next = e.source === order[i].id ? graph.nodes.find((n) => n.id === e.target) : undefined;
      if (next && !seen.has(next.id)) {
        seen.add(next.id);
        order.push(next);
      }
    }
  }
  return [...order, ...graph.nodes.filter((n) => !seen.has(n.id))];
}

/**
 * Guided mode (Mission 22), under Cendr AI's proposal: what the workflow will do in plain words, the connections
 * still missing (with the way to Plugins), the estimated credits per run, then "Tester" (test mode: AI and reads
 * for real, actions only shown) and "Activer" (Play, with its warning when it may act outside). Nothing acts on
 * an outside system before "Activer".
 */
export function GuidedChecklist({ graph, context, issues, run, starting, active, pending, estimate, onTest, onActivate, onShowRun, onFocusStep }: GuidedChecklistProps) {
  const t = useTranslations("workflows");
  const tApps = useTranslations("integrations");
  const locale = useLocale();
  const steps = inOrder(graph);
  const missing = steps.flatMap((n) => {
    const field = nodeDef(n.type)?.fields.find((f) => f.kind === "connection");
    if (!field) return [];
    const chosen = context.connections.find((c) => c.id === n.config.connection && c.apps.some((a) => field.apps?.includes(a)));
    return chosen ? [] : [{ node: n, apps: (field.apps ?? []).map((a) => tApps(`app.${a}` as "app.gmail")) }];
  });
  const others = issues.filter((i) => !(i.code === "missing_field" && i.field === "connection") && i.code !== "bad_connection");
  const testState = !run ? "none" : run.status === "succeeded" ? "ok" : run.status === "failed" || run.status === "cancelled" ? "failed" : "running";
  const list = new Intl.ListFormat(locale, { type: "disjunction" });

  return (
    <section className="motion-pop space-y-3 rounded-xl border bg-card p-3.5 text-[13px]" data-testid="guided-checklist" aria-labelledby="guided-title">
      <h3 id="guided-title" className="font-medium">
        {t("guided.title")}
      </h3>
      <ol className="space-y-3">
        <Item done label={t("guided.steps")}>
          <ol className="mt-1 space-y-0.5 text-xs text-muted-foreground" data-testid="guided-steps">
            {steps.map((n, i) => (
              <li key={n.id}>
                <button type="button" className="text-left hover:text-foreground" onClick={() => onFocusStep(n.id)}>
                  {`${i + 1}. ${t(`node.${nodeKey(n.type)}` as "node.trigger_manual")}`}
                  {n.type === "trigger.schedule" && typeof n.config.frequency === "string" ? ` · ${t(`option.${n.config.frequency}` as "option.daily")}${n.config.frequency === "weekly" ? ` (${t(`weekday.${String(n.config.weekday ?? "1")}` as "weekday.1")})` : ""}${n.config.frequency !== "hourly" ? ` ${String(n.config.time ?? "08:00")}` : ""}` : ""}
                </button>
              </li>
            ))}
          </ol>
        </Item>
        <Item done={missing.length === 0} label={missing.length ? t("guided.connectionsMissing", { count: missing.length }) : t("guided.connectionsOk")}>
          {missing.length ? (
            <ul className="mt-1 space-y-1 text-xs" data-testid="guided-missing">
              {missing.map(({ node, apps }) => (
                <li key={node.id} className="flex items-start gap-2">
                  <PlugIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
                  <span className="min-w-0">
                    <span className="block">{t("guided.connect", { step: t(`node.${nodeKey(node.type)}` as "node.trigger_manual"), apps: list.format(apps) })}</span>
                    <Link href="/integrations" className="inline-flex items-center gap-0.5 font-medium underline-offset-2 hover:underline">
                      {t("guided.openPlugins")}
                      <ArrowRightIcon className="size-3" />
                    </Link>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </Item>
        {others.length ? (
          <Item done={false} label={t("issuesCount", { count: others.length })}>
            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
              {others.slice(0, 5).map((i, k) => (
                <li key={k}>
                  <button type="button" className="text-left hover:text-foreground" onClick={() => i.node && onFocusStep(i.node)}>
                    {`${i.node ? `${t(`node.${nodeKey(graph.nodes.find((n) => n.id === i.node)?.type ?? "")}` as "node.trigger_manual")} · ` : ""}${t(`issue.${i.code}`)}`}
                  </button>
                </li>
              ))}
            </ul>
          </Item>
        ) : null}
        <Item done={testState === "ok"} failed={testState === "failed"} label={t("guided.test")}>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("guided.testHint")}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={onTest} disabled={starting || testState === "running"} data-testid="guided-test">
              {starting || testState === "running" ? <LoaderIcon className="animate-spin motion-reduce:animate-none" /> : <FlaskConicalIcon />}
              {t("test")}
            </Button>
            {run ? (
              <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={onShowRun} aria-live="polite">
                {t(`runStatus.${run.status as "succeeded"}`)}
              </button>
            ) : null}
          </div>
        </Item>
        <Item done={active} label={active ? t("guided.active") : t("guided.activate")}>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("guided.activateHint")}</p>
          {!active ? (
            <Button size="sm" className="mt-1.5" onClick={onActivate} disabled={pending} data-testid="guided-activate">
              {pending ? <LoaderIcon className="animate-spin motion-reduce:animate-none" /> : <PlayIcon />}
              {t("guided.activateButton")}
            </Button>
          ) : null}
        </Item>
      </ol>
      <div className="rounded-lg bg-muted/60 px-3 py-2 text-xs">
        <Estimate estimate={estimate} />
      </div>
    </section>
  );
}

function Item({ done, failed = false, label, children }: { done: boolean; failed?: boolean; label: string; children?: React.ReactNode }) {
  const icon = failed ? <CircleXIcon className="size-4 text-destructive" /> : done ? <CircleCheckIcon className="size-4 text-success" /> : <CircleDashedIcon className="size-4 text-muted-foreground" />;
  return (
    <li className="flex items-start gap-2">
      <span className={cn("mt-0.5 shrink-0", done && "motion-pop")} aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium leading-5">
          {label}
          {failed ? <CircleAlertIcon className="ml-1 inline size-3.5 text-destructive" aria-hidden /> : null}
        </p>
        {children}
      </div>
    </li>
  );
}

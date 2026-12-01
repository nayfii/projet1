"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import type { RunEstimate } from "../cost";
import type { WfGraph } from "../graph";
import { estimateRunAction } from "../server/actions";

/**
 * The estimate of the graph being edited, asked of our server (the catalogue's prices are there) only while it is
 * shown (`enabled`), half a second after the last change that can change it: moving a step changes nothing.
 */
export function useRunEstimate(graph: WfGraph, enabled: boolean): RunEstimate | null {
  const [estimate, setEstimate] = React.useState<RunEstimate | null>(null);
  // Written once per change of the graph given (the editor gives its steps alone: the same object while a step moves).
  const key = React.useMemo(
    () =>
      enabled
        ? JSON.stringify({ nodes: graph.nodes.map((n) => ({ id: n.id, type: n.type, position: { x: 0, y: 0 }, config: n.config })), edges: graph.edges, settings: graph.settings })
        : null,
    [graph, enabled],
  );
  React.useEffect(() => {
    if (!key) return;
    let stale = false;
    const timer = window.setTimeout(async () => {
      const result = await estimateRunAction({ graph: JSON.parse(key) }).catch(() => null);
      if (!stale && result?.ok) setEstimate(result.data!);
    }, 500);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [key]);
  return estimate;
}

/**
 * "Environ 0,42 crédit par exécution (estimation) · au plus 3,1" (Mission 22): the catalogue's prices for the
 * models the steps would use, and the token counts assumed in `cost.ts`. Credits only (CLAUDE.md §11: customers
 * see credits). A placeholder of the same height while it is read.
 */
export function Estimate({ estimate, className }: { estimate: RunEstimate | null; className?: string }) {
  const t = useTranslations("workflows");
  const format = useFormatter();
  if (!estimate) return <span className={`motion-shimmer block h-4 w-48 rounded bg-muted ${className ?? ""}`} aria-hidden />;
  const n = (value: number) => format.number(value, { maximumFractionDigits: value < 1 ? 2 : 1 });
  // A workflow's own budget per run stops it before it costs more.
  const max = estimate.budget !== null ? Math.min(estimate.max, estimate.budget) : estimate.max;
  return (
    <span className={`block ${className ?? ""}`} data-testid="run-estimate">
      <span className="font-medium">{t("estimate.line", { credits: n(estimate.credits), count: estimate.credits })}</span>
      {max > estimate.credits ? <span className="text-muted-foreground">{` · ${t("estimate.max", { credits: n(max) })}`}</span> : null}
      {estimate.auto ? <span className="block text-muted-foreground">{t("estimate.auto")}</span> : null}
      {estimate.unpriced ? <span className="block text-muted-foreground">{t("estimate.unpriced")}</span> : null}
      {estimate.startsOthers ? <span className="block text-muted-foreground">{t("estimate.others")}</span> : null}
    </span>
  );
}

"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { CheckIcon, CircleIcon, MinusIcon, GlobeIcon, XIcon } from "lucide-react";
import { Spinner } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import type { ResearchState, ResearchStepStatus } from "../types";

/**
 * A deep research while it runs (docs/CHAT_PARITY.md 17.4), Confronter's pattern: one line per search of the plan and
 * one for the report, each with its state as the stream says it. Screen readers hear a short summary when it changes.
 * Loaded only while a research is shown (`React.lazy` in `message-item.tsx`); the answer holds the report once done.
 */
export default function ResearchProgress({ state }: { state: ResearchState }) {
  const t = useTranslations("research");
  const total = state.steps.length;
  const done = state.status.filter((s) => s === "complete" || s === "error" || s === "skipped").length;
  const announce = state.report === "running" ? t("progress.announceReport") : t("progress.announce", { done, total });
  return (
    <section className="motion-fade space-y-2 rounded-xl border bg-card px-4 py-3" aria-label={t("title")} data-testid="research-progress">
      <p className="flex items-center gap-2 text-[13px] font-medium">
        <GlobeIcon className="size-4 text-brand" />
        {t("title")}
      </p>
      <ol className="space-y-1.5">
        {state.steps.map((step, i) => (
          <Line key={i} label={t("progress.search", { n: i + 1, total })} text={step} status={state.status[i] ?? null} />
        ))}
        <Line label={t("progress.report")} text={null} status={state.report} />
      </ol>
      <p className="text-xs text-muted-foreground">{t("progress.stopHint")}</p>
      <p className="sr-only" aria-live="polite" role="status">
        {announce}
      </p>
    </section>
  );
}

function Line({ label, text, status }: { label: string; text: string | null; status: ResearchStepStatus | null }) {
  const t = useTranslations("research");
  return (
    <li className="flex items-start gap-2 text-[13px]" data-status={status ?? "waiting"}>
      <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
        {status === "running" ? (
          <Spinner className="size-3.5 text-brand" />
        ) : status === "complete" ? (
          <CheckIcon className="motion-pop size-3.5 text-success" aria-hidden />
        ) : status === "error" ? (
          <XIcon className="motion-pop size-3.5 text-destructive" aria-hidden />
        ) : status === "skipped" ? (
          <MinusIcon className="size-3.5 text-muted-foreground" aria-hidden />
        ) : (
          <CircleIcon className="size-2 text-muted-foreground/60" aria-hidden />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("font-medium", status === "running" ? "text-shimmer" : status ? "text-foreground" : "text-muted-foreground")}>{label}</span>
        <span className="text-muted-foreground"> · {t(`progress.status.${status ?? "waiting"}`)}</span>
        {text ? <span className="block break-words text-muted-foreground">{text}</span> : null}
      </span>
    </li>
  );
}

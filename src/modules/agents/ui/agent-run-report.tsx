"use client";

import { useFormatter, useTranslations } from "next-intl";
import { BanIcon, CheckCircle2Icon, CircleAlertIcon, EyeIcon, HourglassIcon, OctagonPauseIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AgentCall, AgentRunReport as Report } from "../run-report";

/**
 * What one run of an app did, under its answer (Mission 23), in plain words: its level, each call to a connected
 * app and what came of it (read, prepared as a card, done, refused by the level…), how many actions out of the
 * run's limit, the credits used against its budget, and why it stopped early. Loaded on demand, only under an
 * answer whose run did something. What was read is cited just below (the apps' sources); what was prepared is the
 * card just below.
 */

const ICON: Record<AgentCall["outcome"], typeof EyeIcon> = {
  read: EyeIcon,
  proposed: HourglassIcon,
  done: CheckCircle2Icon,
  refused_level: BanIcon,
  unavailable: CircleAlertIcon,
  invalid: CircleAlertIcon,
  failed: CircleAlertIcon,
  limit: OctagonPauseIcon,
};

export function AgentRunReport({ report }: { report: Report }) {
  const t = useTranslations("tools");
  const tApps = useTranslations("integrations");
  const format = useFormatter();
  const credits = (value: number) => format.number(value, { maximumFractionDigits: value < 10 ? 2 : 0 });
  const app = (c: AgentCall) => (c.app && tApps.has(`app.${c.app}` as "app.gmail") ? tApps(`app.${c.app}` as "app.gmail") : t("agentRun.unknownApp"));
  const capability = (c: AgentCall) => {
    const key = `capability.${c.capability.replace(".", "_")}` as "capability.gmail_search";
    return tApps.has(key) ? tApps(key) : c.capability;
  };
  const counted = report.calls.filter((c) => c.outcome !== "limit").length;
  return (
    <section className="motion-fade space-y-1.5 rounded-xl bg-muted/60 px-3 py-2.5" data-testid="agent-run" data-level={report.level} aria-label={t("agentRun.title")}>
      <p className="text-xs text-muted-foreground">
        {t("agentRun.title")} · {t("agentRun.level", { level: t(`autonomy.levels.${report.level}`) })}
      </p>
      {report.calls.length ? (
        <ul className="space-y-1 text-[13px] leading-5">
          {report.calls.map((c, i) => {
            const Icon = ICON[c.outcome];
            const values = { app: app(c), capability: capability(c), items: c.items ?? 0 };
            return (
              <li key={i} className="flex items-start gap-2" data-testid="agent-run-call" data-outcome={c.outcome}>
                <Icon className={cn("mt-0.5 size-3.5 shrink-0", c.outcome === "done" ? "text-success" : c.outcome === "read" || c.outcome === "proposed" ? "text-muted-foreground" : "text-warning")} aria-hidden />
                <span className="min-w-0 break-words">{t(`agentRun.${c.outcome}`, values)}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="text-xs text-muted-foreground" data-testid="agent-run-usage">
        {t("agentRun.calls", { count: counted, max: report.maxCalls })}
        {" · "}
        {report.budget !== null ? t("agentRun.creditsOf", { credits: credits(report.credits), budget: credits(report.budget) }) : t("agentRun.credits", { credits: credits(report.credits) })}
      </p>
      {report.stopped ? (
        <p className="rounded-lg bg-warning-soft px-2.5 py-1.5 text-[13px]" data-testid="agent-run-stopped" data-reason={report.stopped}>
          {report.stopped === "budget" ? t("agentRun.stoppedBudget", { budget: credits(report.budget ?? 0) }) : t("agentRun.stoppedSteps", { max: report.maxCalls })}
        </p>
      ) : null}
    </section>
  );
}

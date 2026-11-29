"use client";

import { useTranslations } from "next-intl";
import type { MeetingActionItem } from "../server/queries";
import type { MeetingReport } from "../rules";
import { ActionItems } from "./action-items";

/**
 * The report: summary, decisions, actions (who, when — and, since Mission 25, done or not and assigned to a
 * colleague), open questions; a section without items says so.
 */
export function MeetingReportView({
  report,
  items = [],
  assignees = [],
  canAssign = false,
}: {
  report: MeetingReport;
  items?: MeetingActionItem[];
  assignees?: { userId: string; name: string }[];
  canAssign?: boolean;
}) {
  const t = useTranslations("meetings");
  return (
    <section id="report" aria-labelledby="meeting-report-title" className="scroll-mt-20 space-y-6 rounded-2xl border bg-card p-5 sm:p-6" data-testid="meeting-report">
      <div className="space-y-2">
        <h2 id="meeting-report-title" className="text-base font-semibold">
          {t("report.title")}
        </h2>
        {report.summary ? <p className="text-sm leading-relaxed whitespace-pre-line">{report.summary}</p> : null}
        {report.shortened ? <p className="text-xs text-muted-foreground">{t("report.shortened")}</p> : null}
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t("report.decisions")}</h3>
          {report.decisions.length ? (
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              {report.decisions.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">{t("report.noDecisions")}</p>
          )}
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t("report.questions")}</h3>
          {report.questions.length ? (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {report.questions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("report.noQuestions")}</p>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t("report.actions")}</h3>
        {items.length ? (
          <ActionItems items={items} assignees={assignees} canAssign={canAssign} />
        ) : report.actions.length ? (
          <div className="overflow-x-auto">
            <table className="w-full table-fixed text-left text-sm [&_td]:break-words">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className="py-2 pr-3 font-medium">
                    {t("report.action")}
                  </th>
                  <th scope="col" className="w-24 py-2 pr-3 font-medium sm:w-36">
                    {t("report.owner")}
                  </th>
                  <th scope="col" className="w-20 py-2 font-medium sm:w-32">
                    {t("report.due")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.actions.map((a, i) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="py-2 pr-3 align-top">{a.action}</td>
                    <td className="py-2 pr-3 align-top text-muted-foreground">{a.owner ?? t("report.unknown")}</td>
                    <td className="py-2 align-top text-muted-foreground">{a.due ?? t("report.unknown")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("report.noActions")}</p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t("report.draft")}</p>
    </section>
  );
}

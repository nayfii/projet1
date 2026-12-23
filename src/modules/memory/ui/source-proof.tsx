"use client";

import { useFormatter, useTranslations } from "next-intl";
import { memoryLabel } from "../labels";
import { AudioLinesIcon, BookmarkIcon, FileTextIcon } from "lucide-react";
import { formatClock } from "@/modules/meetings/rules";
import type { SourceProof } from "../types";

/** Where a source comes from, in words: "Company memory", "Client memory · Client A", "Team …", "Project …". */
export function useSourceOrigin() {
  const t = useTranslations("sources");
  return (s: Pick<SourceProof, "spaceKind" | "clientName"> & { meeting?: SourceProof["meeting"] }) =>
    s.meeting
      ? s.meeting.segmentId
        ? s.meeting.startMs !== null
          ? t(s.meeting.approximate ? "meetingAbout" : "meetingAt", { time: formatClock(s.meeting.startMs) })
          : t("meetingTranscript")
        : t("meetingReport")
      : s.spaceKind && s.spaceKind !== "client"
        ? memoryLabel(s.spaceKind, s.clientName, t)
        : s.clientName
          ? t("clientMemoryNamed", { client: s.clientName })
          : t("clientMemory");
}

function SourceIcon({ source }: { source: SourceProof }) {
  const Icon = source.sourceType === "meeting_segment" ? AudioLinesIcon : source.sourceType === "document_chunk" ? FileTextIcon : BookmarkIcon;
  return <Icon className="size-3.5 shrink-0 text-muted-foreground" />;
}

/** Source Proof under an answer: each cited passage, with its origin and date, opening the exact passage. */
export function SourceList({ sources, onOpen }: { sources: SourceProof[]; onOpen: (position: number) => void }) {
  const t = useTranslations("sources");
  const format = useFormatter();
  const origin = useSourceOrigin();
  if (sources.length === 0) return null;
  return (
    <section aria-label={t("title")} className="space-y-1.5 pt-1">
      <p className="text-xs font-medium text-muted-foreground">{t("title")}</p>
      {/* The sources arrive with the answer: they pop in one after another, where they will stay. */}
      <div className="motion-stagger-pop grid gap-1.5 sm:grid-cols-2">
        {sources.map((s) => (
          <button
            key={s.position}
            type="button"
            onClick={() => onOpen(s.position)}
            className="group flex min-w-0 items-start gap-2.5 rounded-lg border bg-card px-3 py-2 text-left transition-colors hover:border-foreground/20"
          >
            <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded bg-brand-soft text-[10px] font-semibold text-brand">
              {s.position}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-[13px] font-medium">
                <SourceIcon source={s} />
                <span className="truncate">{s.removed ? t("removedTitle") : s.title}</span>
              </span>
              {s.removed ? null : <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{s.excerpt}</span>}
              <span className="mt-1 block truncate text-[11px] text-muted-foreground">
                {origin(s)}
                {s.page ? ` · ${t("page", { page: s.page })}` : ""}
                {s.sourceDate ? ` · ${format.dateTime(new Date(s.sourceDate), { dateStyle: "medium" })}` : ""}
              </span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

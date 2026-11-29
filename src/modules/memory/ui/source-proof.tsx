"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { memoryLabel } from "../labels";
import { AudioLinesIcon, BookmarkIcon, ExternalLinkIcon, FileTextIcon, SearchCheckIcon, XIcon } from "lucide-react";
import { formatClock } from "@/modules/meetings/rules";
import { Sheet, SheetClose, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import type { PassageWhy, SourceProof } from "../types";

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

/** Where a source opens: the document at its passage, the memory at its entry, the meeting at its passage. */
function sourceHref(source: SourceProof): string | null {
  if (source.removed) return null;
  if (source.meeting) return `/meetings/${source.meeting.id}${source.meeting.segmentId ? `#segment-${source.meeting.segmentId}` : "#report"}`;
  if (source.sourceType === "document_chunk" && source.documentId) {
    return `/memory/documents/${source.documentId}${source.charStart !== null ? `?from=${source.charStart}&to=${source.charEnd}` : ""}`;
  }
  return source.spaceId ? `/memory/${source.spaceId}${source.entryId ? `#entry-${source.entryId}` : ""}` : null;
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
              <span className="mt-1 block truncate text-[11px] text-muted-foreground/80">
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

/** Side panel with the exact passage, its origin and date, and a link to the full document or memory. */
export function SourceSheet({ source, onClose }: { source: SourceProof | null; onClose: () => void }) {
  const t = useTranslations("sources");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const origin = useSourceOrigin();
  const href = source ? sourceHref(source) : null;

  return (
    <Sheet open={source !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" title={t("passageTitle")}>
        {source ? (
          <div className="flex h-full min-h-0 flex-col">
            <div className="flex items-start gap-3 border-b px-5 py-4">
              <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded bg-brand-soft text-xs font-semibold text-brand">
                {source.position}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{source.removed ? t("removedTitle") : source.title}</p>
                <p className="text-xs text-muted-foreground">
                  {source.sourceType === "meeting_segment" ? t("meeting") : source.sourceType === "document_chunk" ? t("document") : t("entry")} · {origin(source)}
                  {source.page ? ` · ${t("page", { page: source.page })}` : ""}
                </p>
                {source.sourceDate ? (
                  <p className="text-xs text-muted-foreground">{t("dated", { date: format.dateTime(new Date(source.sourceDate), { dateStyle: "long" }) })}</p>
                ) : null}
              </div>
              <SheetClose asChild>
                <Button variant="ghost" size="icon-sm" aria-label={tCommon("close")}>
                  <XIcon />
                </Button>
              </SheetClose>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
              {source.removed ? (
                <p className="text-sm text-muted-foreground" data-testid="source-removed">
                  {source.sourceType === "meeting_segment" ? t("removedMeetingBody") : t("removedBody")}
                </p>
              ) : (
                <>
                  <p className="mb-2 text-xs font-medium text-muted-foreground">{t("exactPassage")}</p>
                  <blockquote className="whitespace-pre-wrap rounded-lg border-l-2 border-brand bg-brand-soft/40 px-4 py-3 text-sm leading-relaxed">
                    {source.excerpt}
                  </blockquote>
                  {source.why ? <SourceWhy why={source.why} document={source.sourceType === "document_chunk"} /> : null}
                </>
              )}
            </div>
            {href ? (
              <div className="border-t px-5 py-4">
                <Button asChild variant="outline" className="w-full">
                  <Link href={href}>
                    <ExternalLinkIcon />
                    {source.sourceType === "meeting_segment" ? t("openMeeting") : source.sourceType === "document_chunk" ? t("openDocument") : t("openEntry")}
                  </Link>
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

/**
 * Why this passage was given to the model (Consciousness 2.0): a key fact always given, or how the search
 * found it (by meaning, by the question's words — named), how fresh it is, whether it was learned
 * automatically and with what confidence. Saved with the answer: it says what weighed then.
 */
function SourceWhy({ why, document }: { why: PassageWhy; document: boolean }) {
  const t = useTranslations("sources");
  const format = useFormatter();
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
  const terms = why.terms.map((term) => t("whyTerm", { term })).join(", ");
  const how =
    why.via === "brief"
      ? t("whyBrief")
      : why.via === "meaning"
        ? t("whyMeaning")
        : terms
          ? t(why.via === "both" ? "whyBoth" : "whyWords", { terms })
          : t(why.via === "both" ? "whyBothNoTerms" : "whyWordsNoTerms");
  const lines = [
    how,
    why.freshAt ? (document ? t("whyAdded", { date: date(why.freshAt) }) : t("whyFresh", { date: date(why.freshAt) })) : null,
    why.stale ? t("whyStale") : null,
    why.validUntil ? t("whyValidUntil", { date: date(why.validUntil) }) : null,
    why.origin === "learned"
      ? why.confidence !== null
        ? t("whyLearnedConfidence", { confidence: Math.round(why.confidence * 100) })
        : t("whyLearned")
      : why.origin === "person"
        ? t("whyPerson")
        : why.origin === "import"
          ? t("whyImport")
          : why.origin === "workflow"
            ? t("whyWorkflow")
            : null,
  ].filter((l): l is string => Boolean(l));
  return (
    <section className="mt-5 space-y-1.5" data-testid="source-why">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <SearchCheckIcon className="size-3.5" />
        {t("whyTitle")}
      </p>
      <ul className="space-y-1 text-[13px] leading-snug text-foreground/90">
        {lines.map((line) => (
          <li key={line} className="flex gap-2">
            <span aria-hidden className="mt-[0.45rem] size-1 shrink-0 rounded-full bg-muted-foreground/60" />
            {line}
          </li>
        ))}
      </ul>
    </section>
  );
}

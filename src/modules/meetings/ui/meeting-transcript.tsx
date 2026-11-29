"use client";

import { useTranslations } from "next-intl";
import type { MeetingSegment } from "../server/queries";
import { formatClock } from "../rules";

/**
 * The transcript, passage by passage, each with its time (estimated within a recorded part: "≈"). Each
 * passage has an address (`#segment-<id>`): Source Proof under an answer opens the meeting there, and
 * the passage is marked while it is the page's target.
 */
export function MeetingTranscript({ segments }: { segments: MeetingSegment[] }) {
  const t = useTranslations("meetings");
  return (
    <section aria-labelledby="meeting-transcript-title" className="space-y-3" data-testid="meeting-transcript">
      <h2 id="meeting-transcript-title" className="text-base font-semibold">
        {t("transcript.title")}
      </h2>
      <ol className="space-y-1">
        {segments.map((s) => (
          <li
            key={s.id}
            id={`segment-${s.id}`}
            className="flex scroll-mt-24 gap-3 rounded-lg px-3 py-2 transition-colors target:bg-brand-soft [content-visibility:auto] [contain-intrinsic-size:auto_3rem]"
          >
            <span className="w-14 shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground">
              {s.startMs !== null ? `${s.approximate ? "≈ " : ""}${formatClock(s.startMs)}` : `#${s.position}`}
            </span>
            <p className="min-w-0 flex-1 text-sm leading-relaxed">{s.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

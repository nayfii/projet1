"use client";

import * as React from "react";
import { useLocale, useTranslations } from "next-intl";
import { CalendarRangeIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { JsonBlock } from "../../blocks/json";
import { ISO_DATE, readTimeline, type Timeline } from "../../blocks/timeline";
import type { BlockViewProps } from "./lazy-block";

/** Events side by side on a wide column (from 36rem), at most this many; otherwise (and on a phone) one under the other. */
export const TIMELINE_ACROSS = 5;

/**
 * A timeline in an answer (docs/CHAT_PARITY.md CP-15, step 15.3): dated events in order, as an ordered list. One under
 * the other on a phone or a narrow column, side by side on a wide one (container query) when there are few. An ISO
 * date is written in the person's language (`<time dateTime>`), any other date as the model wrote it. Static: the
 * block fades in once, like the other views. A timeline that does not read (`readTimeline`, the full check: the first
 * load only saw JSON with events) shows as its code.
 */
export default function TimelineBlock({ data, children }: BlockViewProps<JsonBlock>) {
  const timeline = React.useMemo(() => readTimeline(data.text), [data.text]);
  return timeline ? <TimelineView data={timeline} /> : <>{children}</>;
}

function TimelineView({ data }: { data: Timeline }) {
  const t = useTranslations("chat.blocks.timeline");
  const locale = useLocale();
  const id = React.useId();
  const day = React.useMemo(() => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }), [locale]);
  const month = React.useMemo(() => new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }), [locale]);
  const shown = (date: string) => (ISO_DATE.test(date) ? (date.length === 10 ? day : month).format(new Date(`${date.length === 7 ? `${date}-01` : date}T00:00:00Z`)) : date);
  const across = data.events.length <= TIMELINE_ACROSS;
  const title = data.title || t("label");

  return (
    <section aria-labelledby={`${id}-title`} data-testid="timeline" className="motion-fade @container my-4 rounded-xl border bg-card p-4 sm:p-5">
      <header className="flex items-start gap-2">
        <CalendarRangeIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <h3 id={`${id}-title`} className="m-0 min-w-0 text-[15px] font-semibold leading-snug">
          {title}
        </h3>
      </header>
      <ol
        className={cn(
          "mb-0 ms-1 mt-4 grid list-none gap-4 border-s border-border p-0 ps-5",
          across && "@xl:ms-0 @xl:grid-flow-col @xl:auto-cols-fr @xl:border-s-0 @xl:border-t @xl:ps-0 @xl:pt-4",
        )}
      >
        {data.events.map((event, i) => (
          <li key={i} className="relative my-0 min-w-0">
            <span
              aria-hidden
              className={cn("absolute start-[calc(-1.5625rem-0.5px)] top-1.5 size-2.5 rounded-full bg-foreground ring-4 ring-card", across && "@xl:top-[calc(-1.3125rem-0.5px)] @xl:start-0")}
            />
            <time dateTime={ISO_DATE.test(event.date) ? event.date : undefined} className="block text-xs font-medium text-muted-foreground tabular-nums">
              {shown(event.date)}
            </time>
            <p className="m-0 mt-0.5 text-[14px] font-medium leading-snug break-words">{event.title}</p>
            {event.text ? <p className="m-0 mt-1 text-[13px] leading-relaxed text-muted-foreground break-words">{event.text}</p> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

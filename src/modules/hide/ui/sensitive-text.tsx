"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export type SensitiveSpan = { start: number; end: number; category: string };

/**
 * A value about to leave Cendr, as it will be sent: what Hide finds sensitive is blurred until the person
 * clicks it (as in Hide's manual mode). Shared by the workflow approvals and the chat's write confirmations
 * (Mission 18), so both show sensitive values the same way. `plain` draws the text between spans (the
 * approvals mark variables of steps not run yet there).
 */
export function SensitiveText({ value, spans, revealLabel, plain = (text) => text }: { value: string; spans: SensitiveSpan[]; revealLabel: (category: string) => string; plain?: (text: string, key: string) => React.ReactNode }) {
  const tHide = useTranslations("hide");
  const [shown, setShown] = React.useState<Set<number>>(() => new Set());
  const parts: React.ReactNode[] = [];
  let at = 0;
  [...spans]
    .sort((a, b) => a.start - b.start)
    .forEach((s, i) => {
      if (s.start < at) return;
      if (s.start > at) parts.push(<React.Fragment key={`t${i}`}>{plain(value.slice(at, s.start), `t${i}`)}</React.Fragment>);
      const text = value.slice(s.start, s.end);
      const open = shown.has(i);
      const category = tHide.has(`category.${s.category}` as "category.iban") ? tHide(`category.${s.category}` as "category.iban") : s.category;
      parts.push(
        <button
          key={`s${i}`}
          type="button"
          onClick={() => setShown((all) => new Set(all).add(i))}
          aria-label={open ? undefined : revealLabel(category)}
          aria-pressed={open}
          className={cn("rounded px-0.5", open ? "bg-warning-soft" : "cursor-pointer bg-muted blur-[4px] focus-visible:blur-none")}
          data-sensitive={s.category}
        >
          {text}
        </button>,
      );
      at = s.end;
    });
  if (at < value.length) parts.push(<React.Fragment key="end">{plain(value.slice(at), "end")}</React.Fragment>);
  return <>{parts}</>;
}

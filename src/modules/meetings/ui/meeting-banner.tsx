"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { AudioLinesIcon } from "lucide-react";

/** At the top of a conversation about a meeting: which one, and that answers rely on its transcript. Small on purpose (the chat loads it). */
export function MeetingBanner({ meeting }: { meeting: { id: string; title: string } }) {
  const t = useTranslations("meetings");
  return (
    <div role="note" className="mb-8 flex items-start gap-3 rounded-xl border bg-card px-4 py-3 text-[13px] text-muted-foreground" data-testid="meeting-banner">
      <AudioLinesIcon className="mt-0.5 size-4 shrink-0 text-brand" />
      <p className="min-w-0 flex-1">
        {t("banner", { title: meeting.title })}{" "}
        <Link href={`/meetings/${meeting.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">
          {t("bannerOpen")}
        </Link>
      </p>
    </div>
  );
}

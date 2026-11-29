"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { MeetingStatus } from "../rules";

const VARIANT: Record<MeetingStatus, "neutral" | "brand" | "success" | "warning" | "destructive"> = {
  recording: "destructive",
  uploading: "neutral",
  media: "neutral",
  transcribing: "brand",
  summarizing: "brand",
  ready: "success",
  failed: "warning",
};

/** A meeting's status in words (never colour alone). */
export function StatusBadge({ status }: { status: MeetingStatus }) {
  const t = useTranslations("meetings");
  return (
    <Badge variant={VARIANT[status]} data-testid="meeting-status" data-status={status}>
      {t(`status.${status}`)}
    </Badge>
  );
}

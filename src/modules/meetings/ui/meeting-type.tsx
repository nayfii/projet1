"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Spinner } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useActionTransition } from "@/lib/action-client";
import { MEETING_TYPES, type MeetingStatus, type MeetingType } from "../rules";
import { setMeetingTypeAction } from "../server/intelligence-actions";

const GENERAL = "general";

/**
 * The kind of meeting (Mission 25): the report's template. Its creator picks it before or after the meeting;
 * once the report is ready, changing it writes the report again (credits, said before). Others see it.
 */
export function MeetingTypeControl({ meetingId, type, status, mine }: { meetingId: string; type: MeetingType | null; status: MeetingStatus; mine: boolean }) {
  const t = useTranslations("meetings");
  const router = useRouter();
  const [busy, start] = useActionTransition();
  const [confirm, confirmDialog] = useConfirm();

  if (!mine) return type ? <Badge variant="outline">{t("type.badge", { type: t(`type.${type}`) })}</Badge> : null;

  const change = async (value: string) => {
    const next = value === GENERAL ? null : (value as MeetingType);
    if (next === type) return;
    // A ready report is written again with the new template: say so, and that it uses credits.
    if (status === "ready") {
      const ok = await confirm({
        title: t("type.remakeTitle"),
        body: t("type.remakeBody", { type: t(`type.${next ?? GENERAL}`) }),
        confirmLabel: t("type.remakeConfirm"),
      });
      if (!ok) return;
    }
    start(async () => {
      const result = await setMeetingTypeAction({ meetingId, type: next });
      if (!result.ok) return void toast.error(t(result.error === "rate_limited" ? "errors.rate_limited" : "errors.action_failed"));
      toast.success(result.data?.status === "summarizing" ? t("type.remaking") : t("type.saved"));
      router.refresh();
    });
  };

  return (
    <div className="flex items-center gap-2">
      <Select value={type ?? GENERAL} onValueChange={(v) => void change(v)} disabled={busy}>
        <SelectTrigger className="h-8 w-auto min-w-40 gap-2 text-[13px]" aria-label={t("type.label")} data-testid="meeting-type">
          {busy ? <Spinner /> : null}
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={GENERAL}>{t("type.general")}</SelectItem>
          {MEETING_TYPES.map((key) => (
            <SelectItem key={key} value={key}>
              {t(`type.${key}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {confirmDialog}
    </div>
  );
}

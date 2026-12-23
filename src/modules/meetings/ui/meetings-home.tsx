"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { AudioLinesIcon, MicIcon, UploadIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/form";
import { useActionTransition } from "@/lib/action-client";
import { formatClock, IN_PROGRESS } from "../rules";
import { createMeetingAction } from "../server/actions";
import type { MeetingSummary } from "../server/queries";
import { importMeetingFile } from "./import-file";
import { StatusBadge } from "./status-badge";

const ACCEPT = "audio/*,video/mp4,video/quicktime,video/webm,.mp3,.m4a,.wav,.webm,.ogg,.opus,.aac,.mov,.mp4,.txt,.md,.vtt,.srt,.docx";

/** "Enregistrer une réunion" and "Importer": the two ways a meeting comes in. */
export function NewMeetingButtons({ availability }: { availability: "real" | "simulated" | "missing" }) {
  const t = useTranslations("meetings");
  const router = useRouter();
  const [starting, start] = useActionTransition();
  const [importing, setImporting] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);

  const record = () =>
    start(async () => {
      const result = await createMeetingAction({ source: "recording" });
      if (result.ok && result.data) router.push(`/meetings/${result.data.id}`);
      else toast.error(t(result.ok ? "errors.action_failed" : result.error === "rate_limited" ? "errors.rate_limited" : "errors.action_failed"));
    });

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    try {
      const result = await importMeetingFile(file);
      if (result.ok) router.push(`/meetings/${result.id}`);
      else toast.error(t(`import.${result.error}`));
    } catch {
      toast.error(t("import.failed"));
    } finally {
      setImporting(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="flex flex-col gap-2 sm:items-end">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={() => input.current?.click()} disabled={importing} aria-describedby="meetings-import-hint">
          {importing ? <Spinner /> : <UploadIcon />}
          {importing ? t("import.sending") : t("import.button")}
        </Button>
        <Button variant="brand" onClick={record} disabled={starting} data-testid="meeting-record">
          {starting ? <Spinner /> : <MicIcon />}
          {t("record")}
        </Button>
        <input ref={input} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-label={t("import.button")} onChange={(e) => void pick(e.target.files?.[0])} data-testid="meeting-import-input" />
      </div>
      <p id="meetings-import-hint" className="max-w-xs text-xs text-muted-foreground sm:text-right">
        {availability === "missing" ? t("noTranscriptionShort") : t("import.hint")}
      </p>
    </div>
  );
}

/** The meetings this person may read; the list follows the ones still being prepared. */
export function MeetingsList({ meetings }: { meetings: MeetingSummary[] }) {
  const t = useTranslations("meetings");
  const format = useFormatter();
  const router = useRouter();
  const following = meetings.some((m) => IN_PROGRESS.has(m.status));
  React.useEffect(() => {
    if (!following) return;
    const timer = setInterval(() => document.visibilityState === "visible" && router.refresh(), 5000);
    return () => clearInterval(timer);
  }, [following, router]);

  if (!meetings.length) {
    return <EmptyState icon={<AudioLinesIcon />} title={t("emptyTitle")} description={t("emptyBody")} />;
  }
  return (
    <ul className="motion-stagger grid gap-2" data-testid="meetings-list">
      {meetings.map((m) => (
        <li key={m.id}>
          <Link href={`/meetings/${m.id}`} className="motion-lift flex flex-col gap-2 rounded-xl border bg-card px-4 py-3 hover:bg-accent sm:flex-row sm:items-center sm:gap-4">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{m.title}</span>
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                {format.dateTime(new Date(m.startedAt), { dateStyle: "medium", timeStyle: "short" })}
                {m.durationMs > 0 ? ` · ${formatClock(m.durationMs)}` : ""}
                {` · ${t(`source.${m.source}`)}`}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-1.5">
              {m.meetingType ? <Badge variant="outline">{t(`type.${m.meetingType}`)}</Badge> : null}
              {m.clientName ? <Badge variant="outline">{t("linkedTo", { name: m.clientName })}</Badge> : null}
              {m.projectName ? <Badge variant="outline">{t("linkedToProject", { name: m.projectName })}</Badge> : null}
              {!m.mine ? <Badge variant="outline">{t("sharedWithYou")}</Badge> : m.shared ? <Badge variant="outline">{t("sharedBadge")}</Badge> : null}
              <StatusBadge status={m.status} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

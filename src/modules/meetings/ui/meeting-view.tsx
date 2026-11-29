"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { ArrowLeftIcon, AudioLinesIcon, CircleAlertIcon, Loader2Icon, MessageCircleQuestionIcon, RotateCcwIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/form";
import { Meter } from "@/components/ui/meter";
import { useActionTransition } from "@/lib/action-client";
import { askAboutMeetingAction, retryMeetingAction } from "../server/actions";
import type { MeetingDetail } from "../server/queries";
import { formatClock, IN_PROGRESS, type MeetingStatus } from "../rules";
import type { MeetingWriteOffer } from "@/modules/integrations/server/meeting-writes";
import { MeetingActions } from "./meeting-actions";
import { MeetingFollowUps } from "./meeting-follow-ups";
import { MeetingReportView } from "./meeting-report";
import { MeetingTranscript } from "./meeting-transcript";
import { MeetingTypeControl } from "./meeting-type";
import { RecorderPanel } from "./recorder-panel";
import { StatusBadge } from "./status-badge";

type Polled = { status: MeetingStatus; errorCode: string | null; parts: { received: number; transcribed: number } | null };

/** While the work runs, the page asks where it is every few seconds (never while the tab is hidden), and reloads its content once it moved on. */
function useMeetingProgress(meetingId: string, status: MeetingStatus, transcribed: number): Polled | null {
  const router = useRouter();
  const [polled, setPolled] = React.useState<Polled | null>(null);
  const following = IN_PROGRESS.has(status);
  React.useEffect(() => {
    if (!following) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ask = async () => {
      if (document.visibilityState === "visible") {
        const response = await fetch(`/api/meetings/${meetingId}`, { cache: "no-store" }).catch(() => null);
        const body = response?.ok ? ((await response.json().catch(() => null)) as Polled | null) : null;
        if (stopped) return;
        if (body) {
          setPolled(body);
          if (body.status !== status || (body.parts && body.parts.transcribed !== transcribed)) router.refresh();
        }
      }
      if (!stopped) timer = setTimeout(ask, 3000);
    };
    timer = setTimeout(ask, 1500);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [meetingId, status, transcribed, following, router]);
  return following ? polled : null;
}

export function MeetingView({
  meeting,
  availability,
  separation,
  targets,
  colleagues,
  assignees,
  candidates,
  offers,
}: {
  meeting: MeetingDetail;
  availability: "real" | "simulated" | "missing";
  /** Whether the transcription separates speakers (Mission 25). */
  separation: "model" | "simulated" | "none";
  targets: { clients: { id: string; name: string; restricted: boolean }[]; projects: { id: string; name: string }[] };
  colleagues: { userId: string; name: string }[];
  /** Colleagues the creator may assign an action to (those who may read the meeting). */
  assignees: { userId: string; name: string }[];
  /** Other meetings with a report this person may read (to compare with). */
  candidates: { id: string; title: string; startedAt: string }[];
  /** What this person may send the follow-up through (their own connected mailbox). */
  offers: MeetingWriteOffer[];
}) {
  const t = useTranslations("meetings");
  const format = useFormatter();
  const router = useRouter();
  const [asking, startAsking] = useActionTransition();
  const [retrying, startRetry] = useActionTransition();
  const polled = useMeetingProgress(meeting.id, meeting.status, meeting.parts?.transcribed ?? 0);
  const status = polled?.status ?? meeting.status;
  const parts = polled?.parts ?? meeting.parts;
  const recordingHere = meeting.mine && meeting.status === "recording";

  const ask = () =>
    startAsking(async () => {
      const result = await askAboutMeetingAction({ meetingId: meeting.id });
      if (result.ok && result.data) router.push(`/chat/${result.data.conversationId}`);
      else toast.error(t("errors.ask_failed"));
    });
  const retry = () =>
    startRetry(async () => {
      const result = await retryMeetingAction({ meetingId: meeting.id });
      if (!result.ok) toast.error(t("errors.retry_failed"));
      router.refresh();
    });

  const facts = [
    format.dateTime(new Date(meeting.startedAt), { dateStyle: "long", timeStyle: "short" }),
    meeting.durationMs > 0 ? formatClock(meeting.durationMs) : null,
    t(`source.${meeting.source}`),
    !meeting.mine && meeting.creatorName ? t("by", { name: meeting.creatorName }) : null,
  ].filter(Boolean);

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <Link href="/meetings" className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground">
          <ArrowLeftIcon className="size-3.5" />
          {t("back")}
        </Link>
        <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-xl font-semibold tracking-tight break-words sm:text-2xl">{meeting.title}</h1>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
              {facts.map((fact, i) => (
                <React.Fragment key={i}>
                  {i > 0 ? <span aria-hidden>·</span> : null}
                  <span>{fact}</span>
                </React.Fragment>
              ))}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <StatusBadge status={status} />
              <MeetingTypeControl meetingId={meeting.id} type={meeting.meetingType} status={status} mine={meeting.mine} />
              {meeting.simulated ? <Badge variant="warning">{t("simulatedBadge")}</Badge> : null}
              {meeting.clientName ? <Badge variant="outline">{t("linkedTo", { name: meeting.clientName })}</Badge> : null}
              {meeting.projectName ? <Badge variant="outline">{t("linkedToProject", { name: meeting.projectName })}</Badge> : null}
              {meeting.sharedWith.length ? <Badge variant="outline">{t("sharedWith", { count: meeting.sharedWith.length })}</Badge> : null}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {meeting.segments.length > 0 ? (
              <Button variant="brand" onClick={ask} disabled={asking} data-testid="meeting-ask">
                {asking ? <Spinner /> : <MessageCircleQuestionIcon />}
                {t("ask")}
              </Button>
            ) : null}
            {meeting.mine ? <MeetingActions meeting={meeting} targets={targets} colleagues={colleagues} /> : null}
          </div>
        </header>
        {meeting.simulated ? <p className="text-[13px] text-warning">{meeting.source === "transcript" ? t("simulatedReport") : t("simulated")}</p> : null}
        {meeting.meetingType === "interview" ? (
          <p role="note" className="text-[13px] text-muted-foreground" data-testid="meeting-interview-note">
            {t("type.interviewNote")}
          </p>
        ) : null}
      </div>

      {recordingHere ? (
        <RecorderPanel meetingId={meeting.id} nextSeq={meeting.parts?.nextSeq ?? 0} recordedMs={meeting.durationMs} availability={availability} onEnded={() => router.refresh()} />
      ) : null}

      {IN_PROGRESS.has(status) ? <Progress status={status} parts={parts} availability={availability} /> : null}

      {status === "failed" ? (
        <div role="alert" className="flex flex-col gap-3 rounded-2xl border border-destructive/30 bg-destructive-soft/40 p-5 sm:flex-row sm:items-center">
          <CircleAlertIcon className="size-5 shrink-0 text-destructive" />
          <p className="flex-1 text-sm">{t(`failure.${failureKey(polled?.errorCode ?? meeting.errorCode)}`)}</p>
          {meeting.mine ? (
            <Button variant="outline" onClick={retry} disabled={retrying} data-testid="meeting-retry">
              {retrying ? <Spinner /> : <RotateCcwIcon />}
              {t("retry")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {meeting.report ? <MeetingReportView report={meeting.report} items={meeting.actions} assignees={assignees} canAssign={meeting.mine} /> : null}

      {meeting.report ? <MeetingFollowUps meetingId={meeting.id} outputs={meeting.outputs} cards={meeting.cards} candidates={candidates} offers={offers} /> : null}

      {meeting.segments.length > 0 ? (
        <MeetingTranscript
          meetingId={meeting.id}
          segments={meeting.segments}
          canEdit={meeting.mine && !recordingHere}
          speakerSource={meeting.speakerSource}
          separation={separation}
          simulated={meeting.simulated}
        />
      ) : !recordingHere && !IN_PROGRESS.has(status) && status !== "failed" ? (
        <p className="text-sm text-muted-foreground">{t("noTranscript")}</p>
      ) : null}

      {meeting.conversations.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t("yourQuestions")}</h2>
          <ul className="space-y-1">
            {meeting.conversations.map((c) => (
              <li key={c.id}>
                <Link href={`/chat/${c.id}`} className="text-sm text-brand underline-offset-4 hover:underline">
                  {c.title ?? t("untitledConversation")}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

const FAILURES = [
  "not_configured",
  "quota",
  "provider_quota",
  "auth_failed",
  "transcription_failed",
  "part_missing",
  "owner_inactive",
  "meeting_empty",
  "report_unreadable",
  "report_failed",
  "no_model_available",
  "media_failed",
  "media_unreadable",
  "upload_abandoned",
] as const;
function failureKey(code: string | null): (typeof FAILURES)[number] | "other" {
  return (FAILURES as readonly string[]).includes(code ?? "") ? (code as (typeof FAILURES)[number]) : "other";
}

/** Where the background work is: parts transcribed (a meter), the report, the audio waiting for extraction. */
function Progress({ status, parts, availability }: { status: MeetingStatus; parts: { received: number; transcribed: number } | null; availability: "real" | "simulated" | "missing" }) {
  const t = useTranslations("meetings");
  const ratio = parts && parts.received > 0 ? parts.transcribed / parts.received : 0;
  return (
    <section className="space-y-3 rounded-2xl border bg-card p-5" aria-live="polite" data-testid="meeting-progress">
      <p className="flex items-center gap-2 text-sm font-medium">
        {status === "media" ? <AudioLinesIcon className="size-4 text-muted-foreground" /> : <Loader2Icon className="size-4 animate-spin text-muted-foreground" />}
        {t(`progress.${status as "transcribing"}`)}
      </p>
      {status === "transcribing" && parts && parts.received > 0 ? (
        <div className="space-y-1.5">
          <Meter value={ratio} label={t("progress.parts", { done: parts.transcribed, total: parts.received })} />
          <p className="text-xs tabular-nums text-muted-foreground">{t("progress.parts", { done: parts.transcribed, total: parts.received })}</p>
        </div>
      ) : null}
      <p className="text-[13px] text-muted-foreground">
        {status === "media" ? t("progress.mediaHint") : availability === "missing" && status === "transcribing" ? t("recorder.noTranscription") : t("progress.background")}
      </p>
    </section>
  );
}

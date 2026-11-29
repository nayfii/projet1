"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { CircleStopIcon, MicIcon, PauseIcon, PlayIcon, WifiOffIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { formatClock } from "../rules";
import { MeetingRecorder, type RecorderState } from "./recorder";

/**
 * The recording controls on a meeting's page (its creator, while it records): start, pause, resume, end,
 * a visible recording indicator (red dot, words, time: never colour alone; announced politely to screen
 * readers), what is still to send, and what happens offline. The audio itself is handled by
 * `MeetingRecorder`; nothing here is lost when the network drops or the tab closes.
 */
export function RecorderPanel({
  meetingId,
  nextSeq,
  recordedMs,
  availability,
  onEnded,
}: {
  meetingId: string;
  nextSeq: number;
  recordedMs: number;
  availability: "real" | "simulated" | "missing";
  onEnded: () => void;
}) {
  const t = useTranslations("meetings");
  const [state, setState] = React.useState<RecorderState | null>(null);
  const engine = React.useRef<MeetingRecorder | null>(null);
  const ended = React.useRef(onEnded);
  React.useEffect(() => {
    ended.current = onEnded;
  });

  React.useEffect(() => {
    const recorder = new MeetingRecorder(meetingId, { nextSeq, recordedMs }, (next) => {
      setState(next);
      if (next.phase === "ended") ended.current();
    });
    engine.current = recorder;
    setState(recorder.state);
    void recorder.attach();
    return () => {
      recorder.detach();
      engine.current = null;
    };
    // One recorder per meeting page: the numbers it starts from are read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meetingId]);

  // Closing the tab while recording, or with parts still to send: the browser asks first.
  const guard = state !== null && (state.phase === "recording" || state.phase === "ending" || state.queue.pending > 0);
  React.useEffect(() => {
    if (!guard) return;
    const ask = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [guard]);

  if (!state) return null;
  const { phase } = state;
  const recording = phase === "recording";
  const started = state.elapsedMs > 0 || state.recovered > 0;
  const label =
    phase === "recording"
      ? t("recorder.recording")
      : phase === "starting"
        ? t("recorder.starting")
        : phase === "paused"
          ? t("recorder.paused")
          : phase === "ending"
            ? t("recorder.ending", { count: state.queue.pending })
            : started
              ? t("recorder.interrupted")
              : t("recorder.ready");

  return (
    <section aria-label={t("recorder.title")} className="space-y-4 rounded-2xl border bg-card p-5" data-testid="meeting-recorder">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {/* The indicator: words and time with the dot, so it never depends on colour alone. */}
        <div role="status" aria-live="polite" aria-label={label} className="flex min-w-0 flex-1 items-center gap-2.5" data-testid="recording-indicator" data-phase={phase}>
          <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", recording ? "bg-destructive" : "bg-muted-foreground/40")} />
          <span className="truncate text-sm font-medium">{label}</span>
          <span className="shrink-0 text-sm tabular-nums text-muted-foreground" aria-hidden={!recording}>
            {formatClock(state.elapsedMs)}
          </span>
          <span aria-hidden data-listening={recording || undefined} className={cn("dictation-wave ml-1", recording ? "text-foreground" : "text-muted-foreground/40")}>
            <i />
            <i />
            <i />
            <i />
            <i />
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {phase === "recording" ? (
            <Button variant="outline" onClick={() => void engine.current?.pause()}>
              <PauseIcon />
              {t("recorder.pause")}
            </Button>
          ) : phase === "idle" || phase === "paused" || phase === "starting" ? (
            <Button variant={started ? "outline" : "brand"} disabled={phase === "starting"} onClick={() => void engine.current?.start()}>
              {phase === "starting" ? <Spinner /> : started ? <PlayIcon /> : <MicIcon />}
              {started ? t("recorder.resume") : t("recorder.start")}
            </Button>
          ) : null}
          {started && phase !== "ended" ? (
            <Button variant={recording || phase === "paused" || phase === "idle" ? "default" : "outline"} disabled={phase === "ending" || phase === "starting"} onClick={() => void engine.current?.end()}>
              {phase === "ending" ? <Spinner /> : <CircleStopIcon />}
              {t("recorder.end")}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="space-y-1.5 text-[13px] text-muted-foreground">
        {!state.online ? (
          <p className="flex items-center gap-1.5 text-warning" data-testid="recorder-offline">
            <WifiOffIcon className="size-3.5 shrink-0" />
            {t("recorder.offline")}
          </p>
        ) : null}
        {state.queue.pending > 0 ? (
          <p data-testid="recorder-pending">{state.queue.waiting ? t("recorder.waiting", { count: state.queue.pending }) : t("recorder.sending", { count: state.queue.pending })}</p>
        ) : null}
        {state.recovered > 0 && phase !== "recording" ? <p>{t("recorder.recovered", { count: state.recovered })}</p> : null}
        {state.problem ? (
          <p role="alert" className="text-destructive">
            {t(`recorder.problem.${state.problem}`)}
          </p>
        ) : null}
        {state.queue.refused > 0 && state.problem !== "ended_elsewhere" ? <p role="alert" className="text-destructive">{t("recorder.refused", { count: state.queue.refused })}</p> : null}
        <p>{t("recorder.consent")}</p>
        <p>{availability === "missing" ? t("recorder.noTranscription") : availability === "simulated" ? t("recorder.simulated") : t("recorder.howItWorks")}</p>
      </div>
    </section>
  );
}

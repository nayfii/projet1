"use client";

import * as React from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { ArrowRightIcon, CircleAlertIcon, CircleCheckIcon, FlaskConicalIcon, LoaderIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { runAction } from "@/lib/action-client";
import { MODEL_CHOICE_AUTO, modelDisplay } from "@/modules/providers/catalog";
import { WORKFLOW_TIME_ZONE } from "../time-zone";
import { scheduleIntent, type ScheduleFrequency } from "../schedule-intent";
import type { ChatSchedule } from "../chat-task";
import { getRunAction, runWorkflowAction } from "../server/actions";
import { prepareScheduleAction, scheduleFromChatAction, type SchedulePlan } from "../server/chat-actions";
import { Estimate } from "./estimate";
import type { ScheduleOfferProps } from "./schedule-offer";

const FREQUENCIES: ScheduleFrequency[] = ["hourly", "daily", "weekdays", "weekly"];
const DAYS = [1, 2, 3, 4, 5, 6, 0];
const TERMINAL = new Set(["succeeded", "failed", "cancelled"]);
const DISMISSED = "cendr.schedule.dismissed";

/** What was put away (per conversation, the message's text): it stays away in this tab. */
function readDismissed(conversationId: string): string | null {
  try {
    return window.sessionStorage.getItem(`${DISMISSED}.${conversationId}`);
  } catch {
    return null;
  }
}
function writeDismissed(conversationId: string, text: string) {
  try {
    window.sessionStorage.setItem(`${DISMISSED}.${conversationId}`, text.slice(0, 500));
  } catch {
    // Private browsing: it comes back on the next visit, nothing more.
  }
}

/**
 * "Planifier" (CHAT_PARITY 17.2), loaded only when the last message may ask for a repetition. First a short line
 * ("Répéter cette demande chaque lundi à 08:00 ?"); opened, the card says everything before anything is made:
 * the time in the company's time zone (and that it is approximate while the clock runs every 5 minutes), the
 * request, the model, where the result goes and the estimated credits per run. "Planifier" creates the workflow
 * with the person's rights and turns it on; "Lancer un test" then posts a test result into the conversation.
 */
export function ScheduleCard({ conversationId, text, modelChoice, models, onScheduled, onPosted }: ScheduleOfferProps) {
  const t = useTranslations("workflows");
  const tErrors = useTranslations("errors");
  const formatter = useFormatter();
  const intent = React.useMemo(() => scheduleIntent(text), [text]);
  const [hidden, setHidden] = React.useState(() => readDismissed(conversationId) === text.slice(0, 500));
  const [open, setOpen] = React.useState(false);
  const [schedule, setSchedule] = React.useState<ChatSchedule | null>(intent ? { frequency: intent.frequency, time: intent.time, weekday: intent.weekday } : null);
  const [request, setRequest] = React.useState(intent?.request ?? "");
  const usable = models.filter((m) => m.available);
  const [model, setModel] = React.useState<string | null>(modelChoice !== MODEL_CHOICE_AUTO && usable.some((m) => m.id === modelChoice) ? modelChoice : null);
  const [plan, setPlan] = React.useState<SchedulePlan | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [created, setCreated] = React.useState<{ workflowId: string; nextRunAt: string | null } | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [test, setTest] = React.useState<"idle" | "running" | "posted" | { failed: string }>("idle");

  // What one run would cost and when it would first run, read again when a setting changes (opened only).
  const input = schedule ? { conversationId, schedule, request: request.trim(), model } : null;
  const key = JSON.stringify(input);
  React.useEffect(() => {
    if (!open || created || !input || input.request.length < 3) return;
    let stale = false;
    const timer = window.setTimeout(async () => {
      const result = await prepareScheduleAction(input).catch(() => null);
      if (!stale && result?.ok) setPlan(result.data!);
    }, 300);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again when what it shows changes (key)
  }, [open, created, key]);

  // Opened (with the keyboard too), the card's first field takes the focus: the short line that held it is gone.
  const first = React.useRef<HTMLSelectElement>(null);
  // Scheduled: the focus goes to what comes next ("Lancer un test"), not back to the page's start.
  const next = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (open && !created) first.current?.focus({ preventScroll: true });
    if (created) next.current?.focus({ preventScroll: true });
  }, [open, created]);

  if (!intent || !schedule || hidden) return null;

  const dismiss = () => {
    writeDismissed(conversationId, text);
    setHidden(true);
  };
  // In the company's time zone, whatever this device's.
  const format = (iso: string) => formatter.dateTime(new Date(iso), { timeZone: WORKFLOW_TIME_ZONE, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

  const create = async () => {
    if (!input || saving) return;
    setSaving(true);
    setProblem(null);
    const result = await runAction(() => scheduleFromChatAction(input));
    setSaving(false);
    if (!result) return;
    if (!result.ok) {
      if (result.error === "invalid") setProblem(t("schedule.invalid"));
      else if (result.error === "rate_limited") toast.error(tErrors("rate_limited_wait", { seconds: Number((result as { fields?: { retryAfter?: string } }).fields?.retryAfter) || 1 }));
      else toast.error(tErrors(result.error));
      return;
    }
    setCreated({ workflowId: result.data!.workflowId, nextRunAt: result.data!.nextRunAt });
    onScheduled({ id: result.data!.workflowId, name: result.data!.name });
    // Scheduled: not offered again for this message (the header shows the task from now on).
    writeDismissed(conversationId, text);
  };

  // A test run (the workflow's draft, with the person's rights): its post arrives in the conversation, marked "Test".
  const runTest = async () => {
    if (!created || test === "running") return;
    setTest("running");
    const started = await runAction(() => runWorkflowAction({ id: created.workflowId, mode: "test" }));
    if (!started?.ok) {
      setTest(started ? { failed: started.error === "rate_limited" ? tErrors("rate_limited") : tErrors(started.error) } : "idle");
      return;
    }
    for (let i = 0; i < 90; i++) {
      await new Promise((resolve) => window.setTimeout(resolve, i < 10 ? 600 : 1500));
      const run = await getRunAction({ runId: started.data!.runId }).catch(() => null);
      if (!run?.ok || !TERMINAL.has(run.data!.status)) continue;
      const posted = run.data!.steps.find((s) => s.nodeType === "action.post_conversation" && s.status === "succeeded")?.output as { message?: unknown } | undefined;
      if (typeof posted?.message === "string") {
        onPosted(posted.message);
        setTest("posted");
      } else {
        const code = run.data!.errorCode ?? "invalid";
        setTest({ failed: t.has(`runError.${code}` as "runError.invalid") ? t(`runError.${code}` as "runError.invalid") : code });
      }
      return;
    }
    setTest("idle");
  };

  const when = phrase(t, schedule);

  if (!open && !created) {
    return (
      <div className="motion-pop flex min-h-9 items-center gap-1.5 rounded-full border bg-card py-1 pl-3 pr-1 text-[13px]" data-testid="schedule-offer">
        <RefreshCwIcon className="size-3.5 shrink-0 text-brand" />
        <span className="min-w-0 flex-1 truncate">{t("schedule.offer", { when })}</span>
        <Button size="sm" variant="ghost" className="h-7 px-2.5" onClick={() => setOpen(true)}>
          {t("schedule.open")}
        </Button>
        <Button size="icon-sm" variant="ghost" className="size-7" onClick={dismiss} aria-label={t("schedule.dismiss")}>
          <XIcon />
        </Button>
      </div>
    );
  }

  if (created) {
    return (
      <section className="motion-pop space-y-2.5 rounded-xl border bg-card p-3.5 text-[13px]" data-testid="schedule-card" aria-label={t("schedule.done")}>
        <div className="flex items-start gap-2.5">
          <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-success" />
          <div className="min-w-0 flex-1">
            <p className="font-medium leading-5">{t("schedule.done")}</p>
            <p className="text-xs text-muted-foreground">
              {when}
              {created.nextRunAt ? ` · ${t("schedule.next", { when: format(created.nextRunAt) })}` : ""}
            </p>
          </div>
          <Button size="icon-sm" variant="ghost" className="-mr-1 -mt-1 size-7" onClick={dismiss} aria-label={t("schedule.close")}>
            <XIcon />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button ref={next} size="sm" variant="outline" onClick={() => void runTest()} disabled={test === "running"} data-testid="schedule-test">
            {test === "running" ? <LoaderIcon className="animate-spin motion-reduce:animate-none" /> : <FlaskConicalIcon />}
            {test === "running" ? t("schedule.testing") : t("runTest")}
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link href={`/workflows/${created.workflowId}`}>
              {t("schedule.openWorkflow")}
              <ArrowRightIcon />
            </Link>
          </Button>
        </div>
        <p aria-live="polite" className="text-xs empty:hidden">
          {test === "posted" ? <span className="motion-fade text-muted-foreground">{t("schedule.tested")}</span> : null}
          {typeof test === "object" ? <span className="motion-fade text-destructive">{t("schedule.testFailed", { reason: test.failed })}</span> : null}
        </p>
      </section>
    );
  }

  const field = "h-9 w-full rounded-lg border bg-transparent px-2 text-sm outline-none transition-colors duration-150 focus-visible:border-ring";
  return (
    <section className="motion-pop max-h-[60dvh] space-y-3 overflow-y-auto overscroll-contain rounded-xl border bg-card p-3.5 text-[13px]" data-testid="schedule-card" aria-labelledby="schedule-title">
      <div className="flex items-start gap-2.5">
        <RefreshCwIcon className="mt-0.5 size-4 shrink-0 text-brand" />
        <div className="min-w-0 flex-1">
          <h2 id="schedule-title" className="font-medium leading-5">
            {t("schedule.title")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("schedule.subtitle")}</p>
        </div>
        <Button size="icon-sm" variant="ghost" className="-mr-1 -mt-1 size-7" onClick={dismiss} aria-label={t("schedule.dismiss")}>
          <XIcon />
        </Button>
      </div>

      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <div className="space-y-1">
          <Label htmlFor="schedule-frequency" className="text-xs">
            {t("schedule.when")}
          </Label>
          <select ref={first} id="schedule-frequency" className={field} value={schedule.frequency} onChange={(e) => setSchedule({ ...schedule, frequency: e.target.value as ScheduleFrequency, time: schedule.time ?? "08:00", weekday: schedule.weekday ?? 1 })}>
            {FREQUENCIES.map((f) => (
              <option key={f} value={f}>
                {t(`option.${f}`)}
              </option>
            ))}
          </select>
        </div>
        {schedule.frequency === "weekly" ? (
          <div className="space-y-1">
            <Label htmlFor="schedule-day" className="text-xs">
              {t("field.weekday")}
            </Label>
            <select id="schedule-day" className={field} value={String(schedule.weekday ?? 1)} onChange={(e) => setSchedule({ ...schedule, weekday: Number(e.target.value) })}>
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  {t(`weekday.${d}` as "weekday.1")}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {schedule.frequency !== "hourly" ? (
          <div className="space-y-1">
            <Label htmlFor="schedule-time" className="text-xs">
              {t("schedule.time")}
            </Label>
            <Input id="schedule-time" type="time" value={schedule.time ?? "08:00"} onChange={(e) => e.target.value && setSchedule({ ...schedule, time: e.target.value })} className="h-9" />
          </div>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("schedule.zone")}
        {plan ? ` · ${t("schedule.next", { when: format(plan.nextRunAt) })}` : ""}
      </p>

      <div className="space-y-1">
        <Label htmlFor="schedule-request" className="text-xs">
          {t("schedule.request")}
        </Label>
        <textarea id="schedule-request" value={request} onChange={(e) => setRequest(e.target.value)} rows={2} maxLength={2000} className="w-full resize-y rounded-lg border bg-transparent px-3 py-2 text-sm outline-none transition-colors duration-150 focus-visible:border-ring" />
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="schedule-model" className="text-xs">
            {t("schedule.model")}
          </Label>
          <select id="schedule-model" className={field} value={model ?? ""} onChange={(e) => setModel(e.target.value || null)}>
            <option value="">{t("modelDefault")}</option>
            {usable.map((m) => {
              const shown = modelDisplay(m.provider, m.label);
              return (
                <option key={m.id} value={m.id}>
                  {`${shown.brand} ${shown.name}`}
                </option>
              );
            })}
          </select>
        </div>
        <div className="space-y-1">
          <p className="text-xs font-medium">{t("schedule.where")}</p>
          <p className="flex h-9 items-center text-sm">{plan && plan.others > 0 ? t("schedule.hereShared", { count: plan.others }) : t("schedule.here")}</p>
        </div>
      </div>

      <div className="space-y-1 rounded-lg bg-muted/60 px-3 py-2 text-xs" aria-live="polite">
        <Estimate estimate={plan?.estimate ?? null} />
        <p className="text-muted-foreground">{plan ? clockLine(t, plan.clock) : " "}</p>
      </div>
      <p className="text-[11.5px] leading-4 text-muted-foreground">{t("schedule.notice")}</p>
      {problem ? (
        <p className="flex items-start gap-1.5 text-xs text-destructive" role="alert">
          <CircleAlertIcon className="mt-px size-3.5 shrink-0" />
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void create()} disabled={saving || request.trim().length < 3} data-testid="schedule-confirm">
          {saving ? <LoaderIcon className="animate-spin motion-reduce:animate-none" /> : <RefreshCwIcon />}
          {t("schedule.confirm")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          {t("cancel")}
        </Button>
      </div>
    </section>
  );
}

/** "chaque lundi à 08:00", "du lundi au vendredi à 09:00", "toutes les heures". */
function phrase(t: ReturnType<typeof useTranslations<"workflows">>, schedule: ChatSchedule): string {
  const time = schedule.time ?? "08:00";
  if (schedule.frequency === "weekly") return t("schedule.phrase.weekly", { day: t(`weekday.${schedule.weekday ?? 1}` as "weekday.1").toLowerCase(), time });
  return t(`schedule.phrase.${schedule.frequency}`, { time });
}

function clockLine(t: ReturnType<typeof useTranslations<"workflows">>, clock: SchedulePlan["clock"]): string {
  // The clock passed within the last hour: how late it was then; otherwise it is not running here yet.
  if (!clock.lastAt || Date.now() - Date.parse(clock.lastAt) > 3_600_000) return t("schedule.clockNone");
  return t("schedule.clockLag", { minutes: Math.max(1, Math.round((clock.lagMs ?? 0) / 60_000)) });
}


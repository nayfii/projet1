"use client";

import * as React from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { ArrowRightIcon, CalendarClockIcon, HourglassIcon, ListTodoIcon, MicIcon, PlugIcon, PlusIcon, XIcon } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { runAction } from "@/lib/action-client";
import { cn } from "@/lib/utils";
import { memoryLabel } from "@/modules/memory/labels";
import { setActionDoneAction } from "@/modules/meetings/server/intelligence-actions";
import { daysBetween, dueState, itemDay, type TodayItem } from "../rules";
import { addTaskAction, deleteTaskAction, setTaskDoneAction } from "../server/task-actions";

/** What the server already resolved for a confirmation card: what it does, in which app. */
export type PluginLabel = { what: string; app: string };

const keyOf = (item: TodayItem) => `${item.kind}:${item.id}`;
const FIRST = 8;

/**
 * A list kept in the order the person saw it: a ticked item stays (struck through, it can be unticked) until
 * the next visit even when the server no longer lists it; a new one takes its place in the order.
 */
function merge(previous: TodayItem[], next: TodayItem[], ticked: ReadonlySet<string>): TodayItem[] {
  const byKey = new Map(next.map((i) => [keyOf(i), i]));
  const kept = previous.filter((i) => byKey.has(keyOf(i)) || ticked.has(keyOf(i))).map((i) => byKey.get(keyOf(i)) ?? i);
  const known = new Set(kept.map(keyOf));
  const out = [...kept];
  next.forEach((item, index) => {
    if (!known.has(keyOf(item))) out.splice(Math.min(index, out.length), 0, item);
  });
  return out;
}

/**
 * "Aujourd'hui" (Mission 26): one list of what is mine to do — my own to-dos, my meetings' actions, tasks and
 * deadlines from the memories I may read, workflows waiting for my approval, confirmation cards waiting for me —
 * each with its source and a link to it. Ticking a meeting's action uses the meetings' own action.
 */
export function TodayList({ items, today, now, pluginLabels }: { items: TodayItem[]; today: string; now: string; pluginLabels: Record<string, PluginLabel> }) {
  const t = useTranslations("home.today");
  const tMemory = useTranslations("memory");
  const format = useFormatter();
  const [ticked, setTicked] = React.useState<ReadonlySet<string>>(new Set());
  const [added, setAdded] = React.useState<ReadonlySet<string>>(new Set());
  const [removed, setRemoved] = React.useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = React.useState(false);
  // Server data wins whenever the page re-renders (after an action), merged into what is on screen.
  const [seed, setSeed] = React.useState(items);
  const [rows, setRows] = React.useState(items);
  if (seed !== items) {
    setSeed(items);
    setRows(merge(rows, items, ticked));
  }
  const visible = rows.filter((i) => !removed.has(keyOf(i)));
  const shown = expanded ? visible : visible.slice(0, FIRST);

  const mark = (key: string, on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const toggle = async (item: TodayItem, on: boolean) => {
    const key = keyOf(item);
    mark(key, on);
    const result = await runAction(() => (item.kind === "task" ? setTaskDoneAction({ id: item.id, done: on }) : setActionDoneAction({ actionId: item.id, done: on })));
    if (!result?.ok) {
      mark(key, !on);
      if (result) toast.error(t("failed"));
      return;
    }
    if (on) toast.success(t("doneToast"));
  };

  const remove = async (item: TodayItem) => {
    const key = keyOf(item);
    setRemoved((prev) => new Set(prev).add(key));
    const result = await runAction(() => deleteTaskAction({ id: item.id }));
    if (!result?.ok) {
      setRemoved((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      if (result) toast.error(t("failed"));
    }
  };

  const due = (item: TodayItem) => {
    if (item.kind === "approval" || item.kind === "plugin") {
      return { text: t("expires", { when: format.relativeTime(new Date(item.expiresAt), new Date(now)) }), tone: "muted" as const };
    }
    const day = itemDay(item);
    const state = dueState(day, today);
    if (!day || !state) return item.kind === "meeting_action" && item.dueText ? { text: t("dueText", { due: item.dueText }), tone: "muted" as const } : null;
    const n = daysBetween(today, day);
    const text =
      state === "overdue" ? t("overdue", { days: -n }) : state === "today" ? t("dueToday") : n === 1 ? t("dueTomorrow") : t("dueOn", { date: format.dateTime(new Date(`${day}T12:00:00Z`), { day: "numeric", month: "short" }) });
    return { text, tone: state === "overdue" ? ("late" as const) : state === "today" ? ("today" as const) : ("muted" as const) };
  };

  return (
    <div data-testid="home-today">
      {visible.length === 0 ? (
        <div className="px-5 pb-2 pt-1 text-center" data-testid="home-today-empty">
          <p className="text-sm font-medium">{t("emptyTitle")}</p>
          <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted-foreground">{t("emptyBody")}</p>
        </div>
      ) : (
        <ul className="px-2" aria-label={t("listLabel")}>
          {shown.map((item) => {
            const key = keyOf(item);
            const done = ticked.has(key);
            const d = due(item);
            const checkId = `today-${key}`;
            const tickable = item.kind === "task" || item.kind === "meeting_action";
            return (
              <li key={key} data-kind={item.kind} className={cn("group flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-accent/50", added.has(item.id) && "motion-pop")}>
                <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
                  {tickable ? (
                    <Checkbox id={checkId} checked={done} onCheckedChange={(on) => void toggle(item, on === true)} aria-label={t("markDone", { title: item.title })} />
                  ) : item.kind === "approval" ? (
                    <HourglassIcon className="size-4 text-warning" aria-hidden />
                  ) : item.kind === "plugin" ? (
                    <PlugIcon className="size-4 text-muted-foreground" aria-hidden />
                  ) : item.entryKind === "deadline" ? (
                    <CalendarClockIcon className="size-4 text-muted-foreground" aria-hidden />
                  ) : (
                    <ListTodoIcon className="size-4 text-muted-foreground" aria-hidden />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start gap-2">
                    {tickable ? (
                      <label htmlFor={checkId} className={cn("min-w-0 flex-1 break-words text-sm transition-colors", done && "text-muted-foreground line-through")}>
                        {item.title}
                      </label>
                    ) : (
                      <p className="min-w-0 flex-1 break-words text-sm">
                        {item.kind === "approval"
                          ? t("approvalTitle", { workflow: item.title })
                          : item.kind === "plugin"
                            ? t("pluginTitle", { what: pluginLabels[item.id]?.what ?? item.capability, app: pluginLabels[item.id]?.app ?? item.provider })
                            : item.title}
                      </p>
                    )}
                    {d ? (
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums",
                          d.tone === "late" ? "bg-destructive-soft text-destructive" : d.tone === "today" ? "bg-warning-soft text-warning" : "bg-muted text-muted-foreground",
                        )}
                        data-testid="today-due"
                      >
                        {d.text}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                    <Source item={item} memoryWhere={item.kind === "memory" ? memoryLabel(item.where.kind, item.where.name, tMemory) : ""} />
                  </p>
                </div>
                {item.kind === "task" ? (
                  <button
                    type="button"
                    onClick={() => void remove(item)}
                    className="mt-0.5 shrink-0 rounded-md p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                    aria-label={t("delete", { title: item.title })}
                  >
                    <XIcon className="size-3.5" />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {visible.length > FIRST ? (
        <div className="px-5">
          <button type="button" className="text-[13px] font-medium text-muted-foreground hover:text-foreground" onClick={() => setExpanded((e) => !e)} aria-expanded={expanded}>
            {expanded ? t("showLess") : t("showMore", { count: visible.length - FIRST })}
          </button>
        </div>
      ) : null}
      <AddTask onAdded={(id) => setAdded((prev) => new Set(prev).add(id))} />
    </div>
  );
}

/** Where an item comes from, with a link to it. */
function Source({ item, memoryWhere }: { item: TodayItem; memoryWhere: string }) {
  const t = useTranslations("home.today");
  const link = "inline-flex items-center gap-1 underline-offset-4 hover:text-foreground hover:underline";
  switch (item.kind) {
    case "task":
      return <span>{t("source.task")}</span>;
    case "meeting_action":
      return (
        <Link href={`/meetings/${item.meetingId}`} className={link}>
          <MicIcon className="size-3" aria-hidden />
          {t("source.meeting", { title: item.meetingTitle })}
        </Link>
      );
    case "memory":
      return (
        <Link href={`/memory/${item.spaceId}`} className={link}>
          {t(item.entryKind === "deadline" ? "source.deadline" : "source.memoryTask", { where: memoryWhere })}
        </Link>
      );
    case "approval":
      return (
        <>
          <span className="line-clamp-1">{item.message || t("source.approval")}</span>
          <span aria-hidden>·</span>
          <Link href="/workflows#a-valider" className={cn(link, "font-medium text-foreground")}>
            {t("review")}
            <ArrowRightIcon className="size-3" />
          </Link>
        </>
      );
    case "plugin":
      return (
        <>
          {item.sourceTitle ? <span className="line-clamp-1">{t(item.meetingId ? "source.pluginMeeting" : "source.pluginChat", { title: item.sourceTitle })}</span> : null}
          {item.sourceTitle ? <span aria-hidden>·</span> : null}
          <Link href={item.meetingId ? `/meetings/${item.meetingId}` : `/chat/${item.conversationId}`} className={cn(link, "font-medium text-foreground")}>
            {t("confirm")}
            <ArrowRightIcon className="size-3" />
          </Link>
        </>
      );
  }
}

/** "Ajouter une tâche": a title, Enter, and optionally a day. */
function AddTask({ onAdded }: { onAdded: (id: string) => void }) {
  const t = useTranslations("home.today");
  const tErrors = useTranslations("errors");
  const [title, setTitle] = React.useState("");
  const [day, setDay] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const field = React.useRef<HTMLInputElement>(null);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = title.trim();
    if (!text || pending) return;
    setPending(true);
    const result = await runAction(() => addTaskAction({ title: text, dueOn: day || null }));
    setPending(false);
    if (!result) return;
    if (!result.ok) {
      toast.error(tErrors(result.error));
      return;
    }
    if (result.data) onAdded(result.data.id);
    setTitle("");
    setDay("");
    // The controls below leave with the text: the field keeps the focus for the next one.
    field.current?.focus();
  };
  // The row stays one quiet line until something is typed; then a day and "Ajouter" (on a phone, below it).
  const open = title.trim().length > 0 || day !== "";
  return (
    <form onSubmit={submit} className="mt-1 flex flex-wrap items-center gap-2 border-t px-4 pb-3 pt-3" data-testid="home-add-task">
      <span className="flex min-w-[12rem] flex-1 items-center gap-2">
        <PlusIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <Input ref={field} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} placeholder={t("addPlaceholder")} aria-label={t("addLabel")} className="h-8 flex-1 border-transparent bg-transparent px-1 shadow-none focus-visible:bg-[var(--glass-subtle)]" />
      </span>
      {open ? (
        <span className="ml-auto flex shrink-0 items-center gap-2">
          <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label={t("addDue")} className="h-8 w-[8.5rem] px-2 text-xs text-muted-foreground" />
          <Button type="submit" size="sm" variant="outline" disabled={!title.trim() || pending}>
            {t("add")}
          </Button>
        </span>
      ) : null}
    </form>
  );
}

"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { CheckIcon, CopyIcon, HistoryIcon, ScaleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { AnimatedNumber } from "@/components/motion/animated-number";
import { TRANSITION } from "@/lib/motion";
import { runAction } from "@/lib/action-client";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/lib/errors";
import { memoryLabel } from "../labels";
import { confirmFactAction, resolveFlagAction, setFactExpiredAction } from "../server/consciousness-actions";
import type { AttentionEntry, AttentionItem, ControlLevel, MemoryControlCenter } from "../server/knowledge";

/** How a decided item leaves: its row closes (height and padding), its content fades. */
const LEAVE = { height: 0, paddingTop: 0, paddingBottom: 0, opacity: 0 };

/**
 * The Control Center of the Conscience page (Consciousness 2.0): the health of each level of memory the
 * person may read — counted from the records, never estimated — and what needs a person: contradictions
 * and duplicates our maintenance found (keep one, keep both), facts not confirmed for long ("Still
 * true", "No longer true"). Only people who may write a memory decide for it.
 */
export function ControlCenter({ data, now: nowIso }: { data: MemoryControlCenter; now: string }) {
  const t = useTranslations("consciousness.control");
  const format = useFormatter();
  // The page's moment (server and browser say the same "3 minutes ago").
  const now = new Date(nowIso);
  const attentionCount = data.levels.reduce((n, l) => n + l.contradictions + l.duplicates + l.stale, 0);
  return (
    <section className="space-y-3" data-testid="control-center" aria-labelledby="control-center-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="control-center-title" className="text-sm font-medium">
          {t("title")}
        </h2>
        <p className="text-xs text-muted-foreground" data-testid="control-last-run">
          {data.lastRunAt ? t("lastRun", { when: format.relativeTime(new Date(Math.min(Date.parse(data.lastRunAt), now.getTime())), now) }) : t("neverRun")}
        </p>
      </div>
      <Card className="divide-y overflow-hidden">
        {data.levels.map((level) => (
          <LevelRow key={level.level} level={level} reindexAvailable={data.reindexAvailable} />
        ))}
      </Card>
      {data.attention.length > 0 ? (
        <AttentionList items={data.attention} more={Math.max(0, attentionCount - data.attention.length)} />
      ) : (
        <p className="motion-fade text-[13px] text-muted-foreground" data-testid="control-all-clear">
          {t("allClear")}
        </p>
      )}
    </section>
  );
}

function LevelRow({ level, reindexAvailable }: { level: ControlLevel; reindexAvailable: boolean }) {
  const t = useTranslations("consciousness.control");
  const badges: { key: string; value: number; tone: "warn" | "muted" }[] = [
    { key: "toConfirm", value: level.toConfirm, tone: "warn" as const },
    { key: "contradictions", value: level.contradictions, tone: "warn" as const },
    { key: "duplicates", value: level.duplicates, tone: "muted" as const },
    { key: "stale", value: level.stale, tone: "muted" as const },
    ...(reindexAvailable && level.toReindex ? [{ key: "toReindex", value: level.toReindex, tone: "muted" as const }] : []),
  ].filter((b) => b.value > 0);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-3" data-testid={`control-level-${level.level}`}>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{t(`level.${level.level}`, { count: level.memories })}</span>
        <span className="block text-xs tabular-nums text-muted-foreground">
          {level.level === "personal" ? t("notes", { count: level.facts }) : t("factsDocs", { facts: level.facts, documents: level.documents })}
        </span>
      </span>
      {badges.length === 0 ? (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <CheckIcon className="size-3.5" />
          {t("upToDate")}
        </span>
      ) : (
        <span className="flex flex-wrap gap-1.5">
          {badges.map((b) => (
            <span
              key={b.key}
              data-testid={`control-${level.level}-${b.key}`}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs tabular-nums",
                b.tone === "warn" ? "border-transparent bg-brand-soft text-brand" : "text-muted-foreground",
              )}
            >
              <AnimatedNumber value={b.value} />
              {t(`badge.${b.key as "toConfirm"}`, { count: b.value })}
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

function AttentionList({ items, more }: { items: AttentionItem[]; more: number }) {
  const t = useTranslations("consciousness.control");
  const tMemory = useTranslations("consciousness");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [done, setDone] = React.useState<Set<string>>(new Set());
  const visible = items.filter((i) => !done.has(i.flagId ?? i.a.id));
  const settle = async (item: AttentionItem, action: () => Promise<ActionResult>, message: string, undo?: () => Promise<unknown>) => {
    const result = await runAction(action);
    if (!result) return;
    if (!result.ok) return void toast.error(tErrors(result.error));
    setDone((s) => new Set(s).add(item.flagId ?? item.a.id));
    toast.success(message, undo ? { action: { label: t("undo"), onClick: () => void undo().then(() => router.refresh()) } } : undefined);
    router.refresh();
  };
  if (visible.length === 0) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-xs font-medium text-muted-foreground">{t("attention")}</h3>
      <ul className="divide-y rounded-xl border" data-testid="control-attention">
        <AnimatePresence initial={false}>
          {visible.map((item) => (
            <motion.li key={item.flagId ?? item.a.id} exit={LEAVE} transition={TRANSITION.complex} className="space-y-2.5 overflow-hidden px-4 py-3" data-testid={`attention-${item.type}`}>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {item.type === "contradiction" ? <ScaleIcon className="size-3.5" /> : item.type === "duplicate" ? <CopyIcon className="size-3.5" /> : <HistoryIcon className="size-3.5" />}
                <span className="font-medium text-foreground">{t(`type.${item.type === "stale" && item.a.kind === "task" ? "overdue" : item.type}`)}</span>
                <span>· {memoryLabel(item.where.kind, item.where.clientName, tMemory)}</span>
              </p>
              {item.b ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  {[item.a, item.b].map((entry) => (
                    <EntryChoice
                      key={entry.id}
                      entry={entry}
                      action={
                        item.canWrite && item.flagId
                          ? {
                              label: item.type === "duplicate" ? t("keepThisOne") : t("keepThis"),
                              run: () => settle(item, () => resolveFlagAction({ flagId: item.flagId!, keep: entry.id }), t("kept")),
                            }
                          : null
                      }
                    />
                  ))}
                </div>
              ) : (
                <EntryChoice entry={item.a} action={null} />
              )}
              {item.canWrite ? (
                <div className="flex flex-wrap gap-1.5">
                  {item.b && item.flagId ? (
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => void settle(item, () => resolveFlagAction({ flagId: item.flagId!, keep: null }), t("keptBoth"))}>
                      {t("keepBoth")}
                    </Button>
                  ) : (
                    <>
                      <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" onClick={() => void settle(item, () => confirmFactAction({ entryId: item.a.id }), t("confirmed"))}>
                        <CheckIcon className="size-3.5" />
                        {t("stillTrue")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() =>
                          void settle(item, () => setFactExpiredAction({ entryId: item.a.id, expired: true }), t("expired"), () => setFactExpiredAction({ entryId: item.a.id, expired: false }))
                        }
                      >
                        {t("noLongerTrue")}
                      </Button>
                    </>
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t("readOnly")}</p>
              )}
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      {more > 0 ? <p className="text-xs text-muted-foreground">{t("more", { count: more })}</p> : null}
    </div>
  );
}

function EntryChoice({ entry, action }: { entry: AttentionEntry; action: { label: string; run: () => void } | null }) {
  const t = useTranslations("consciousness.control");
  const format = useFormatter();
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium">{entry.title}</p>
        <p className="line-clamp-3 text-[13px] text-muted-foreground">{entry.content}</p>
        <p className="mt-1 text-[11px] text-muted-foreground/80">{t("freshOn", { date: format.dateTime(new Date(entry.freshAt), { dateStyle: "medium" }) })}</p>
      </div>
      {action ? (
        <Button size="sm" variant="outline" className="h-7 self-start px-2 text-xs" onClick={action.run}>
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}

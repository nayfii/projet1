"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ControlLevel, MemoryControlCenter } from "../../server/knowledge";

/**
 * The health of each level of memory this person may read (Consciousness 2.0): counted from the records, never
 * estimated, with when our maintenance last ran. What needs a decision is asked on the page, not here.
 */
export function HealthDialog({ data, now: nowIso, onClose }: { data: MemoryControlCenter; now: string; onClose: () => void }) {
  const t = useTranslations("consciousness.control");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  // The page's moment (server and browser say the same "3 minutes ago").
  const now = new Date(nowIso);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg" closeLabel={tCommon("close")} data-testid="control-center">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription data-testid="control-last-run">
            {data.lastRunAt ? t("lastRun", { when: format.relativeTime(new Date(Math.min(Date.parse(data.lastRunAt), now.getTime())), now) }) : t("neverRun")}
          </DialogDescription>
        </DialogHeader>
        <ul className="divide-y">
          {data.levels.map((level) => (
            <Level key={level.level} level={level} reindexAvailable={data.reindexAvailable} />
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

function Level({ level, reindexAvailable }: { level: ControlLevel; reindexAvailable: boolean }) {
  const t = useTranslations("consciousness.control");
  const waiting = (
    [
      ["toConfirm", level.toConfirm],
      ["contradictions", level.contradictions],
      ["duplicates", level.duplicates],
      ["stale", level.stale],
      ["toReindex", reindexAvailable ? (level.toReindex ?? 0) : 0],
    ] as const
  ).filter(([, count]) => count > 0);
  return (
    <li className="flex items-baseline justify-between gap-4 py-3" data-testid={`control-level-${level.level}`}>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{t(`level.${level.level}`, { count: level.memories })}</span>
        <span className="block text-xs tabular-nums text-muted-foreground">{level.level === "personal" ? t("notes", { count: level.facts }) : t("factsDocs", { facts: level.facts, documents: level.documents })}</span>
      </span>
      <span className="text-right text-xs tabular-nums text-muted-foreground">
        {waiting.length === 0
          ? t("upToDate")
          : waiting.map(([key, count]) => (
              <span key={key} className="block" data-testid={`control-${level.level}-${key}`}>
                {count} {t(`badge.${key}`, { count })}
              </span>
            ))}
      </span>
    </li>
  );
}

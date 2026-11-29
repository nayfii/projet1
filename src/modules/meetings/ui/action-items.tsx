"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { runAction } from "@/lib/action-client";
import { cn } from "@/lib/utils";
import type { MeetingActionItem } from "../server/queries";
import { assignActionAction, setActionDoneAction } from "../server/intelligence-actions";

const NOBODY = "__nobody";

/**
 * The report's actions as things to do (Mission 25): done or not done, and who does each. The meeting's
 * creator assigns them (to colleagues who may read the meeting) and ticks them; the colleague an action is
 * assigned to ticks theirs. The state is shown at once and kept by the database.
 */
export function ActionItems({ items, assignees, canAssign }: { items: MeetingActionItem[]; assignees: { userId: string; name: string }[]; canAssign: boolean }) {
  const t = useTranslations("meetings");
  const router = useRouter();
  // What the person just changed, shown before the server answers (and kept if it refuses: then reverted).
  const [local, setLocal] = React.useState<Record<string, { done?: boolean; ownerId?: string | null }>>({});
  const view = (item: MeetingActionItem) => ({ ...item, ...local[item.id] });

  const toggle = async (item: MeetingActionItem, done: boolean) => {
    setLocal((prev) => ({ ...prev, [item.id]: { ...prev[item.id], done } }));
    const result = await runAction(() => setActionDoneAction({ actionId: item.id, done }));
    if (!result?.ok) {
      setLocal((prev) => ({ ...prev, [item.id]: { ...prev[item.id], done: item.done } }));
      if (result) toast.error(t("errors.action_failed"));
      return;
    }
    router.refresh();
  };
  const assign = async (item: MeetingActionItem, value: string) => {
    const ownerId = value === NOBODY ? null : value;
    setLocal((prev) => ({ ...prev, [item.id]: { ...prev[item.id], ownerId } }));
    const result = await runAction(() => assignActionAction({ actionId: item.id, ownerId }));
    if (!result?.ok) {
      setLocal((prev) => ({ ...prev, [item.id]: { ...prev[item.id], ownerId: item.ownerId } }));
      if (result) toast.error(t(result.error === "forbidden" ? "actionItems.noAccess" : "errors.action_failed"));
      return;
    }
    router.refresh();
  };

  return (
    <ul className="divide-y" data-testid="meeting-action-items">
      {items.map((raw) => {
        const item = view(raw);
        const ownerName = item.ownerId ? (assignees.find((a) => a.userId === item.ownerId)?.name ?? raw.ownerName) : null;
        const checkbox = `action-done-${item.id}`;
        return (
          <li key={item.id} className="flex items-start gap-3 py-2.5" data-testid="meeting-action-item" data-done={item.done || undefined}>
            <Checkbox
              id={checkbox}
              className="mt-0.5"
              checked={item.done}
              disabled={!item.canToggle}
              onCheckedChange={(on) => void toggle(raw, on === true)}
              aria-label={t(item.done ? "actionItems.markUndone" : "actionItems.markDone", { action: item.action })}
            />
            <div className="min-w-0 flex-1 space-y-1">
              <label htmlFor={checkbox} className={cn("block text-sm leading-relaxed break-words transition-colors", item.done && "text-muted-foreground line-through")}>
                {item.action}
              </label>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {canAssign ? (
                  <Select value={item.ownerId ?? NOBODY} onValueChange={(v) => void assign(raw, v)}>
                    <SelectTrigger className="h-7 w-auto min-w-36 gap-1.5 px-2 text-xs" aria-label={t("actionItems.ownerFor", { action: item.action })} data-testid="meeting-action-owner">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NOBODY}>{item.ownerLabel ? t("actionItems.saidOwner", { name: item.ownerLabel }) : t("actionItems.nobody")}</SelectItem>
                      {assignees.map((a) => (
                        <SelectItem key={a.userId} value={a.userId}>
                          {a.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <span>{t("actionItems.owner", { name: ownerName ?? item.ownerLabel ?? t("report.unknown") })}</span>
                )}
                <span>{t("actionItems.due", { due: item.due ?? t("report.unknown") })}</span>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

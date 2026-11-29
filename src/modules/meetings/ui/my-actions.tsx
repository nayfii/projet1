"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { runAction } from "@/lib/action-client";
import { cn } from "@/lib/utils";
import type { MyMeetingAction } from "../server/queries";
import { setActionDoneAction } from "../server/intelligence-actions";

/**
 * "Mes actions de réunions" (Mission 25): the actions of meetings assigned to this person and not done yet.
 * Ticking one marks it done (it leaves the list at the next visit, and can be unticked until then).
 */
export function MyMeetingActions({ actions }: { actions: MyMeetingAction[] }) {
  const t = useTranslations("meetings");
  const format = useFormatter();
  const router = useRouter();
  const [done, setDone] = React.useState<Set<string>>(new Set());

  const toggle = async (action: MyMeetingAction, on: boolean) => {
    setDone((prev) => {
      const next = new Set(prev);
      if (on) next.add(action.id);
      else next.delete(action.id);
      return next;
    });
    const result = await runAction(() => setActionDoneAction({ actionId: action.id, done: on }));
    if (!result?.ok) {
      setDone((prev) => {
        const next = new Set(prev);
        if (on) next.delete(action.id);
        else next.add(action.id);
        return next;
      });
      if (result) toast.error(t("errors.action_failed"));
      return;
    }
    if (on) toast.success(t("myActions.doneToast"));
    router.refresh();
  };

  if (!actions.length) return null;
  return (
    <section aria-labelledby="my-meeting-actions" className="mb-8 space-y-2" data-testid="my-meeting-actions">
      <h2 id="my-meeting-actions" className="text-sm font-semibold">
        {t("myActions.title")}
      </h2>
      <ul className="divide-y rounded-xl border bg-card">
        {actions.map((a) => {
          const checked = done.has(a.id);
          const id = `my-action-${a.id}`;
          return (
            <li key={a.id} className="flex items-start gap-3 px-4 py-3">
              <Checkbox id={id} className="mt-0.5" checked={checked} onCheckedChange={(on) => void toggle(a, on === true)} aria-label={t("actionItems.markDone", { action: a.action })} />
              <div className="min-w-0 flex-1 space-y-0.5">
                <label htmlFor={id} className={cn("block text-sm break-words transition-colors", checked && "text-muted-foreground line-through")}>
                  {a.action}
                </label>
                <p className="text-xs text-muted-foreground">
                  <Link href={`/meetings/${a.meetingId}`} className="underline-offset-4 hover:text-foreground hover:underline">
                    {a.meetingTitle}
                  </Link>
                  {` · ${format.dateTime(new Date(a.meetingDate), { dateStyle: "medium" })}`}
                  {a.due ? ` · ${t("actionItems.due", { due: a.due })}` : ""}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

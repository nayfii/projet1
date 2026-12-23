"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { runAction } from "@/lib/action-client";
import type { CareItem } from "../../server/knowledge";
import { undoCareAction } from "../../server/assistant-actions";
import { useWhereLabel } from "./where-picker";

/** What Conscience did by itself this week: what it no longer uses, what says it now, why, and "Annuler". */
export function CareJournal({ items }: { items: CareItem[] }) {
  const t = useTranslations("consciousness.care");
  const tErrors = useTranslations("errors");
  const label = useWhereLabel();
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const undo = async (id: string) => {
    setBusy(id);
    const result = await runAction(() => undoCareAction({ id }));
    setBusy(null);
    if (!result) return;
    if (!result.ok) return void toast.error(tErrors(result.error));
    toast.success(t("undone"));
    router.refresh();
  };
  return (
    <ul className="space-y-5 px-5 pt-1 pb-5 pl-12">
      {items.map((item) => (
        <li key={item.id} className="flex items-start gap-3 text-[14px] leading-snug" data-testid={`cared-${item.action}`}>
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="font-medium">{t(`did.${item.action}`, { count: item.before.length })}</p>
            {item.before.map((text, i) => (
              <p key={i} className="line-clamp-2 text-muted-foreground line-through decoration-foreground/25">
                {text}
              </p>
            ))}
            {item.now ? <p className="line-clamp-3">{item.now}</p> : null}
            <p className="text-xs text-muted-foreground">{[label({ kind: item.where.kind, name: item.where.clientName }), item.why].filter(Boolean).join(" · ")}</p>
          </div>
          {item.canWrite ? (
            <Button size="sm" variant="ghost" className="-mt-1.5 shrink-0 text-muted-foreground" disabled={busy !== null} aria-label={`${t("undo")} : ${item.before[0]}`} onClick={() => void undo(item.id)}>
              {t("undo")}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

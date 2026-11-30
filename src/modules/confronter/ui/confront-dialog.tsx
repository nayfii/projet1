"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ScaleIcon } from "lucide-react";
import { EstimateDialog } from "./estimate-dialog";
import { ModelName } from "@/modules/conversations/ui/provider-mark";
import { modelDisplay } from "@/modules/providers/catalog";
import { estimateConfrontationAction, type ConfrontEstimate } from "../server/actions";

/**
 * Before running Confronter: which models take part, who writes the synthesis and the credit cost
 * (several times a normal question). Nothing is sent until the person confirms.
 */
export function ConfrontDialog({
  target,
  onOpenChange,
  onRun,
}: {
  /** The question to confront; null closes the dialog. */
  target: { conversationId: string; messageId: string; excerpt: string } | null;
  onOpenChange: (open: boolean) => void;
  onRun: (estimate: Extract<ConfrontEstimate, { ok: true }>) => void;
}) {
  const t = useTranslations("confronter");
  const format = useFormatter();
  const [estimate, setEstimate] = React.useState<{ key: string; value: ConfrontEstimate } | null>(null);
  const key = target ? `${target.conversationId}:${target.messageId}` : null;

  React.useEffect(() => {
    if (!key) return;
    const [conversationId, messageId] = key.split(":");
    let cancelled = false;
    void estimateConfrontationAction({ conversationId, messageId }).then((value) => {
      if (!cancelled) setEstimate({ key, value });
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const current = estimate && estimate.key === key ? estimate.value : null;
  const credits = (n: number) => format.number(n, { maximumFractionDigits: 0 });

  return (
    <EstimateDialog
      open={target !== null}
      onOpenChange={onOpenChange}
      icon={ScaleIcon}
      title={t("title")}
      description={t("description")}
      excerpt={target?.excerpt}
      loading={current ? null : t("estimating")}
      refusal={current && !current.ok ? t(`unavailable.${current.reason}`) : null}
      cost={
        current?.ok
          ? {
              line: t("cost", { credits: credits(current.credits) }),
              hint: t("costHint", { times: Math.max(2, Math.round(current.credits / current.single)), single: credits(current.single) }),
              remaining: Number.isFinite(current.remaining) ? t("remaining", { credits: credits(current.remaining) }) : null,
              notEnough: current.enough ? null : t("notEnough"),
            }
          : null
      }
      runLabel={current?.ok ? t("run", { credits: credits(current.credits) }) : t("runPlain")}
      canRun={Boolean(current?.ok && current.enough)}
      onRun={() => current?.ok && onRun(current)}
    >
      {current?.ok ? (
        <>
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">{t("participants")}</p>
            {current.models.map((m) => (
              <div key={m.id} className="text-sm">
                <ModelName provider={m.provider} label={m.label} />
              </div>
            ))}
          </div>
          <ol className="list-decimal space-y-0.5 pl-5 text-[13px] text-muted-foreground">
            <li>{t("stepAnswer")}</li>
            <li>{t("stepCritique")}</li>
            <li>{t("stepSynthesis", { model: modelDisplay(current.judge.provider, current.judge.label).brand })}</li>
          </ol>
        </>
      ) : null}
    </EstimateDialog>
  );
}

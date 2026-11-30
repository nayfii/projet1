"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { PlusIcon, GlobeIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EstimateDialog } from "@/modules/confronter/ui/estimate-dialog";
import { modelDisplay } from "@/modules/providers/catalog";
import type { HidePayload } from "@/modules/hide/ui/hide-composer";
import { planResearchAction, type ResearchProposal } from "../server/actions";
import { cleanPlan, RESEARCH_LIMITS, researchCredits, type ResearchPlan } from "../types";

export type ResearchTarget = { conversationId: string; question: string; modelChoice: string; hide: HidePayload };

type Row = { id: number; text: string; added: boolean };

/**
 * "Recherche approfondie" before it runs (docs/CHAT_PARITY.md 17.4): the plan a light model wrote — the report's title and
 * one line per web search — that the person reads and edits, then its estimated credit cost in the same dialog as
 * Confronter's (`EstimateDialog`). Loaded only when a research is asked for (`React.lazy` in the chat page). Nothing is
 * sent to the chat until "Lancer"; the plan itself was charged (a light model) and its cost is said.
 */
export default function ResearchDialog({
  target,
  onOpenChange,
  onRun,
}: {
  target: ResearchTarget | null;
  onOpenChange: (open: boolean) => void;
  /** `model`: the one named and priced here, so the research runs with it. */
  onRun: (plan: ResearchPlan, model: string) => void;
}) {
  const t = useTranslations("research");
  const format = useFormatter();
  const [proposal, setProposal] = React.useState<{ target: ResearchTarget; value: ResearchProposal } | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [title, setTitle] = React.useState("");
  const [rows, setRows] = React.useState<Row[]>([]);
  const nextId = React.useRef(0);
  const focusRow = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (!target) return;
    let cancelled = false;
    void planResearchAction({ conversationId: target.conversationId, question: target.question, modelChoice: target.modelChoice, hide: target.hide })
      .catch((): ResearchProposal => ({ ok: false, reason: "plan_failed" }))
      .then((value) => {
        if (cancelled) return;
        setProposal({ target, value });
        if (value.ok) {
          setTitle(value.plan.title);
          setRows(value.plan.steps.map((text) => ({ id: nextId.current++, text, added: false })));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [target, attempt]);

  const current = proposal && proposal.target === target ? proposal.value : null;
  const plan = cleanPlan({ title, steps: rows.map((r) => r.text) });
  const credits = (n: number) => format.number(n, { maximumFractionDigits: 0 });
  const estimate = current?.ok ? researchCredits(current.cost, plan.steps.length) : 0;
  const enough = current?.ok ? estimate <= current.remaining : false;
  // The plan as estimated goes beyond the budget of one research: its last searches may not be made (said, not refused).
  const overBudget = current?.ok ? current.cost.base + current.cost.perStep * plan.steps.length > current.cost.budget : false;
  const brand = (m: { provider: Parameters<typeof modelDisplay>[0]; label: string }) => {
    const { brand: name, name: model } = modelDisplay(m.provider, m.label);
    return `${name} ${model}`;
  };

  const update = (id: number, text: string) => setRows((list) => list.map((r) => (r.id === id ? { ...r, text } : r)));
  const remove = (id: number) => setRows((list) => (list.length > RESEARCH_LIMITS.minSteps ? list.filter((r) => r.id !== id) : list));
  const add = () => {
    if (rows.length >= RESEARCH_LIMITS.maxSteps) return;
    const id = nextId.current++;
    focusRow.current = id;
    setRows((list) => [...list, { id, text: "", added: true }]);
  };

  const failed = current && !current.ok ? current : null;
  return (
    <EstimateDialog
      open={target !== null}
      onOpenChange={onOpenChange}
      icon={GlobeIcon}
      wide
      title={t("title")}
      description={t("description")}
      excerpt={target?.question.slice(0, 200)}
      loading={current ? null : t("planning")}
      refusal={failed ? t(`unavailable.${failed.reason}`, { seconds: failed.retryAfter ?? 60 }) : null}
      cost={
        current?.ok
          ? {
              line: t("cost", { credits: credits(estimate) }),
              hint: t("costHint", { budget: credits(current.cost.budget), plan: format.number(current.planCredits, { maximumFractionDigits: 1 }) }),
              remaining: Number.isFinite(current.remaining) ? t("remaining", { credits: credits(current.remaining) }) : null,
              notEnough: enough ? null : t("notEnough"),
            }
          : null
      }
      runLabel={failed?.reason === "plan_failed" ? t("retry") : current?.ok ? t("run", { credits: credits(estimate) }) : t("runPlain")}
      canRun={failed?.reason === "plan_failed" || Boolean(current?.ok && enough && plan.steps.length > 0 && plan.title)}
      onRun={() => {
        if (failed?.reason === "plan_failed") {
          setProposal(null);
          setAttempt((n) => n + 1);
        } else if (current?.ok) onRun(plan, current.model.id);
      }}
    >
      {current?.ok ? (
        <>
          <Field label={t("planTitle")} htmlFor="research-title">
            <Input id="research-title" value={title} maxLength={RESEARCH_LIMITS.titleChars} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">{t("steps")}</legend>
            <ol className="space-y-2">
              {rows.map((row, i) => (
                <li key={row.id} className={cn("flex items-center gap-2", row.added && "motion-pop")}>
                  <span className="w-5 shrink-0 text-right text-[13px] tabular-nums text-muted-foreground" aria-hidden>
                    {`${i + 1}.`}
                  </span>
                  <Input
                    aria-label={t("step", { n: i + 1 })}
                    value={row.text}
                    maxLength={RESEARCH_LIMITS.stepChars}
                    onChange={(e) => update(row.id, e.target.value)}
                    ref={(el) => {
                      if (el && focusRow.current === row.id) {
                        focusRow.current = null;
                        el.focus();
                      }
                    }}
                  />
                  <Button variant="ghost" size="icon-sm" aria-label={t("removeStep", { n: i + 1 })} disabled={rows.length <= RESEARCH_LIMITS.minSteps} onClick={() => remove(row.id)}>
                    <XIcon />
                  </Button>
                </li>
              ))}
            </ol>
            {rows.length < RESEARCH_LIMITS.maxSteps ? (
              <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" onClick={add}>
                <PlusIcon />
                {t("addStep")}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">{t("maxSteps", { max: RESEARCH_LIMITS.maxSteps })}</p>
            )}
          </fieldset>
          <p className="text-xs text-muted-foreground">{t("models", { light: brand(current.light), model: brand(current.model) })}</p>
          <p className="text-xs text-muted-foreground">{t("privacy")}</p>
          {overBudget ? <p className="rounded-lg bg-warning-soft px-3 py-2 text-[13px]">{t("overBudget")}</p> : null}
        </>
      ) : null}
    </EstimateDialog>
  );
}

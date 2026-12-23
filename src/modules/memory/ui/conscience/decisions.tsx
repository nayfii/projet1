"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { runAction } from "@/lib/action-client";
import type { ActionResult } from "@/lib/errors";
import type { Decision } from "../../decisions";
import { decideSuggestionAction } from "../../server/actions";
import { closeGapAction } from "../../server/assistant-actions";
import { confirmFactAction, decideClientAccessAction, decideConflictAction, resolveFlagAction, setFactExpiredAction } from "../../server/consciousness-actions";
import { useWhereLabel } from "./where-picker";

/**
 * What Conscience needs this person for: one question at a time, in words, the most useful first
 * (`decisions.ts`). Answering brings the next one; "Plus tard" puts it at the end. No question, no section.
 */
export function DecisionQueue({ decisions, more, onAnswer }: { decisions: Decision[]; more: number; onAnswer: (gap: Extract<Decision, { type: "gap" }>) => void }) {
  const t = useTranslations("consciousness.decide");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [done, setDone] = React.useState<ReadonlySet<string>>(new Set());
  /** Being answered in the box above: out of the queue, without a "thank you" yet. */
  const [answering, setAnswering] = React.useState<string | null>(null);
  const [later, setLater] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const heading = React.useRef<HTMLHeadingElement>(null);

  const waiting = decisions.filter((d) => !done.has(d.id) && d.id !== answering);
  const queue = [...waiting.filter((d) => !later.includes(d.id)), ...later.flatMap((id) => waiting.filter((d) => d.id === id))];
  const current = queue[0];
  if (!current) return done.size > 0 && !answering ? <p className="motion-fade text-[14px] text-muted-foreground" data-testid="decisions-done">{t("allDone")}</p> : null;

  const settle = async (action: () => Promise<ActionResult>, message: string, undo?: () => Promise<unknown>) => {
    setBusy(true);
    const result = await runAction(action);
    setBusy(false);
    if (!result) return;
    if (!result.ok) return void toast.error(tErrors(result.error));
    setDone((s) => new Set(s).add(current.id));
    toast.success(message, undo ? { action: { label: t("undo"), onClick: () => void undo().then(() => router.refresh()) } } : undefined);
    heading.current?.focus({ preventScroll: true });
    router.refresh();
  };

  const total = queue.length + more;
  return (
    <section aria-labelledby="conscience-decide" className="space-y-3" data-testid="conscience-decisions">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="conscience-decide" ref={heading} tabIndex={-1} className="text-sm font-medium outline-none">
          {t("title")}
        </h2>
        {total > 1 ? <p className="text-xs tabular-nums text-muted-foreground" data-testid="decisions-left">{t("left", { count: total })}</p> : null}
      </div>
      <Card className="overflow-hidden p-5">
        <div key={current.id} className="motion-fade space-y-4" data-testid={`decision-${current.type}`}>
          <Question
            decision={current}
            busy={busy}
            settle={settle}
            answer={(gap) => {
              setAnswering(gap.id);
              onAnswer(gap);
            }}
            later={
              queue.length > 1 ? (
                <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" disabled={busy} onClick={() => setLater((l) => [...l.filter((id) => id !== current.id), current.id])}>
                  {t("later")}
                </Button>
              ) : null
            }
          />
        </div>
      </Card>
    </section>
  );
}

type Settle = (action: () => Promise<ActionResult>, message: string, undo?: () => Promise<unknown>) => Promise<void>;

function Question({ decision: d, busy, settle, answer, later }: { decision: Decision; busy: boolean; settle: Settle; answer: (gap: Extract<Decision, { type: "gap" }>) => void; later: React.ReactNode }) {
  const t = useTranslations("consciousness.decide");
  const label = useWhereLabel();
  const format = useFormatter();
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
  const ask = (question: string, about: string | null) => (
    <div className="space-y-1">
      {about ? <p className="text-xs text-muted-foreground">{about}</p> : null}
      <p className="text-[15px] font-medium leading-snug">{question}</p>
    </div>
  );
  const yes = (text: string, run: () => void) => (
    <Button key={text} size="sm" disabled={busy} onClick={run}>
      {text}
    </Button>
  );
  const no = (text: string, run: () => void) => (
    <Button key={text} size="sm" variant="outline" disabled={busy} onClick={run}>
      {text}
    </Button>
  );
  const actions = (...buttons: React.ReactNode[]) => (
    <div className="flex flex-wrap items-center gap-2">
      {buttons}
      {later}
    </div>
  );
  /** Two answers side by side: the answer itself is the button. */
  const pick = (options: { key: string; text: string; note: string; run: () => void }[]) => (
    <div className="grid gap-2 sm:grid-cols-2">
      {options.map((o) => (
        <button key={o.key} type="button" disabled={busy} onClick={o.run} className="motion-lift flex flex-col gap-1.5 rounded-xl border px-4 py-3 text-left transition-colors hover:border-foreground/25 hover:bg-accent disabled:opacity-50">
          <span className="text-[14px] leading-snug">{o.text}</span>
          <span className="text-xs text-muted-foreground">{o.note}</span>
        </button>
      ))}
    </div>
  );

  switch (d.type) {
    case "contradiction":
    case "duplicate":
      return (
        <>
          {ask(t(d.type), label(d.where))}
          {pick([d.a, d.b].map((e) => ({ key: e.id, text: e.content, note: t("dated", { date: date(e.at) }), run: () => void settle(() => resolveFlagAction({ flagId: d.id, keep: e.id }), t("kept")) })))}
          {actions(no(d.type === "contradiction" ? t("bothTrue") : t("keepBoth"), () => void settle(() => resolveFlagAction({ flagId: d.id, keep: null }), t("bothKept"))))}
        </>
      );
    case "conflict":
      return (
        <>
          {ask(t("contradiction"), label(d.where))}
          {pick([
            { key: "new", text: d.content, note: t("newValue"), run: () => void settle(() => decideConflictAction({ suggestionId: d.id, choice: "replace" }), t("kept")) },
            { key: "current", text: d.conflict.content, note: t("currentValue"), run: () => void settle(() => decideConflictAction({ suggestionId: d.id, choice: "keep" }), t("unchanged")) },
          ])}
          {actions(d.conflict.sameSubject ? null : no(t("bothTrue"), () => void settle(() => decideConflictAction({ suggestionId: d.id, choice: "both" }), t("bothKept"))))}
        </>
      );
    case "proposal":
      return (
        <>
          {ask(t(`proposal.${d.why}`), label(d.where))}
          <p className="text-[14px] leading-relaxed">{d.content}</p>
          {actions(
            yes(t("remember"), () => void settle(() => decideSuggestionAction({ suggestionId: d.id, approve: true }), t("remembered"))),
            no(t("ignore"), () => void settle(() => decideSuggestionAction({ suggestionId: d.id, approve: false }), t("ignored"))),
          )}
        </>
      );
    case "gap":
      return (
        <>
          {ask(d.question, label(d.where))}
          {actions(yes(t("answer"), () => answer(d)), no(t("notUseful"), () => void settle(() => closeGapAction({ spaceId: d.where.spaceId, id: d.id }), t("notAgain"))))}
        </>
      );
    case "stale":
    case "overdue": {
      const undo = () => setFactExpiredAction({ entryId: d.entry.id, expired: false });
      return (
        <>
          {ask(t(d.type), label(d.where))}
          <p className="text-[14px] leading-relaxed">
            {d.entry.content} <span className="text-[13px] text-muted-foreground">{t("dated", { date: date(d.entry.at) })}</span>
          </p>
          {actions(
            yes(t(d.type === "stale" ? "stillTrue" : "stillToDo"), () => void settle(() => confirmFactAction({ entryId: d.entry.id }), t("noted"))),
            no(t(d.type === "stale" ? "noLongerTrue" : "isDone"), () => void settle(() => setFactExpiredAction({ entryId: d.entry.id, expired: true }), t("expired"), undo)),
          )}
        </>
      );
    }
    case "access": {
      const days = d.days ?? 30;
      return (
        <>
          {ask(t("access", { person: d.person, client: d.client }), null)}
          {d.reason ? <p className="text-[14px] text-muted-foreground">{t("reason", { reason: d.reason })}</p> : null}
          {actions(
            yes(t("allowFor", { count: days }), () => void settle(() => decideClientAccessAction({ requestId: d.id, approve: true, days }), t("allowed"))),
            no(t("allowAlways"), () => void settle(() => decideClientAccessAction({ requestId: d.id, approve: true, days: null }), t("allowed"))),
            no(t("refuse"), () => void settle(() => decideClientAccessAction({ requestId: d.id, approve: false, days: null }), t("refused"))),
          )}
        </>
      );
    }
  }
}

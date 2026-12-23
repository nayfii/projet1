"use client";

import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { runAction } from "@/lib/action-client";
import type { ConscienceOutcome, Where } from "../../assistant";
import { decideSuggestionAction, deleteEntryAction } from "../../server/actions";
import { fileInMemoryAction, forgetEntriesAction } from "../../server/assistant-actions";
import { decideConflictAction } from "../../server/consciousness-actions";
import { deletePersonalNoteAction } from "../../server/personal-actions";
import { useWhereLabel, WherePicker } from "./where-picker";

/** What Conscience did or asks: a sentence, what it concerns, and the way back or the answers. */
function Line({ title, children, actions }: { title: React.ReactNode; children?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="space-y-1.5" data-testid="conscience-outcome">
      <p className="text-[13px] text-muted-foreground">{title}</p>
      {children}
      {actions ? <div className="flex flex-wrap items-center gap-1.5 pt-0.5 [&>[data-quiet]:first-child]:-ml-2.5">{actions}</div> : null}
    </div>
  );
}

const Quiet = (props: React.ComponentProps<typeof Button>) => <Button data-quiet="" size="sm" variant="ghost" className="h-8 px-2.5 text-[13px] text-muted-foreground" {...props} />;
const Choice = (props: React.ComponentProps<typeof Button>) => <Button size="sm" variant="outline" className="h-8 px-3 text-[13px]" {...props} />;

/**
 * One thing Conscience did or asks (docs/CONSCIOUSNESS.md §11). What was written can be undone here; what is a
 * question is answered here; once settled, the line says what happened, in its place.
 */
export function Outcome({ outcome: initial }: { outcome: ConscienceOutcome }) {
  const t = useTranslations("consciousness.assistant");
  const tErrors = useTranslations("errors");
  const label = useWhereLabel();
  const [outcome, setOutcome] = React.useState(initial);
  const [settled, setSettled] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [kept, setKept] = React.useState<Set<string>>(new Set());

  const run = async <T,>(action: () => Promise<{ ok: true; data?: T } | { ok: false; error: string }>, done: (data: T | undefined) => void) => {
    setBusy(true);
    const result = await runAction(action);
    setBusy(false);
    if (!result) return;
    if (!result.ok) return void toast.error(tErrors(result.error as "unknown"));
    done(result.data);
  };
  const link = (where: Where, entryId?: string) => (
    <Link href={`/memory/${where.spaceId}${entryId ? `#entry-${entryId}` : ""}`} className="font-medium text-foreground underline-offset-4 hover:underline">
      {label(where)}
    </Link>
  );
  const fact = (text: string) => <p className="text-[14px] leading-relaxed">{text}</p>;

  if (settled) return <Line title={settled} />;

  switch (outcome.type) {
    case "filed":
      return (
        <Line
          title={t.rich(outcome.replaced ? "updated" : "filed", { where: () => link(outcome.where, outcome.entryId) })}
          actions={
            <Quiet disabled={busy} onClick={() => void run(() => deleteEntryAction({ entryId: outcome.entryId }), () => setSettled(outcome.replaced ? t("undoneBack") : t("undone")))}>
              {t("undo")}
            </Quiet>
          }
        >
          {fact(outcome.content)}
          {outcome.replaced ? (
            <p className="text-[13px] text-muted-foreground">
              {t("insteadOf")} <span className="line-through decoration-muted-foreground/60">{outcome.replaced}</span>
            </p>
          ) : null}
        </Line>
      );
    case "personal":
      return (
        <Line
          title={t("filedPersonal")}
          actions={
            <Quiet disabled={busy} onClick={() => void run(() => deletePersonalNoteAction({ id: outcome.noteId }), () => setSettled(t("undone")))}>
              {t("undo")}
            </Quiet>
          }
        >
          {fact(outcome.content)}
        </Line>
      );
    case "known":
      return (
        <Line title={t.rich("known", { where: () => link(outcome.where, outcome.entryId) })}>
          {fact(outcome.content)}
        </Line>
      );
    case "readonly":
      return (
        <Line title={t.rich("readonly", { where: () => link(outcome.where) })}>
          {fact(outcome.content)}
        </Line>
      );
    case "where":
      // Somebody who may only read: nowhere to choose, said as such.
      if (outcome.choices.length === 0) return <Line title={t("nowhere")}>{fact(outcome.draft.content)}</Line>;
      return (
        <Line title={t("askWhere")}>
          {fact(outcome.draft.content)}
          <WherePicker choices={outcome.choices} disabled={busy} onPick={(where) => void run(() => fileInMemoryAction({ spaceId: where.spaceId, draft: outcome.draft }), (data) => data && setOutcome(data.outcome))} />
        </Line>
      );
    case "conflict":
      return (
        <Line
          title={t.rich("askConflict", { where: () => link(outcome.where) })}
          actions={
            <>
              <Choice disabled={busy} onClick={() => void run(() => decideConflictAction({ suggestionId: outcome.suggestionId, choice: "replace" }), () => setSettled(t("replaced")))}>
                {t("replace")}
              </Choice>
              {outcome.conflict.sameSubject ? null : (
                <Quiet disabled={busy} onClick={() => void run(() => decideConflictAction({ suggestionId: outcome.suggestionId, choice: "both" }), () => setSettled(t("bothKept")))}>
                  {t("keepBoth")}
                </Quiet>
              )}
              <Quiet disabled={busy} onClick={() => void run(() => decideConflictAction({ suggestionId: outcome.suggestionId, choice: "keep" }), () => setSettled(t("unchanged")))}>
                {t("keepCurrent")}
              </Quiet>
            </>
          }
        >
          {fact(outcome.content)}
          <p className="text-[13px] text-muted-foreground">
            {t("iKnew")} {outcome.conflict.content}
          </p>
        </Line>
      );
    case "confirm":
      return (
        <Line
          title={t.rich("askConfirm", { where: () => link(outcome.where) })}
          actions={
            <>
              <Choice disabled={busy} onClick={() => void run(() => decideSuggestionAction({ suggestionId: outcome.suggestionId, approve: true }), () => setSettled(t("remembered")))}>
                {t("remember")}
              </Choice>
              <Quiet disabled={busy} onClick={() => void run(() => decideSuggestionAction({ suggestionId: outcome.suggestionId, approve: false }), () => setSettled(t("ignored")))}>
                {t("ignore")}
              </Quiet>
            </>
          }
        >
          {fact(outcome.content)}
        </Line>
      );
    case "elsewhere":
      return (
        <Line title={t("elsewhere")}>
          <ul className="space-y-1">
            {outcome.places.map((p) => (
              <li key={p.id} className="text-[14px]">
                <Link href={p.documentId ? `/memory/documents/${p.documentId}` : `/memory/${p.where.spaceId}#entry-${p.id}`} className="font-medium underline-offset-4 hover:underline">
                  {p.title}
                </Link>{" "}
                <span className="text-[13px] text-muted-foreground">· {label(p.where)}</span>
              </li>
            ))}
          </ul>
        </Line>
      );
    case "forget": {
      const chosen = outcome.entries.filter((e) => !kept.has(e.id));
      return (
        <Line
          title={t("askForget", { count: outcome.entries.length })}
          actions={
            <>
              <Choice disabled={busy || chosen.length === 0} onClick={() => void run(() => forgetEntriesAction({ entryIds: chosen.map((e) => e.id) }), (data) => setSettled(t("forgotten", { count: data?.forgotten ?? 0 })))}>
                {t("forget", { count: chosen.length })}
              </Choice>
              <Quiet disabled={busy} onClick={() => setSettled(t("unchanged"))}>
                {t("cancel")}
              </Quiet>
            </>
          }
        >
          <ul className="space-y-1.5">
            {outcome.entries.map((e) => (
              <li key={e.id}>
                <label className="flex items-start gap-2.5 text-[14px] leading-relaxed">
                  {outcome.entries.length > 1 ? (
                    <Checkbox
                      className="mt-1"
                      checked={!kept.has(e.id)}
                      onCheckedChange={(on) =>
                        setKept((prev) => {
                          const next = new Set(prev);
                          if (on) next.delete(e.id);
                          else next.add(e.id);
                          return next;
                        })
                      }
                    />
                  ) : null}
                  <span className="min-w-0">
                    {e.content} <span className="text-[13px] text-muted-foreground">· {label(e.where)}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </Line>
      );
    }
  }
}

"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/form";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * The dialog shown before a request that costs several times a normal question (CLAUDE.md §4.5): what it will do, its
 * estimated credit cost and what is left, and nothing sent until the person confirms. Confronter's (`ConfrontDialog`)
 * and deep research's (CHAT_PARITY 17.4, `research/ui/research-dialog.tsx`); each gives its own words and body.
 */
export function EstimateDialog({
  open,
  onOpenChange,
  icon: Icon,
  title,
  description,
  excerpt,
  loading,
  refusal,
  cost,
  runLabel,
  canRun,
  onRun,
  wide = false,
  children,
}: {
  /** A wider dialog (an editable plan). */
  wide?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  /** The beginning of the question, quoted under the description. */
  excerpt?: string | null;
  /** While the estimate is being prepared: this line with a spinner. */
  loading: string | null;
  /** Why it cannot run (shown instead of the body). */
  refusal: string | null;
  /** The cost box: the estimate, a hint, the credits left (null: unlimited), a warning when they are not enough. */
  cost: { line: string; hint: string; remaining: string | null; notEnough: string | null } | null;
  runLabel: string;
  canRun: boolean;
  onRun: () => void;
  /** What will happen (participants, steps, an editable plan…), above the cost. */
  children?: React.ReactNode;
}) {
  const tCommon = useTranslations("common");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={wide ? "max-w-lg" : "max-w-md"} closeLabel={tCommon("close")}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Icon className="size-4 text-brand" />
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {excerpt ? <p className="line-clamp-2 rounded-lg bg-muted/60 px-3 py-2 text-[13px] text-muted-foreground">{`« ${excerpt} »`}</p> : null}

        {loading !== null ? (
          <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground" role="status">
            <Spinner />
            {loading}
          </div>
        ) : refusal !== null ? (
          <p role="alert" className="rounded-lg bg-warning-soft px-3 py-2 text-[13px]">
            {refusal}
          </p>
        ) : (
          <div className="space-y-3">
            {children}
            {cost ? (
              <>
                <div className="rounded-lg border px-3 py-2.5">
                  <p className="text-sm font-medium">{cost.line}</p>
                  <p className="text-xs text-muted-foreground">{cost.hint}</p>
                  {cost.remaining !== null ? <p className="mt-1 text-xs text-muted-foreground">{cost.remaining}</p> : null}
                </div>
                {cost.notEnough ? (
                  <p role="alert" className="rounded-lg bg-warning-soft px-3 py-2 text-[13px]">
                    {cost.notEnough}
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {tCommon("cancel")}
          </Button>
          <Button variant="brand" disabled={!canRun} onClick={onRun}>
            <Icon />
            {runLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

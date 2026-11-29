"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { toast } from "sonner";
import { ArrowRightIcon, CheckIcon, HourglassIcon, ShieldCheckIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { runAction } from "@/lib/action-client";
import type { ActionPreview, ApprovalView, PreviewSpan } from "../approval";
import { decideApprovalAction } from "../server/actions";
import { nodeKey } from "./step-node";

type Decided = "approved" | "refused" | "expired" | "cancelled";

/**
 * A request for a person's yes or no (docs/WORKFLOWS.md "Approvals"): the workflow's message, what the
 * next action(s) will receive — values Hide finds sensitive blurred until clicked, values from steps not
 * run yet marked "rempli plus tard" — and Valider / Refuser. Shown in the "À valider" list and in the
 * editor's run. In-app only: Cendr sends no e-mail of its own yet (said on the card).
 */
export function ApprovalReview({ approval, onDecided, className }: { approval: ApprovalView; onDecided?: (status: Decided) => void; className?: string }) {
  const t = useTranslations("workflows");
  const tErrors = useTranslations("errors");
  const format = useFormatter();
  const now = useNow({ updateInterval: 30_000 });
  const [busy, setBusy] = React.useState<"approve" | "refuse" | null>(null);
  const sensitive = approval.preview.reduce((n, p) => n + p.fields.reduce((m, f) => m + (f.spans?.length ?? 0), 0), 0);
  const gate = approval.nodeId.endsWith("~ok");
  const first = approval.preview[0];

  const decide = async (decision: "approve" | "refuse") => {
    if (busy) return;
    setBusy(decision);
    const result = await runAction(() => decideApprovalAction({ approvalId: approval.id, decision }));
    setBusy(null);
    if (!result) return;
    if (!result.ok) {
      toast.error(tErrors(result.error));
      return;
    }
    const { status, changed } = result.data!;
    if (!changed) toast.message(status === "expired" ? t("approval.expiredNow") : t("approval.alreadyDecided"));
    else if (status === "approved") toast.success(t("approval.approved"));
    else if (status === "refused") toast.success(t("approval.refused"));
    else toast.message(t("approval.expiredNow"));
    onDecided?.(status);
  };

  return (
    <section className={cn("space-y-3 rounded-xl border bg-card p-3.5", className)} data-testid="approval" aria-label={t("approval.waiting")}>
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-warning-soft text-warning">
          <HourglassIcon className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium leading-5">{t("approval.waiting")}</p>
          <p className="truncate text-xs text-muted-foreground">
            {gate && first ? t("approval.before", { step: t(`node.${nodeKey(first.type)}` as "node.trigger_manual") }) : t("approval.step", { step: t("node.logic_approval") })}
            {" · "}
            {t("approval.expires", { when: format.relativeTime(new Date(approval.expiresAt), now) })}
          </p>
        </div>
      </div>
      {approval.message ? <p className="whitespace-pre-wrap break-words rounded-lg bg-muted px-3 py-2 text-[13px] leading-5">{approval.message}</p> : null}
      <div className="space-y-2">
        <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("approval.whatHappens")}</p>
        <PreviewList preview={approval.preview} />
        {sensitive > 0 ? (
          <p className="flex items-start gap-1.5 text-[11.5px] leading-4 text-muted-foreground">
            <ShieldCheckIcon className="mt-px size-3.5 shrink-0 text-success" />
            {t("approval.sensitive", { count: sensitive })}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void decide("approve")} disabled={busy !== null} data-testid="approve">
          <CheckIcon />
          {t("approval.approve")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => void decide("refuse")} disabled={busy !== null} data-testid="refuse">
          <XIcon />
          {t("approval.refuse")}
        </Button>
      </div>
      <p className="text-[11px] leading-4 text-muted-foreground">{t("approval.notice")}</p>
    </section>
  );
}

/** What an approval shows (also a test's "would ask": the same cards, nobody asked). */
export function PreviewList({ preview }: { preview: ActionPreview[] }) {
  const t = useTranslations("workflows");
  if (preview.length === 0) return <p className="text-xs text-muted-foreground">{t("approval.noAction")}</p>;
  return (
    <div className="space-y-2">
      {preview.map((p, i) => (
        <ActionCard key={`${p.node}-${i}`} preview={p} />
      ))}
    </div>
  );
}

/** One action the approval lets happen, and the values it will receive. */
function ActionCard({ preview }: { preview: ActionPreview }) {
  const t = useTranslations("workflows");
  return (
    <div className="rounded-lg border px-3 py-2">
      <p className="text-xs font-medium">{t(`node.${nodeKey(preview.type)}` as "node.trigger_manual")}</p>
      <dl className="mt-1.5 space-y-1.5">
        {preview.fields.map((f) => (
          <div key={f.key} className="text-xs">
            <dt className="text-muted-foreground">{t.has(`field.${f.key}` as "field.prompt") ? t(`field.${f.key}` as "field.prompt") : f.key}</dt>
            <dd className="mt-0.5 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-[13px] leading-5">
              <PreviewValue value={f.value} spans={f.spans ?? []} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * A value as it will be sent: what Hide finds sensitive is blurred until the person clicks it (as in
 * Hide's manual mode); a variable from a step that has not run yet stays a chip.
 */
function PreviewValue({ value, spans }: { value: string; spans: PreviewSpan[] }) {
  const t = useTranslations("workflows");
  const tHide = useTranslations("hide");
  const [shown, setShown] = React.useState<Set<number>>(() => new Set());
  const parts: React.ReactNode[] = [];
  let at = 0;
  const later = (text: string, key: string) =>
    text.split(/(\{\{\s*[\w.]+\s*\}\})/g).map((piece, i) =>
      /^\{\{\s*[\w.]+\s*\}\}$/.test(piece) ? (
        <span key={`${key}-${i}`} className="mx-0.5 rounded border border-dashed px-1 font-mono text-[11px] text-muted-foreground" title={piece}>
          {t("approval.later")}
        </span>
      ) : (
        piece
      ),
    );
  [...spans].sort((a, b) => a.start - b.start).forEach((s, i) => {
    if (s.start < at) return;
    if (s.start > at) parts.push(...later(value.slice(at, s.start), `t${i}`));
    const text = value.slice(s.start, s.end);
    const open = shown.has(i);
    const category = tHide.has(`category.${s.category}` as "category.iban") ? tHide(`category.${s.category}` as "category.iban") : s.category;
    parts.push(
      <button
        key={`s${i}`}
        type="button"
        onClick={() => setShown((all) => new Set(all).add(i))}
        aria-label={open ? undefined : t("approval.reveal", { category })}
        aria-pressed={open}
        className={cn("rounded px-0.5", open ? "bg-warning-soft" : "cursor-pointer bg-muted blur-[4px] focus-visible:blur-none")}
        data-sensitive={s.category}
      >
        {text}
      </button>,
    );
    at = s.end;
  });
  if (at < value.length) parts.push(...later(value.slice(at), "end"));
  return <>{parts}</>;
}

/**
 * "À valider" on the Workflows page: what waits for this person's yes or no, newest first. A row opens
 * the request; once answered, the list refreshes from our server.
 */
export function ApprovalsList({ approvals }: { approvals: ApprovalView[] }) {
  const t = useTranslations("workflows");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const router = useRouter();
  const [open, setOpen] = React.useState<ApprovalView | null>(null);
  if (approvals.length === 0) return null;
  return (
    <section id="a-valider" className="space-y-3" aria-labelledby="approvals-title" data-testid="approvals">
      <div className="space-y-0.5">
        <h2 id="approvals-title" className="flex items-center gap-2 text-sm font-medium">
          <HourglassIcon className="size-4 text-warning" />
          {t("approval.title")}
          <span className="rounded-full bg-warning-soft px-1.5 text-[11px] font-medium tabular-nums text-warning">{approvals.length}</span>
        </h2>
        <p className="text-xs text-muted-foreground">{t("approval.intro")}</p>
      </div>
      <ul className="divide-y overflow-hidden rounded-xl border bg-card">
        {approvals.map((a) => {
          const first = a.preview[0];
          return (
            <li key={a.id}>
              <button type="button" onClick={() => setOpen(a)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/60">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{a.workflowName}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {first ? t("approval.before", { step: t(`node.${nodeKey(first.type)}` as "node.trigger_manual") }) : t("approval.step", { step: t("node.logic_approval") })}
                    {" · "}
                    {t("approval.requested", { when: format.relativeTime(new Date(Math.min(Date.parse(a.createdAt), now.getTime())), now) })}
                    {" · "}
                    {t("approval.expires", { when: format.relativeTime(new Date(a.expiresAt), now) })}
                  </span>
                </span>
                <span className="shrink-0 text-xs font-medium">{t("approval.review")}</span>
                <ArrowRightIcon className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          );
        })}
      </ul>
      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto" closeLabel={t("cancel")}>
          <DialogHeader>
            <DialogTitle>{open?.workflowName}</DialogTitle>
            <DialogDescription>{t("approval.intro")}</DialogDescription>
          </DialogHeader>
          {open ? (
            <ApprovalReview
              approval={open}
              className="border-0 p-0"
              onDecided={() => {
                setOpen(null);
                router.refresh();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}

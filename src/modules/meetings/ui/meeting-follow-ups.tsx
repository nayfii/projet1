"use client";

import * as React from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { CalendarClockIcon, CopyIcon, GitCompareArrowsIcon, MailIcon, RotateCcwIcon, SendIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Spinner } from "@/components/ui/form";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { runAction } from "@/lib/action-client";
import type { PluginActionView } from "@/modules/integrations/chat";
import type { MeetingWriteOffer } from "@/modules/integrations/server/meeting-writes";
import { AppActions } from "@/modules/integrations/ui/chat-apps";
import { COMPARE_MAX, recipients, type Comparison, type NextBrief } from "../intelligence";
import type { MeetingOutputs } from "../server/queries";
import { compareMeetingsAction, makeFollowUpAction, makeNextBriefAction, proposeFollowUpSendAction, saveFollowUpAction, type MeetingAiResult } from "../server/intelligence-actions";

type Kind = "followUp" | "nextBrief" | "comparison";
type Candidate = { id: string; title: string; startedAt: string };

/**
 * "Après la réunion" (Mission 25): a follow-up e-mail draft, the next meeting's brief, and a comparison with
 * other meetings — each made by the AI from the reports (never the transcripts), on request, for this
 * person only (`meeting_outputs`), charged in credits. The e-mail is a draft to copy or edit; "Envoyer"
 * (with a connected mailbox) only prepares a confirmation card: nothing leaves before the person confirms.
 */
export function MeetingFollowUps({
  meetingId,
  outputs,
  cards,
  candidates,
  offers,
}: {
  meetingId: string;
  outputs: MeetingOutputs;
  cards: PluginActionView[];
  candidates: Candidate[];
  offers: MeetingWriteOffer[];
}) {
  const t = useTranslations("meetings");
  const tErrors = useTranslations("errors");
  const [busy, setBusy] = React.useState<Kind | null>(null);
  const [followUp, setFollowUp] = React.useState(outputs.followUp);
  const [brief, setBrief] = React.useState(outputs.nextBrief);
  const [comparison, setComparison] = React.useState(outputs.comparison);
  const [comparing, setComparing] = React.useState(false);

  const failed = (result: Exclude<MeetingAiResult<unknown>, { ok: true }>) => {
    const key = `ai.${result.error}`;
    toast.error(t.has(key as "ai.no_report") ? t(key as "ai.no_report") : tErrors.has(result.error as "unknown") ? tErrors(result.error as "unknown") : t("ai.provider_error"));
  };
  const run = async <T,>(kind: Kind, task: () => Promise<MeetingAiResult<T>>, done: (value: T) => void) => {
    if (busy) return;
    setBusy(kind);
    const result = await runAction(task);
    setBusy(null);
    if (!result) return;
    if (!result.ok) return failed(result);
    done(result.data);
  };
  const now = () => new Date().toISOString();

  const makeFollowUp = () =>
    run("followUp", () => makeFollowUpAction({ meetingId }), (draft) => setFollowUp({ ...draft, edited: false, simulated: false, updatedAt: now() }));
  const makeBrief = () => run("nextBrief", () => makeNextBriefAction({ meetingId }), (value) => setBrief({ ...value, simulated: false, updatedAt: now() }));
  const compare = (others: string[]) => {
    setComparing(false);
    void run(
      "comparison",
      () => compareMeetingsAction({ meetingId, others }),
      (value) =>
        setComparison({
          ...value,
          meetings: candidates.filter((c) => others.includes(c.id)).map((c) => ({ id: c.id, title: c.title, date: c.startedAt })),
          simulated: false,
          updatedAt: now(),
        }),
    );
  };

  return (
    <section aria-labelledby="meeting-after-title" className="space-y-4 rounded-2xl border bg-card p-5 sm:p-6" data-testid="meeting-after">
      <div className="space-y-1">
        <h2 id="meeting-after-title" className="text-base font-semibold">
          {t("after.title")}
        </h2>
        <p className="text-[13px] text-muted-foreground">{t("after.body")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void makeFollowUp()} disabled={busy !== null} data-testid="meeting-make-follow-up">
          {busy === "followUp" ? <Spinner /> : <MailIcon />}
          {followUp ? t("after.followUpAgain") : t("after.followUp")}
        </Button>
        <Button variant="outline" onClick={() => void makeBrief()} disabled={busy !== null} data-testid="meeting-make-brief">
          {busy === "nextBrief" ? <Spinner /> : <CalendarClockIcon />}
          {brief ? t("after.nextBriefAgain") : t("after.nextBrief")}
        </Button>
        <Button variant="outline" onClick={() => setComparing(true)} disabled={busy !== null || candidates.length === 0} aria-describedby={candidates.length ? undefined : "meeting-compare-none"} data-testid="meeting-compare">
          {busy === "comparison" ? <Spinner /> : <GitCompareArrowsIcon />}
          {t("after.compare")}
        </Button>
      </div>
      {candidates.length === 0 ? (
        <p id="meeting-compare-none" className="text-xs text-muted-foreground">
          {t("after.compareNone")}
        </p>
      ) : null}

      {busy === "followUp" && !followUp ? <Preparing label={t("after.writing")} /> : null}
      {followUp ? <FollowUpPanel key={followUp.updatedAt} meetingId={meetingId} draft={followUp} offers={offers} cards={cards} /> : null}

      {busy === "nextBrief" && !brief ? <Preparing label={t("after.writing")} /> : null}
      {brief ? <BriefPanel key={brief.updatedAt} brief={brief} /> : null}

      {busy === "comparison" && !comparison ? <Preparing label={t("after.comparing")} /> : null}
      {comparison ? <ComparisonPanel key={comparison.updatedAt} meetingId={meetingId} comparison={comparison} /> : null}

      <CompareDialog open={comparing} candidates={candidates} onClose={() => setComparing(false)} onCompare={compare} />
    </section>
  );
}

function Preparing({ label }: { label: string }) {
  return (
    <div className="space-y-2 rounded-xl border p-4" role="status" aria-live="polite">
      <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <Spinner />
        {label}
      </p>
      <Skeleton className="h-3 w-3/4" />
      <Skeleton className="h-3 w-1/2" />
      <Skeleton className="h-3 w-2/3" />
    </div>
  );
}

function PanelHeader({ title, updatedAt, simulated, extra }: { title: string; updatedAt: string; simulated: boolean; extra?: React.ReactNode }) {
  const t = useTranslations("meetings");
  const format = useFormatter();
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <h3 className="text-sm font-semibold">{title}</h3>
      <span className="text-xs text-muted-foreground">{format.dateTime(new Date(updatedAt), { dateStyle: "medium", timeStyle: "short" })}</span>
      {simulated ? <Badge variant="warning">{t("simulatedBadge")}</Badge> : null}
      {extra}
    </div>
  );
}

/** The follow-up draft: edit, copy, keep; "Envoyer" through the person's mailbox makes a card to confirm. */
function FollowUpPanel({
  meetingId,
  draft,
  offers,
  cards,
}: {
  meetingId: string;
  draft: NonNullable<MeetingOutputs["followUp"]>;
  offers: MeetingWriteOffer[];
  cards: PluginActionView[];
}) {
  const t = useTranslations("meetings");
  const tIntegrations = useTranslations("integrations");
  const [subject, setSubject] = React.useState(draft.subject);
  const [body, setBody] = React.useState(draft.body);
  const [saved, setSaved] = React.useState({ subject: draft.subject, body: draft.body, edited: draft.edited });
  const [saving, setSaving] = React.useState(false);
  const [to, setTo] = React.useState("");
  const [offerKey, setOfferKey] = React.useState(offers[0] ? `${offers[0].connectionId}|${offers[0].capability}` : "");
  const [sending, setSending] = React.useState(false);
  const [proposed, setProposed] = React.useState<PluginActionView[]>(cards);
  const dirty = subject !== saved.subject || body !== saved.body;
  const offer = offers.find((o) => `${o.connectionId}|${o.capability}` === offerKey) ?? offers[0];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${subject}\n\n${body}`);
      toast.success(t("followUp.copied"));
    } catch {
      toast.error(t("followUp.copyFailed"));
    }
  };
  const save = async () => {
    setSaving(true);
    const result = await runAction(() => saveFollowUpAction({ meetingId, subject, body }));
    setSaving(false);
    if (!result) return;
    if (!result.ok) return void toast.error(t("errors.action_failed"));
    setSaved({ subject, body, edited: true });
    toast.success(t("followUp.saved"));
  };
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offer) return;
    const list = recipients(to);
    if (!list.valid.length || list.invalid.length) return void toast.error(t("followUp.badRecipients"));
    setSending(true);
    const result = await runAction(() => proposeFollowUpSendAction({ meetingId, connectionId: offer.connectionId, capability: offer.capability, to: list.valid, subject, body }));
    setSending(false);
    if (!result) return;
    if (!result.ok) return void toast.error(t(result.error === "rate_limited" ? "errors.rate_limited" : result.error === "validation" ? "followUp.invalid" : "errors.action_failed"));
    setProposed((prev) => [result.data, ...prev]);
    toast.success(t("followUp.cardReady"));
  };

  const offerLabel = (o: MeetingWriteOffer) => {
    const what = tIntegrations(`capability.${o.capability.replace(".", "_")}` as "capability.gmail_send");
    return o.account ? `${what} · ${o.account}` : what;
  };

  return (
    <div className="motion-enter space-y-3 rounded-xl border p-4" data-testid="meeting-follow-up">
      <PanelHeader title={t("followUp.title")} updatedAt={draft.updatedAt} simulated={draft.simulated} extra={saved.edited ? <Badge variant="outline">{t("followUp.edited")}</Badge> : null} />
      <Field label={t("followUp.subject")} htmlFor="follow-up-subject">
        <Input id="follow-up-subject" value={subject} maxLength={250} onChange={(e) => setSubject(e.target.value)} data-testid="follow-up-subject" />
      </Field>
      <Field label={t("followUp.body")} htmlFor="follow-up-body">
        <Textarea id="follow-up-body" rows={10} value={body} maxLength={20_000} onChange={(e) => setBody(e.target.value)} className="leading-relaxed" data-testid="follow-up-body" />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => void copy()} data-testid="follow-up-copy">
          <CopyIcon />
          {t("followUp.copy")}
        </Button>
        <Button variant="outline" size="sm" onClick={() => void save()} disabled={!dirty || saving || !subject.trim() || !body.trim()} data-testid="follow-up-save">
          {saving ? <Spinner /> : null}
          {t("followUp.save")}
        </Button>
        {dirty ? (
          <Button variant="ghost" size="sm" onClick={() => (setSubject(saved.subject), setBody(saved.body))}>
            <RotateCcwIcon />
            {t("followUp.revert")}
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">{t("followUp.draftNote")}</p>

      <div className="space-y-2 border-t pt-3">
        {offers.length ? (
          <form className="space-y-2" onSubmit={(e) => void send(e)} data-testid="follow-up-send">
            <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
              <div className="space-y-1.5">
                <Label htmlFor="follow-up-to">{t("followUp.to")}</Label>
                <Input id="follow-up-to" value={to} inputMode="email" placeholder={t("followUp.toPlaceholder")} onChange={(e) => setTo(e.target.value)} data-testid="follow-up-to" />
              </div>
              {offers.length > 1 ? (
                <Select value={offerKey} onValueChange={setOfferKey}>
                  <SelectTrigger className="sm:w-64" aria-label={t("followUp.through")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {offers.map((o) => (
                      <SelectItem key={`${o.connectionId}|${o.capability}`} value={`${o.connectionId}|${o.capability}`}>
                        {offerLabel(o)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={sending || !to.trim() || !subject.trim() || !body.trim()} data-testid="follow-up-propose">
                {sending ? <Spinner /> : <SendIcon />}
                {t("followUp.send")}
              </Button>
              {offers.length === 1 && offer ? <span className="text-xs text-muted-foreground">{offerLabel(offer)}</span> : null}
            </div>
            <p className="text-xs text-muted-foreground">{t("followUp.sendNote")}</p>
          </form>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t("followUp.noMailbox")}{" "}
            <Link href="/integrations" className="text-brand underline-offset-4 hover:underline">
              {t("followUp.plugins")}
            </Link>
          </p>
        )}
        {proposed.length ? <AppActions actions={proposed} /> : null}
      </div>
    </div>
  );
}

function List({ title, items, testId }: { title: string; items: string[]; testId?: string }) {
  if (!items.length) return null;
  return (
    <div className="space-y-1" data-testid={testId}>
      <h4 className="text-xs font-medium text-muted-foreground">{title}</h4>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/** The next meeting's brief: where things stand, actions due, open questions, follow-ups, agenda. */
function BriefPanel({ brief }: { brief: NextBrief & { simulated: boolean; updatedAt: string } }) {
  const t = useTranslations("meetings");
  return (
    <div className="motion-enter space-y-3 rounded-xl border p-4" data-testid="meeting-next-brief">
      <PanelHeader title={t("brief.title")} updatedAt={brief.updatedAt} simulated={brief.simulated} />
      {brief.summary ? <p className="text-sm leading-relaxed whitespace-pre-line">{brief.summary}</p> : null}
      <List title={t("brief.actions")} items={brief.actions.map((a) => [a.action, a.owner, a.due].filter(Boolean).join(" · "))} />
      <List title={t("brief.questions")} items={brief.questions} />
      <List title={t("brief.followUps")} items={brief.followUps} />
      <List title={t("brief.agenda")} items={brief.agenda} />
      <p className="text-xs text-muted-foreground">{t("brief.note")}</p>
    </div>
  );
}

/** What changed between the meetings compared, in date order. */
function ComparisonPanel({ meetingId, comparison }: { meetingId: string; comparison: Comparison & { meetings: { id: string; title: string; date: string }[]; simulated: boolean; updatedAt: string } }) {
  const t = useTranslations("meetings");
  const format = useFormatter();
  const groups = [
    { title: t("compare.decisions"), items: [[t("compare.added"), comparison.decisions.added], [t("compare.changed"), comparison.decisions.changed], [t("compare.dropped"), comparison.decisions.dropped]] },
    { title: t("compare.actions"), items: [[t("compare.done"), comparison.actions.done], [t("compare.open"), comparison.actions.open], [t("compare.added"), comparison.actions.added]] },
    { title: t("compare.questions"), items: [[t("compare.resolved"), comparison.questions.resolved], [t("compare.open"), comparison.questions.open], [t("compare.added"), comparison.questions.added]] },
  ] as const;
  // The other meetings compared with this one, in date order.
  const named = comparison.meetings.filter((m) => m.id !== meetingId);
  return (
    <div className="motion-enter space-y-3 rounded-xl border p-4" data-testid="meeting-comparison">
      <PanelHeader title={t("compare.title")} updatedAt={comparison.updatedAt} simulated={comparison.simulated} />
      {named.length ? (
        <p className="text-xs text-muted-foreground">
          {t("compare.with", {
            list: named.map((m) => `${m.title.slice(0, 60)} (${format.dateTime(new Date(m.date), { dateStyle: "medium" })})`).join(", "),
          })}
        </p>
      ) : null}
      {comparison.summary ? <p className="text-sm leading-relaxed whitespace-pre-line">{comparison.summary}</p> : null}
      <div className="grid gap-4 md:grid-cols-3">
        {groups.map((group) => (
          <div key={group.title} className="space-y-2">
            <h4 className="text-sm font-semibold">{group.title}</h4>
            {group.items.every(([, items]) => !items.length) ? <p className="text-sm text-muted-foreground">{t("compare.nothing")}</p> : null}
            {group.items.map(([label, items]) => (
              <List key={label} title={label} items={[...items]} />
            ))}
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t("brief.note")}</p>
    </div>
  );
}

/** Which meetings to compare this one with (those the person may read that have a report). */
function CompareDialog({ open, candidates, onClose, onCompare }: { open: boolean; candidates: Candidate[]; onClose: () => void; onCompare: (ids: string[]) => void }) {
  const t = useTranslations("meetings");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const max = COMPARE_MAX - 1;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent closeLabel={tCommon("close")} className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("compare.pickTitle")}</DialogTitle>
          <DialogDescription>{t("compare.pickBody", { max })}</DialogDescription>
        </DialogHeader>
        <ul className="max-h-80 space-y-1 overflow-y-auto">
          {candidates.map((c) => {
            const id = `compare-${c.id}`;
            const checked = picked.has(c.id);
            return (
              <li key={c.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-accent">
                <Checkbox
                  id={id}
                  checked={checked}
                  disabled={!checked && picked.size >= max}
                  onCheckedChange={(on) =>
                    setPicked((prev) => {
                      const next = new Set(prev);
                      if (on) next.add(c.id);
                      else next.delete(c.id);
                      return next;
                    })
                  }
                />
                <Label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-0 font-normal">
                  <span className="w-full truncate text-sm">{c.title}</span>
                  <span className="text-xs text-muted-foreground">{format.dateTime(new Date(c.startedAt), { dateStyle: "medium" })}</span>
                </Label>
              </li>
            );
          })}
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {tCommon("cancel")}
          </Button>
          <Button disabled={picked.size === 0} onClick={() => onCompare([...picked])} data-testid="meeting-compare-run">
            <GitCompareArrowsIcon />
            {t("compare.run", { count: picked.size + 1 })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

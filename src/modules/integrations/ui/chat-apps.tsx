"use client";

import * as React from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { toast } from "sonner";
import { CheckCircle2Icon, CircleAlertIcon, ExternalLinkIcon, HourglassIcon, Loader2Icon, ShieldCheckIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { runAction } from "@/lib/action-client";
import { cn } from "@/lib/utils";
import { SensitiveText } from "@/modules/hide/ui/sensitive-text";
import type { PluginActionView, PluginSource } from "../chat";
import { isProviderId } from "../providers";
import { decidePluginActionAction } from "../server/chat-actions";
import { PluginTile } from "./provider-logo";

/**
 * Connected apps under an answer (Mission 18), loaded only when an answer used one: what it read (cited
 * like Source Proof: [A1] opens the item with its date, account and a link to open it in the app) and the
 * writes it proposed — a card with exactly what will be sent, sensitive values blurred until clicked, and
 * "Confirmer" / "Annuler". Nothing is sent before the person confirms; the card is shown to them only.
 */

const capabilityKey = (id: string) => `capability.${id.replace(".", "_")}` as "capability.gmail_search";
const appKey = (app: string) => `app.${app}` as "app.gmail";

function AppTile({ provider }: { provider: string }) {
  return isProviderId(provider) ? <PluginTile provider={provider} className="size-7 rounded-lg [&_svg]:size-3.5" /> : null;
}

/** What the answer read from the person's apps; `open` (from an [A1] in the text) shows one item. */
export function AppSources({ sources, open, onOpen }: { sources: PluginSource[]; open: number | null; onOpen: (n: number | null) => void }) {
  const t = useTranslations("integrations");
  const format = useFormatter();
  const shown = [...sources.filter((s) => s.cited), ...sources.filter((s) => !s.cited)].slice(0, 8);
  const current = sources.find((s) => s.n === open) ?? null;
  const when = (date: string | null) => {
    if (!date) return null;
    const time = Date.parse(date);
    return Number.isFinite(time) ? format.dateTime(new Date(time), { dateStyle: "medium", timeStyle: /T\d/.test(date) ? "short" : undefined }) : date;
  };
  return (
    <div className="space-y-1.5" data-testid="app-sources">
      <p className="text-xs text-muted-foreground">{t("chat.sourcesTitle")}</p>
      <div className="motion-stagger-pop flex flex-wrap gap-1.5">
        {shown.map((s) => (
          <button
            key={s.n}
            type="button"
            onClick={() => onOpen(s.n)}
            className="inline-flex max-w-72 items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className={cn("shrink-0 rounded px-1 text-[10px] font-semibold", s.cited ? "bg-brand-soft text-brand" : "bg-muted text-muted-foreground")}>{`A${s.n}`}</span>
            <span className="truncate font-medium">{s.title}</span>
            <span className="shrink-0 text-muted-foreground">{t(appKey(s.app))}</span>
          </button>
        ))}
      </div>
      <Dialog open={current !== null} onOpenChange={(o) => !o && onOpen(null)}>
        <DialogContent className="max-h-[85dvh] max-w-lg overflow-y-auto" closeLabel={t("close")}>
          {current ? (
            <>
              <DialogHeader>
                <div className="flex items-center gap-3">
                  <AppTile provider={current.provider} />
                  <div className="min-w-0">
                    <DialogTitle className="truncate">{current.title}</DialogTitle>
                    <DialogDescription>
                      {t(appKey(current.app))} · {t(capabilityKey(current.capability))}
                      {current.account ? ` · ${current.account}` : ""}
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>
              <div className="space-y-3 text-[13px]" data-testid="app-source">
                {when(current.date) ? <p className="text-xs text-muted-foreground">{when(current.date)}</p> : null}
                {current.excerpt ? <p className="whitespace-pre-wrap break-words rounded-lg bg-muted px-3 py-2 leading-5">{current.excerpt}</p> : null}
                <p className="text-xs text-muted-foreground">{t("chat.sourceNote")}</p>
                {current.link ? (
                  <Button asChild size="sm" variant="outline">
                    <a href={current.link} target="_blank" rel="noopener noreferrer nofollow">
                      <ExternalLinkIcon />
                      {t("chat.openIn", { app: t(appKey(current.app)) })}
                    </a>
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The writes an answer proposed: one card each, for the person who asked. */
export function AppActions({ actions }: { actions: PluginActionView[] }) {
  return (
    <div className="space-y-2" data-testid="app-actions">
      {actions.map((a) => (
        <ActionCard key={a.id} initial={a} />
      ))}
    </div>
  );
}

function ActionCard({ initial }: { initial: PluginActionView }) {
  const t = useTranslations("integrations");
  const tErrors = useTranslations("errors");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  // The server's answer to a decision; until then (and after a reload) the card shows what the page read.
  const [decided, setDecided] = React.useState<PluginActionView | null>(null);
  const action = decided && decided.id === initial.id ? decided : initial;
  const [busy, setBusy] = React.useState<"confirm" | "cancel" | null>(null);
  const app = t(appKey(action.app));
  const expired = action.status === "pending" && Date.parse(action.expiresAt) <= now.getTime();
  const status = expired ? "expired" : action.status;
  const sensitive = action.fields.reduce((n, f) => n + f.spans.length, 0);

  const decide = async (decision: "confirm" | "cancel") => {
    if (busy) return;
    setBusy(decision);
    const result = await runAction(() => decidePluginActionAction({ actionId: action.id, decision }));
    setBusy(null);
    if (!result) return;
    if (!result.ok) {
      toast.error(result.error === "rate_limited" ? tErrors("rate_limited") : tErrors(result.error));
      return;
    }
    setDecided(result.data!.action);
    const next = result.data!.action.status;
    if (next === "done") toast.success(t("chat.action.doneToast", { app }));
    else if (next === "failed") toast.error(t(`chat.failure.${result.data!.action.error ?? "provider_error"}` as "chat.failure.provider_error"));
  };

  return (
    <section
      className="motion-enter space-y-3 rounded-xl border bg-card p-3.5"
      data-testid="app-action"
      data-status={status}
      aria-label={t("chat.action.title", { what: t(capabilityKey(action.capability)), app })}
    >
      <div className="flex items-start gap-2.5">
        <AppTile provider={action.provider} />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium leading-5">{t("chat.action.title", { what: t(capabilityKey(action.capability)), app })}</p>
          <p className="truncate text-xs text-muted-foreground">
            {action.account ? t("chat.action.account", { account: action.account }) : app}
            {status === "pending" ? ` · ${t("chat.action.expires", { when: format.relativeTime(new Date(action.expiresAt), now) })}` : ""}
          </p>
        </div>
        <StatusBadge status={status} />
      </div>
      <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs leading-5">{t(`chat.action.what.${action.sensitivity ?? "none"}` as "chat.action.what.none", { app })}</p>
      <dl className="space-y-1.5 rounded-lg border px-3 py-2">
        {action.fields.map((f) => (
          <div key={f.key} className="text-xs">
            <dt className="text-muted-foreground">{t.has(`field.${f.key}` as "field.to") ? t(`field.${f.key}` as "field.to") : f.key}</dt>
            <dd className="mt-0.5 max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-[13px] leading-5">
              <SensitiveText value={f.value} spans={f.spans} revealLabel={(category) => t("chat.action.reveal", { category })} />
            </dd>
          </div>
        ))}
      </dl>
      {sensitive > 0 ? (
        <p className="flex items-start gap-1.5 text-[11.5px] leading-4 text-muted-foreground">
          <ShieldCheckIcon className="mt-px size-3.5 shrink-0 text-success" />
          {t("chat.action.sensitive", { count: sensitive })}
        </p>
      ) : null}
      {status === "pending" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void decide("confirm")} disabled={busy !== null} data-testid="app-action-confirm">
            {busy === "confirm" ? <Loader2Icon className="animate-spin" /> : <CheckCircle2Icon />}
            {t("chat.action.confirm")}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void decide("cancel")} disabled={busy !== null} data-testid="app-action-cancel">
            <XIcon />
            {t("chat.action.cancel")}
          </Button>
        </div>
      ) : status === "done" && action.link ? (
        <Button asChild size="sm" variant="outline">
          <a href={action.link} target="_blank" rel="noopener noreferrer nofollow">
            <ExternalLinkIcon />
            {t("chat.openIn", { app })}
          </a>
        </Button>
      ) : status === "failed" ? (
        <p className="flex items-start gap-1.5 text-xs text-destructive">
          <CircleAlertIcon className="mt-px size-3.5 shrink-0" />
          {t(`chat.failure.${action.error ?? "provider_error"}` as "chat.failure.provider_error")}
        </p>
      ) : null}
      <p className="text-[11px] leading-4 text-muted-foreground">{t("chat.action.notice")}</p>
    </section>
  );
}

function StatusBadge({ status }: { status: PluginActionView["status"] }) {
  const t = useTranslations("integrations");
  const icon =
    status === "done" ? <CheckCircle2Icon className="motion-pop size-3.5" /> : status === "pending" ? <HourglassIcon className="size-3.5" /> : status === "running" ? <Loader2Icon className="size-3.5 animate-spin" /> : <CircleAlertIcon className="motion-pop size-3.5" />;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
        status === "done" ? "bg-success-soft text-success" : status === "pending" || status === "running" ? "bg-warning-soft text-warning" : "bg-muted text-muted-foreground",
      )}
      data-testid="app-action-status"
    >
      {icon}
      {t(`chat.action.status.${status}`)}
    </span>
  );
}

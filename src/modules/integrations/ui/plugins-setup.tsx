"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { CheckCircle2Icon, CircleAlertIcon, CircleDashedIcon, CopyIcon, ExternalLinkIcon, KeyRoundIcon, RefreshCwIcon, Trash2Icon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Spinner } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { cn } from "@/lib/utils";
import type { PluginsSetup, ProviderSetupView } from "../server/provider-apps";
import { checkProviderAppAction, removeProviderAppAction, saveProviderAppAction, type PluginCheck } from "../server/provider-app-actions";
import { PluginTile } from "./provider-logo";
import { useActionTransition } from "@/lib/action-client";

/**
 * Our console → Plugins: for each provider, what to register (steps, the redirect address, the
 * permissions, a link to its developer portal), the app's client id and secret (the secret is sent once,
 * sealed on our server and never shown again), and a check of what can be checked without anyone's account.
 */
export function PluginsSetupManager({ setup }: { setup: PluginsSetup }) {
  const t = useTranslations("platformPlugins");
  return (
    <div className="space-y-8">
      <Prerequisites setup={setup} />
      {!setup.tableReady ? <p className="rounded-xl border px-4 py-3 text-[13px] text-muted-foreground">{t("tableMissing")}</p> : null}
      <section aria-labelledby="plugins-providers" className="space-y-4">
        <h2 id="plugins-providers" className="text-[13px] font-medium text-muted-foreground">
          {t("providersTitle", { ready: setup.providers.filter((p) => p.source).length, total: setup.providers.length })}
        </h2>
        {setup.providers.map((p) => (
          <ProviderSetupCard key={p.id} provider={p} keyConfigured={setup.keyConfigured} tableReady={setup.tableReady} />
        ))}
      </section>
    </div>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const t = useTranslations("platformPlugins");
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          toast.success(t("copied"));
        } catch {
          toast.error(t("copyFailed"));
        }
      }}
    >
      <CopyIcon />
      {t("copy")}
    </Button>
  );
}

function StatusLine({ ok, warn, children }: { ok: boolean; warn?: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2 text-[13px]">
      {ok ? <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-success" /> : <CircleAlertIcon className={cn("mt-0.5 size-4 shrink-0", warn ? "text-warning" : "text-destructive")} />}
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/** Once for every provider: the key that seals connections and secrets, and the app's public address. */
function Prerequisites({ setup }: { setup: PluginsSetup }) {
  const t = useTranslations("platformPlugins");
  const [generated, setGenerated] = React.useState<string | null>(null);
  const generate = () => {
    const bytes = new Uint8Array(48);
    crypto.getRandomValues(bytes);
    setGenerated(btoa(String.fromCharCode(...bytes)));
  };
  return (
    <Card className="p-5" data-testid="plugins-prerequisites">
      <h2 className="text-[15px] font-semibold tracking-tight">{t("prereqTitle")}</h2>
      <p className="mt-1 text-[13px] text-muted-foreground">{t("prereqBody")}</p>
      <ul className="mt-4 space-y-3">
        <StatusLine ok={setup.keyConfigured}>
          <span className="font-medium">{setup.keyConfigured ? t("keyOk") : t("keyMissing")}</span>
          {setup.keyConfigured ? null : (
            <span className="mt-1 block space-y-2 text-muted-foreground">
              <span className="block">{t("keyHow")}</span>
              {generated ? (
                <span className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <Input readOnly value={generated} aria-label={t("keyGenerated")} className="h-9 font-mono text-xs sm:flex-1" onFocus={(e) => e.currentTarget.select()} />
                  <CopyButton value={generated} label={t("keyCopy")} />
                </span>
              ) : (
                <Button type="button" size="sm" variant="outline" onClick={generate}>
                  <KeyRoundIcon />
                  {t("keyGenerate")}
                </Button>
              )}
              <span className="block text-xs">{t("keyGeneratedNote")}</span>
            </span>
          )}
        </StatusLine>
        <StatusLine ok={setup.appUrlIssue === null} warn={setup.appUrlIssue === "local"}>
          <span className="font-medium">{t("appUrl")}</span> <span className="break-all font-mono text-xs">{setup.appUrl}</span>
          {setup.appUrlIssue ? <span className="mt-1 block text-muted-foreground">{t(`appUrlIssue.${setup.appUrlIssue}`)}</span> : null}
        </StatusLine>
      </ul>
    </Card>
  );
}

function sourceLabel(t: ReturnType<typeof useTranslations<"platformPlugins">>, provider: ProviderSetupView, date: (iso: string) => string): string {
  if (provider.saved?.unreadable) return t("sourceUnreadable");
  if (provider.source === "console" && provider.saved) return t("sourceConsole", { date: date(provider.saved.secretSavedAt) });
  if (provider.source === "env") return t("sourceEnv");
  return t("sourceNone");
}

function ProviderSetupCard({ provider, keyConfigured, tableReady }: { provider: ProviderSetupView; keyConfigured: boolean; tableReady: boolean }) {
  const t = useTranslations("platformPlugins");
  const format = useFormatter();
  const router = useRouter();
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const [clientId, setClientId] = React.useState(provider.saved?.clientId ?? "");
  const [secret, setSecret] = React.useState("");
  const [check, setCheck] = React.useState<PluginCheck | null>(null);
  const [removing, setRemoving] = React.useState(false);
  const [pending, start] = useActionTransition();
  const [checking, startCheck] = useActionTransition();
  const ready = provider.source !== null && keyConfigured;
  const hasSecret = !!provider.saved && !provider.saved.unreadable;
  const canSave = tableReady && keyConfigured && clientId.trim().length > 0 && (hasSecret || secret.trim().length > 0);
  const lastCheck = check?.endpoint ?? (provider.saved?.checkResult as PluginCheck["endpoint"] | null) ?? null;
  const fieldId = `plugin-${provider.id}`;

  const fail = (error: string) => {
    toast.error(t(`errors.${error}` as "errors.unknown"));
  };
  const save = () =>
    start(async () => {
      const result = await saveProviderAppAction({ provider: provider.id, clientId, clientSecret: secret });
      if (!result.ok) {
        fail(result.error);
        return;
      }
      setSecret("");
      setCheck(null);
      toast.success(t("saved", { name: provider.name }));
      router.refresh();
    });
  const verify = () =>
    startCheck(async () => {
      const result = await checkProviderAppAction({ provider: provider.id });
      if (!result.ok) {
        fail(result.error);
        return;
      }
      setCheck(result.data!);
      if (result.data!.endpoint === "ok") toast.success(t("checkOkToast", { name: provider.name }));
      else toast.error(t("checkFailedToast", { name: provider.name }));
      router.refresh();
    });
  const remove = () =>
    start(async () => {
      const result = await removeProviderAppAction({ provider: provider.id });
      setRemoving(false);
      if (!result.ok) {
        fail(result.error);
        return;
      }
      setClientId("");
      setCheck(null);
      toast.success(t("removed", { name: provider.name }));
      router.refresh();
    });

  return (
    <Card className="p-5" data-testid={`plugin-setup-${provider.id}`}>
      <div className="flex flex-wrap items-start gap-4">
        <PluginTile provider={provider.id} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <h3 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold tracking-tight">
            {provider.name}
            {provider.saved?.unreadable ? (
              <Badge variant="destructive">{t("statusUnreadable")}</Badge>
            ) : ready ? (
              <Badge variant="success">
                <CheckCircle2Icon />
                {t("statusReady")}
              </Badge>
            ) : (
              <Badge variant="outline">
                <CircleDashedIcon />
                {t("statusTodo")}
              </Badge>
            )}
          </h3>
          <p className="text-[13px] text-muted-foreground" data-testid="plugin-source">
            {sourceLabel(t, provider, date)}
          </p>
        </div>
        <Button asChild size="sm" variant="ghost" className="w-full justify-start sm:w-auto">
          <a href={provider.setup.portalUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLinkIcon />
            {t(`portal.${provider.id}` as "portal.google")}
          </a>
        </Button>
      </div>

      <details className="group mt-4 rounded-xl border bg-background/40 px-4 py-3" open={provider.source === null}>
        <summary className="cursor-pointer text-[13px] font-medium">{t("howTo")}</summary>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-[13px] text-muted-foreground marker:text-foreground">
          {Array.from({ length: provider.setup.steps }, (_, i) => (
            <li key={i}>{t(`steps.${provider.id}.s${i + 1}` as "steps.google.s1")}</li>
          ))}
        </ol>
      </details>

      {/* *:min-w-0: a long address is cut with "…" (copy button beside it) instead of widening the page. */}
      <div className="mt-4 grid gap-4 *:min-w-0 md:grid-cols-2">
        <div className="space-y-1.5">
          <h4 className="text-xs font-medium text-muted-foreground">{t("redirectTitle")}</h4>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg border bg-muted px-2.5 py-1.5 font-mono text-xs" title={provider.redirectUri} data-testid="plugin-redirect">
              {provider.redirectUri}
            </code>
            <CopyButton value={provider.redirectUri} label={t("copyRedirect", { name: provider.name })} />
          </div>
        </div>
        <div className="space-y-1.5">
          <h4 className="text-xs font-medium text-muted-foreground">{t(`scopesTitle.${provider.setup.scopesLabel}`)}</h4>
          {provider.scopes.length ? (
            <div className="flex items-start gap-2">
              <p className="flex min-w-0 flex-1 flex-wrap gap-1" data-testid="plugin-scopes">
                {provider.scopes.map((s) => (
                  <span key={s} className="break-all rounded-md border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                    {s}
                  </span>
                ))}
              </p>
              <CopyButton value={provider.scopes.join(provider.id === "slack" ? "," : " ")} label={t("copyScopes", { name: provider.name })} />
            </div>
          ) : (
            <p className="text-[13px] text-muted-foreground">{t("scopesNone")}</p>
          )}
        </div>
      </div>

      <form
        className="mt-5 grid gap-4 md:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) save();
        }}
      >
        <Field label={t("clientId")} htmlFor={`${fieldId}-id`}>
          <Input id={`${fieldId}-id`} value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" spellCheck={false} className="font-mono text-xs" disabled={!tableReady} />
        </Field>
        <Field
          label={t("clientSecret")}
          htmlFor={`${fieldId}-secret`}
          hint={hasSecret ? t("secretKept", { date: date(provider.saved!.secretSavedAt) }) : provider.source === "env" ? t("secretEnvHint") : t("secretHint")}
        >
          <PasswordInput
            id={`${fieldId}-secret`}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            autoComplete="new-password"
            spellCheck={false}
            placeholder={hasSecret ? t("secretSavedPlaceholder") : ""}
            className="font-mono text-xs"
            disabled={!tableReady}
            showLabel={t("showSecret")}
            hideLabel={t("hideSecret")}
          />
        </Field>
        {provider.saved && clientId.trim() && clientId.trim() !== provider.saved.clientId ? <p className="text-xs text-warning md:col-span-2">{t("changeWarning")}</p> : null}
        <div className="flex flex-wrap items-center gap-2 md:col-span-2">
          <Button type="submit" size="sm" disabled={!canSave || pending}>
            {pending ? <Spinner /> : null}
            {t("save")}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={checking || provider.source === null} onClick={verify}>
            {checking ? <Spinner /> : <RefreshCwIcon />}
            {t("check")}
          </Button>
          {provider.saved ? (
            <Button type="button" size="sm" variant="ghost" className="text-destructive" disabled={pending} onClick={() => setRemoving(true)}>
              <Trash2Icon />
              {t("remove")}
            </Button>
          ) : null}
          {!keyConfigured ? <span className="text-xs text-muted-foreground">{t("saveNeedsKey")}</span> : null}
          {provider.source === null ? <span className="text-xs text-muted-foreground">{t("checkNeedsApp")}</span> : null}
        </div>
      </form>

      {check || lastCheck ? (
        <div className="mt-4 rounded-xl border px-4 py-3" data-testid="plugin-check" aria-live="polite">
          <p className="text-xs font-medium text-muted-foreground">
            {check ? t("checkNow") : provider.saved?.checkedAt ? t("checkLast", { date: date(provider.saved.checkedAt) }) : t("checkNow")}
          </p>
          <ul className="mt-2 space-y-1.5">
            {check ? (
              <>
                <StatusLine ok={check.source !== null}>{check.source === "console" ? t("checkAppConsole") : check.source === "env" ? t("checkAppEnv") : t("checkAppNone")}</StatusLine>
                <StatusLine ok={check.keyConfigured}>{check.keyConfigured ? t("keyOk") : t("keyMissing")}</StatusLine>
                <StatusLine ok={check.appUrlIssue === null} warn={check.appUrlIssue === "local"}>
                  {check.appUrlIssue ? t(`appUrlIssue.${check.appUrlIssue}`) : t("checkAppUrlOk")}
                </StatusLine>
              </>
            ) : null}
            {lastCheck ? <StatusLine ok={lastCheck === "ok"}>{t(`endpoint.${lastCheck}`, { name: provider.name })}</StatusLine> : null}
          </ul>
          {lastCheck === "ok" ? <p className="mt-2 text-xs text-muted-foreground">{t("checkLimit")}</p> : null}
        </div>
      ) : null}

      <Dialog open={removing} onOpenChange={setRemoving}>
        <DialogContent className="max-w-md" closeLabel={t("cancel")}>
          <DialogHeader>
            <DialogTitle>{t("removeTitle", { name: provider.name })}</DialogTitle>
            <DialogDescription>{t("removeBody", { name: provider.name })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRemoving(false)}>
              {t("cancel")}
            </Button>
            <Button variant="destructive" disabled={pending} onClick={remove}>
              {t("remove")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

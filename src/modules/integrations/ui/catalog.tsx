"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { toast } from "sonner";
import { CheckCircle2Icon, CircleAlertIcon, HourglassIcon, PlugIcon, RefreshCwIcon, SendIcon, ShieldCheckIcon, UnplugIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { isProviderId, PLUGIN_CATEGORIES, PROVIDER_LIST, PROVIDERS, type ProviderDef } from "../providers";
import type { ProviderAvailability } from "../server/access";
import type { ConnectionView, PluginRequestView } from "../server/queries";
import { checkConnectionAction, decidePluginRequestAction, requestPluginAction, revokeConnectionAction, setProviderEnabledAction } from "../server/actions";
import { PluginTile } from "./provider-logo";
import { useActionTransition } from "@/lib/action-client";

/**
 * Plugins (CLAUDE.md §12, Mission 20): the catalogue, by category, one line per app: what Cendr does with it and its
 * state for this person. The permissions it asks in plain words (what it reads, what it may write — always after
 * the person's confirmation in the chat) are in its details. States: "Bientôt disponible" (our team has
 * not set it up, or not built), "Prêt à connecter", "Connecté" with the last synchronisation, "À reconnecter",
 * "Désactivé par votre entreprise" — where a member may ask the Owner to allow it ("En attente de validation").
 * The Owner and "models" Admins allow or switch off each plugin for the company and answer the requests;
 * everyone connects their own account. "Connecter" goes straight to the provider's consent screen when there
 * is nothing to choose; otherwise a short dialog asks which apps and, for those who govern, for whom.
 * Entries beyond the first providers are shown "Bientôt" only, never a button that cannot work.
 */
export function IntegrationsCatalog({
  availability,
  connections,
  canGovern,
  requests,
}: {
  availability: ProviderAvailability[];
  connections: ConnectionView[];
  canGovern: boolean;
  requests: PluginRequestView[];
}) {
  const t = useTranslations("integrations");
  const availabilityOf = (id: string) => availability.find((a) => a.id === id)!;
  // The simulated provider of the automated tests is listed only where our server says it exists (test mode).
  const visible = PROVIDER_LIST.filter((p) => p.status !== "test" || availabilityOf(p.id)?.reason !== "soon");
  const sections = PLUGIN_CATEGORIES.map((category) => ({ category, providers: visible.filter((p) => p.category === category) })).filter((s) => s.providers.length > 0);
  return (
    <div className="space-y-8" data-testid="integrations-catalog">
      {canGovern ? <RequestsPanel requests={requests} /> : null}
      {sections.map(({ category, providers }) => (
        <section key={category} aria-labelledby={`category-${category}`} className="space-y-3" data-testid={category === "test" ? "test-plugins" : `category-${category}`}>
          <h2 id={`category-${category}`} className="text-[13px] font-medium text-muted-foreground">
            {t(`category.${category}`)}
          </h2>
          <div className="divide-y overflow-hidden rounded-2xl border bg-card">
            {providers.map((provider) => (
              <PluginRow
                key={provider.id}
                provider={provider}
                availability={availabilityOf(provider.id)}
                connections={connections.filter((c) => c.provider === provider.id)}
                canGovern={canGovern}
                requested={requests.some((r) => r.provider === provider.id && r.mine)}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

const connectHref = (provider: string, scope: "personal" | "company", apps: string[]) => `/api/integrations/${provider}/connect?scope=${scope}&apps=${apps.join(",")}`;

/** Not set up by our team yet (or not built): the person can do nothing about it, so it is "coming". */
const upcoming = (provider: ProviderDef, availability: ProviderAvailability) =>
  provider.status === "soon" || availability.reason === "soon" || availability.reason === "not_configured" || availability.reason === "no_key";

type CardState = "soon" | "disabled" | "requested" | "connected" | "expired" | null;

/** What a plugin may read and write, in plain words (from its capabilities' descriptors). */
function Permissions({ provider }: { provider: ProviderDef }) {
  const t = useTranslations("integrations");
  const kinds = (kind: "read" | "write") => [...new Set(provider.capabilities.filter((c) => c.kind === kind).map((c) => c.data))];
  const reads = kinds("read");
  const writes = kinds("write");
  if (reads.length + writes.length === 0) return null;
  return (
    <dl className="space-y-1.5 text-[13px]" data-testid="permissions">
      {reads.length ? (
        <div className="flex gap-2">
          <dt className="w-16 shrink-0 text-muted-foreground">{t("read")}</dt>
          <dd>{reads.map((d) => t(`data.${d}.read`)).join(" · ")}</dd>
        </div>
      ) : null}
      {writes.length ? (
        <div className="flex gap-2">
          <dt className="w-16 shrink-0 text-muted-foreground">{t("write")}</dt>
          <dd>
            {writes.map((d) => t(`data.${d}.write`)).join(" · ")}
            <span className="text-muted-foreground"> · {t("afterConfirmation")}</span>
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

/** One plugin, one line: what it does, its state, the one thing to do. What it may read and write is in its details. */
function PluginRow({ provider, availability, connections, canGovern, requested }: { provider: ProviderDef; availability: ProviderAvailability; connections: ConnectionView[]; canGovern: boolean; requested: boolean }) {
  const t = useTranslations("integrations");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [connecting, setConnecting] = React.useState(false);
  const [details, setDetails] = React.useState(false);
  const [pending, start] = useActionTransition();
  const coming = upcoming(provider, availability);
  // On the card: the person's own connection and the company's. Colleagues' personal connections (seen
  // by the Owner and "models" Admins, to govern them) are listed in the details.
  const own = connections.filter((c) => c.mine || c.scope === "company");
  const others = connections.filter((c) => !c.mine && c.scope === "personal");
  const mine = connections.find((c) => c.mine && c.scope === "personal");
  const hasCompany = connections.some((c) => c.scope === "company");
  const canConnect = availability.ready && (!mine || (canGovern && !hasCompany));
  const direct = !canGovern && provider.apps.length === 1;
  const state: CardState = coming
    ? "soon"
    : availability.reason === "disabled"
      ? requested && !canGovern
        ? "requested"
        : "disabled"
      : own.some((c) => c.status === "active")
        ? "connected"
        : own.length
          ? "expired"
          : null;

  return (
    <section className="px-4 py-3.5 sm:px-5" aria-labelledby={`provider-${provider.id}`} data-testid={`provider-${provider.id}`} data-state={state ?? "available"}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap">
        <PluginTile provider={provider.id} name={provider.name} />
        <div className="min-w-0 flex-1">
          <h3 id={`provider-${provider.id}`} className="truncate text-[14.5px] font-medium">
            {provider.name}
          </h3>
          <p className="line-clamp-2 text-[13px] leading-snug text-muted-foreground sm:line-clamp-1">{t(`provider.${provider.id}.tagline`)}</p>
        </div>
        <div className="flex w-full shrink-0 flex-wrap items-center gap-2 pl-13 sm:w-auto sm:justify-end sm:pl-0">
          <StateBadge state={state} />
          {canConnect ? (
            direct ? (
              <Button asChild size="sm">
                <a href={connectHref(provider.id, "personal", [provider.apps[0].id])}>
                  <PlugIcon />
                  {t("connect")}
                </a>
              </Button>
            ) : (
              <Button size="sm" onClick={() => setConnecting(true)}>
                <PlugIcon />
                {t("connect")}
              </Button>
            )
          ) : mine && availability.ready && provider.apps.length > 1 ? (
            <Button size="sm" variant="outline" onClick={() => setConnecting(true)}>
              {t("editApps")}
            </Button>
          ) : null}
          {state === "disabled" && !canGovern ? (
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const result = await requestPluginAction({ provider: provider.id });
                  if (!result.ok) toast.error(tErrors(result.error));
                  else {
                    toast.success(t("request.sent", { name: provider.name }));
                    router.refresh();
                  }
                })
              }
            >
              <SendIcon />
              {t("request.ask")}
            </Button>
          ) : null}
          {provider.status !== "soon" ? (
            <Button size="sm" variant="ghost" onClick={() => setDetails(true)}>
              {others.length ? t("detailsWithOthers", { count: others.length }) : t("details")}
            </Button>
          ) : null}
          {canGovern && !coming ? (
            <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground sm:ml-1">
              {t("allowed")}
              <Switch
                checked={!availability.companyDisabled}
                disabled={pending}
                aria-label={t("allowFor", { name: provider.name })}
                onCheckedChange={(enabled) =>
                  start(async () => {
                    const result = await setProviderEnabledAction({ provider: provider.id, enabled });
                    if (!result.ok) toast.error(tErrors(result.error));
                    else router.refresh();
                  })
                }
              />
            </label>
          ) : null}
        </div>
      </div>

      {own.length > 0 ? (
        <ul className="mt-3 space-y-2 sm:pl-13" data-testid="connections">
          {own.map((c) => (
            <ConnectionRow key={c.id} connection={c} canGovern={canGovern} />
          ))}
        </ul>
      ) : null}

      {connecting ? <ConnectDialog provider={provider} canGovern={canGovern} initialApps={mine?.apps} defaultScope={mine && canGovern && !hasCompany ? "company" : "personal"} onClose={() => setConnecting(false)} /> : null}
      <DetailsDialog
        open={details}
        onOpenChange={setDetails}
        provider={provider}
        availability={availability}
        connections={connections}
        canGovern={canGovern}
        onConnect={
          canConnect
            ? () => {
                if (direct) {
                  window.location.assign(connectHref(provider.id, "personal", [provider.apps[0].id]));
                  return;
                }
                setDetails(false);
                setConnecting(true);
              }
            : null
        }
      />
    </section>
  );
}

/** In words; colour only for what is connected or needs the person. */
function StateBadge({ state }: { state: CardState }) {
  const t = useTranslations("integrations");
  if (state === "connected")
    return (
      <Badge variant="success">
        <CheckCircle2Icon />
        {t("state.connected")}
      </Badge>
    );
  if (state === "expired")
    return (
      <Badge variant="warning">
        <CircleAlertIcon />
        {t("state.expired")}
      </Badge>
    );
  if (state === "requested")
    return (
      <Badge variant="warning" data-testid="not-ready">
        <HourglassIcon />
        {t("state.requested")}
      </Badge>
    );
  return (
    <span className="text-xs text-muted-foreground" data-testid={state ? "not-ready" : undefined}>
      {t(`state.${state ?? "available"}`)}
    </span>
  );
}

/** For the Owner and "models" Admins: members' requests to allow a plugin, answered in one click. */
function RequestsPanel({ requests }: { requests: PluginRequestView[] }) {
  const t = useTranslations("integrations");
  const tErrors = useTranslations("errors");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const router = useRouter();
  const [pending, start] = useActionTransition();
  if (requests.length === 0) return null;
  const decide = (requestId: string, approve: boolean, name: string) =>
    start(async () => {
      const result = await decidePluginRequestAction({ requestId, approve });
      if (!result.ok) toast.error(tErrors(result.error));
      else {
        toast.success(approve ? t("request.approved", { name }) : t("request.declined"));
        router.refresh();
      }
    });
  return (
    <section className="motion-enter space-y-2" aria-labelledby="plugin-requests" data-testid="plugin-requests">
      <h2 id="plugin-requests" className="flex items-center gap-2 text-sm font-medium">
        <HourglassIcon className="size-4 text-warning" />
        {t("request.title")}
        <span className="rounded-full bg-warning-soft px-1.5 text-[11px] font-medium tabular-nums text-warning">{requests.length}</span>
      </h2>
      <ul className="divide-y overflow-hidden rounded-xl border bg-card">
        {requests.map((r) => {
          const name = isProviderId(r.provider) ? PROVIDERS[r.provider].name : r.provider;
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1 text-sm">
                {t("request.line", { who: r.requesterName ?? "?", name })}
                <span className="block text-xs text-muted-foreground">{format.relativeTime(new Date(Math.min(Date.parse(r.createdAt), now.getTime())), now)}</span>
              </span>
              <Button size="sm" disabled={pending} onClick={() => decide(r.id, true, name)}>
                {t("request.approve")}
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => decide(r.id, false, name)}>
                {t("request.decline")}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ConnectionRow({ connection: c, canGovern }: { connection: ConnectionView; canGovern: boolean }) {
  const t = useTranslations("integrations");
  const tErrors = useTranslations("errors");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const router = useRouter();
  const [revoking, setRevoking] = React.useState(false);
  const [pending, start] = useActionTransition();
  const mayManage = c.mine || canGovern;

  return (
    <li className="rounded-xl border bg-background/40 px-3 py-2.5">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium">
        <span className="min-w-0 truncate">{c.accountLabel ?? t("unknownAccount")}</span>
        {c.scope === "company" ? <Badge variant="outline">{t("scope.company")}</Badge> : null}
        {c.status !== "active" ? (
          <span className="flex items-center gap-1 text-xs font-normal text-warning">
            <CircleAlertIcon className="size-3.5" />
            {t("status.expired")}
          </span>
        ) : null}
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {c.mine ? t("connectedByYou") : t("connectedBy", { name: c.ownerName ?? "?" })} · {c.apps.map((a) => t(`app.${a}` as "app.gmail")).join(", ")}
        {" · "}
        {c.lastUsedAt ? t("lastSync", { when: format.relativeTime(new Date(Math.min(Date.parse(c.lastUsedAt), now.getTime())), now) }) : t("neverSynced")}
      </p>
      {mayManage ? (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {c.status !== "active" && c.mine ? (
            <Button asChild size="sm" variant="outline">
              <a href={connectHref(c.provider, c.scope, c.apps)}>{t("reconnect")}</a>
            </Button>
          ) : null}
          {c.mine ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const result = await checkConnectionAction({ connectionId: c.id });
                  if (!result.ok) toast.error(tErrors(result.error));
                  else if (result.data!.status === "active") toast.success(t("checkOk"));
                  else toast.error(t("checkExpired"));
                  router.refresh();
                })
              }
            >
              <RefreshCwIcon />
              {t("check")}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setRevoking(true)}>
            <UnplugIcon />
            {t("revoke")}
          </Button>
        </div>
      ) : null}
      <Dialog open={revoking} onOpenChange={setRevoking}>
        <DialogContent className="max-w-md" closeLabel={t("cancel")}>
          <DialogHeader>
            <DialogTitle>{t("revokeTitle")}</DialogTitle>
            <DialogDescription>{t("revokeBody", { account: c.accountLabel ?? t("unknownAccount") })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRevoking(false)}>
              {t("cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const result = await revokeConnectionAction({ connectionId: c.id });
                  if (!result.ok) toast.error(tErrors(result.error));
                  else toast.success(t("revoked"));
                  setRevoking(false);
                  router.refresh();
                })
              }
            >
              {t("revoke")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}

/** Everything about one plugin: what Cendr can do, its limits, every connection the person may see. */
function DetailsDialog({
  open,
  onOpenChange,
  provider,
  availability,
  connections,
  canGovern,
  onConnect,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider: ProviderDef;
  availability: ProviderAvailability;
  connections: ConnectionView[];
  canGovern: boolean;
  onConnect: (() => void) | null;
}) {
  const t = useTranslations("integrations");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] max-w-lg overflow-y-auto" closeLabel={t("close")}>
        <DialogHeader>
          <div className="flex items-center gap-3">
            <PluginTile provider={provider.id} />
            <div className="min-w-0">
              <DialogTitle>{provider.name}</DialogTitle>
              <DialogDescription>{t(`provider.${provider.id}.body`)}</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <div className="space-y-5" data-testid={`details-${provider.id}`}>
          <Permissions provider={provider} />
          <div className="space-y-1.5">
            <h3 className="text-xs font-medium text-muted-foreground">{t("canDo")}</h3>
            <ul className="space-y-1 text-[13px]">
              {provider.capabilities.map((c) => (
                <li key={c.id} className="flex items-start gap-2">
                  <Badge variant="outline" className="mt-px shrink-0 px-1.5 text-[10.5px]">
                    {c.kind === "read" ? t("read") : t("write")}
                  </Badge>
                  <span>
                    {t(`capability.${c.id.replace(".", "_")}` as "capability.gmail_search")}
                    <span className="text-muted-foreground"> · {c.uses.map((u) => t(`use.${u}`)).join(", ")}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-1.5">
            <h3 className="text-xs font-medium text-muted-foreground">{t("limits")}</h3>
            <p className="text-[13px] text-muted-foreground">{t(`provider.${provider.id}.limits`)}</p>
          </div>
          {connections.length ? (
            <div className="space-y-1.5">
              <h3 className="text-xs font-medium text-muted-foreground">{t("connectionsTitle", { count: connections.length })}</h3>
              <ul className="space-y-2">
                {connections.map((c) => (
                  <ConnectionRow key={c.id} connection={c} canGovern={canGovern} />
                ))}
              </ul>
            </div>
          ) : null}
          {!availability.ready ? (
            <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
              <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
              {t(`reason.${availability.reason ?? "not_configured"}`)}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("close")}
          </Button>
          {onConnect ? (
            <Button onClick={onConnect}>
              <PlugIcon />
              {t("connect")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Choose the apps (only their permissions are asked) and, for the Owner and Admins, who it is for. */
function ConnectDialog({
  provider,
  canGovern,
  initialApps,
  defaultScope,
  onClose,
}: {
  provider: ProviderDef;
  canGovern: boolean;
  initialApps?: string[];
  defaultScope: "personal" | "company";
  onClose: () => void;
}) {
  const t = useTranslations("integrations");
  const [apps, setApps] = React.useState<string[]>(provider.apps.length === 1 ? [provider.apps[0].id] : (initialApps ?? []));
  const [scope, setScope] = React.useState<"personal" | "company">(defaultScope);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg" closeLabel={t("cancel")}>
        <DialogHeader>
          <DialogTitle>{t("connectTitle", { name: provider.name })}</DialogTitle>
          <DialogDescription>{t("connectBody")}</DialogDescription>
        </DialogHeader>
        {provider.apps.length > 1 ? (
          <fieldset className="space-y-2">
            <legend className="mb-1 text-xs font-medium text-muted-foreground">{t("whichApps")}</legend>
            {provider.apps.map((a) => (
              <label key={a.id} className="flex items-start gap-3 rounded-lg border px-3 py-2.5">
                <Checkbox
                  checked={apps.includes(a.id)}
                  onCheckedChange={(v) => setApps((list) => (v === true ? [...list, a.id] : list.filter((x) => x !== a.id)))}
                  className="mt-0.5"
                />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">{t(`app.${a.id}` as "app.gmail")}</span>
                  <span className="block text-xs text-muted-foreground">{t(`access.${a.id}` as "access.gmail")}</span>
                </span>
              </label>
            ))}
          </fieldset>
        ) : (
          <p className="rounded-lg border px-3 py-2.5 text-xs text-muted-foreground">{t(`access.${provider.apps[0].id}` as "access.gmail")}</p>
        )}
        {canGovern ? (
          <fieldset className="space-y-2">
            <legend className="mb-1 text-xs font-medium text-muted-foreground">{t("forWhom")}</legend>
            {(["personal", "company"] as const).map((s) => (
              <label key={s} className="flex items-start gap-3 rounded-lg border px-3 py-2.5">
                <input type="radio" name="scope" checked={scope === s} onChange={() => setScope(s)} className="mt-1 accent-current" />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">{t(`scope.${s}`)}</span>
                  <span className="block text-xs text-muted-foreground">{t(`scopeBody.${s}`)}</span>
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <ShieldCheckIcon className="mt-0.5 size-3.5 shrink-0" />
          {t("connectSafety", { name: provider.name })}
        </p>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("cancel")}
          </Button>
          {apps.length > 0 ? (
            <Button asChild>
              <a href={connectHref(provider.id, scope, apps)}>{t("continueTo", { name: provider.name })}</a>
            </Button>
          ) : (
            <Button disabled>{t("continueTo", { name: provider.name })}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Back from the provider: a toast says it worked (or what went wrong, kept on the page until the person
 * moves on), and the address loses its "?connected=" so a reload does not say it again.
 */
export function ConnectResult({ connected, error }: { connected: string | null; error: string | null }) {
  const t = useTranslations("integrations");
  React.useEffect(() => {
    if (connected) toast.success(t("connectedBanner", { name: connected }), { id: "integration-connected" });
    if (connected || error) window.history.replaceState(null, "", window.location.pathname);
  }, [connected, error, t]);
  if (!error) return null;
  return (
    <p role="alert" className="flex items-center gap-2 rounded-xl border bg-warning-soft px-4 py-3 text-sm">
      <CircleAlertIcon className="size-4 shrink-0 text-warning" />
      {t(`callbackError.${error}` as "callbackError.state")}
    </p>
  );
}

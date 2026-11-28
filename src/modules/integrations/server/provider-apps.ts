import "server-only";
import { platformAdminOrNull } from "@/lib/auth/guards";
import { oauthRedirectUri, serverEnv } from "@/lib/env";
import type { ProviderId } from "../providers";
import { appUrlIssue, CONFIGURABLE_PROVIDERS, declaredScopes, PROVIDER_SETUP, type ProviderSetup } from "../setup";
import { oauthClients, type ClientSource } from "./clients";
import { integrationsConfigured } from "./crypto";
import { readProviderAppClients, readProviderAppsMeta } from "./store";

/**
 * Our console → Plugins: how each provider is set up, for our team only (platform admins, two-step
 * sign-in passed). It never carries a secret: for an app entered in our console, the client id and the
 * date its secret was saved; for one read from the environment, only that it is there.
 */
export type ProviderSetupView = {
  id: ProviderId;
  name: string;
  setup: ProviderSetup;
  redirectUri: string;
  scopes: string[];
  /** Where Cendr currently takes this provider's app from (null: nowhere, it cannot be connected). */
  source: ClientSource | null;
  /** Our console's entry, if any. */
  saved: { clientId: string; secretSavedAt: string; checkedAt: string | null; checkResult: string | null; unreadable: boolean } | null;
};

export type PluginsSetup = {
  keyConfigured: boolean;
  appUrl: string;
  appUrlIssue: ReturnType<typeof appUrlIssue>;
  /** False on a database without the Plugins migration (a preview): the page says so. */
  tableReady: boolean;
  providers: ProviderSetupView[];
};

export async function pluginsSetupOverview(): Promise<PluginsSetup | null> {
  if (!(await platformAdminOrNull())) return null;
  const appUrl = serverEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  let tableReady = true;
  const [meta, opened, clients] = await Promise.all([
    readProviderAppsMeta().catch(() => {
      tableReady = false;
      return [];
    }),
    readProviderAppClients().catch(() => []),
    oauthClients(),
  ]);
  const readable = new Set(opened.map((o) => o.provider));
  return {
    keyConfigured: integrationsConfigured(),
    appUrl,
    appUrlIssue: appUrlIssue(appUrl),
    tableReady,
    providers: CONFIGURABLE_PROVIDERS.map((p) => {
      const row = meta.find((m) => m.provider === p.id);
      return {
        id: p.id,
        name: p.name,
        setup: PROVIDER_SETUP[p.id]!,
        redirectUri: oauthRedirectUri(p.id),
        scopes: declaredScopes(p),
        source: clients.get(p.id)?.source ?? null,
        saved: row ? { clientId: row.clientId, secretSavedAt: row.secretUpdatedAt, checkedAt: row.checkedAt, checkResult: row.checkResult, unreadable: !readable.has(p.id) } : null,
      };
    }),
  };
}

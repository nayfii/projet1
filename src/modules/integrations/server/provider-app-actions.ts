"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { platformAdminOrNull } from "@/lib/auth/guards";
import { oauthRedirectUri, serverEnv } from "@/lib/env";
import { logEvent } from "@/lib/log";
import { PROVIDERS, type ProviderId } from "../providers";
import { appUrlIssue, cleanClientId, cleanClientSecret, CONFIGURABLE_PROVIDERS } from "../setup";
import { oauthClientFor, type ClientSource } from "./clients";
import { integrationsConfigured, IntegrationsUnavailableError } from "./crypto";
import { probeClient, type ProbeResult } from "./oauth";
import { deleteProviderApp, logPlatformIntegration, writeProviderApp, writeProviderAppCheck } from "./store";

/**
 * Our console → Plugins (platform admins only, two-step sign-in passed): our team enters, checks and
 * removes the app Cendr uses with each provider. The secret is sealed on our server and never returned;
 * every change goes to our platform activity log with the provider and what changed, never a value.
 */
export type PluginActionError = "forbidden" | "validation" | "no_key" | "secret_required" | "not_found" | "unknown";
export type PluginActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: PluginActionError };

export type PluginCheck = {
  source: ClientSource | null;
  keyConfigured: boolean;
  appUrlIssue: ReturnType<typeof appUrlIssue>;
  /** The provider's token endpoint, asked without anyone's account (null: nothing to ask it with). */
  endpoint: ProbeResult | null;
};

const IDS = CONFIGURABLE_PROVIDERS.map((p) => p.id) as [ProviderId, ...ProviderId[]];
const providerSchema = z.enum(IDS);

function refresh() {
  revalidatePath("/platform/plugins");
  revalidatePath("/integrations");
}

export async function saveProviderAppAction(input: { provider: string; clientId: string; clientSecret?: string }): Promise<PluginActionResult> {
  const admin = await platformAdminOrNull();
  if (!admin) return { ok: false, error: "forbidden" };
  const provider = providerSchema.safeParse(input?.provider);
  const clientId = typeof input?.clientId === "string" ? cleanClientId(input.clientId) : null;
  const rawSecret = typeof input?.clientSecret === "string" ? input.clientSecret : "";
  const clientSecret = rawSecret.trim() ? cleanClientSecret(rawSecret) : null;
  if (!provider.success || !clientId || (rawSecret.trim() && !clientSecret)) return { ok: false, error: "validation" };
  if (!integrationsConfigured()) return { ok: false, error: "no_key" };
  try {
    const { created, clientIdChanged } = await writeProviderApp({ provider: provider.data, clientId, clientSecret, actorId: admin.user.id });
    await logPlatformIntegration(admin.user.id, "integration_app.saved", provider.data, { created, client_id_changed: clientIdChanged, secret_changed: clientSecret !== null });
  } catch (error) {
    if (error instanceof IntegrationsUnavailableError) return { ok: false, error: "no_key" };
    if (error instanceof Error && error.message === "secret_required") return { ok: false, error: "secret_required" };
    logEvent("error", "integration_app.save_failed", { provider: provider.data });
    return { ok: false, error: "unknown" };
  }
  refresh();
  return { ok: true };
}

/** Removes our console's entry: the environment's app, if any, is used again; otherwise the provider closes. */
export async function removeProviderAppAction(input: { provider: string }): Promise<PluginActionResult> {
  const admin = await platformAdminOrNull();
  if (!admin) return { ok: false, error: "forbidden" };
  const provider = providerSchema.safeParse(input?.provider);
  if (!provider.success) return { ok: false, error: "validation" };
  try {
    if (!(await deleteProviderApp(provider.data))) return { ok: false, error: "not_found" };
    await logPlatformIntegration(admin.user.id, "integration_app.removed", provider.data, {});
  } catch {
    logEvent("error", "integration_app.remove_failed", { provider: provider.data });
    return { ok: false, error: "unknown" };
  }
  refresh();
  return { ok: true };
}

/**
 * "Vérifier": what can be checked without anyone's account. The app is complete (from our console or
 * the environment), the encryption key is set, the app's address suits the providers, and the provider's
 * token endpoint answers without refusing our app (oauth.ts, `probeClient`). The rest (the consent
 * screen, the permissions) is confirmed when a person first connects.
 */
export async function checkProviderAppAction(input: { provider: string }): Promise<PluginActionResult<PluginCheck>> {
  if (!(await platformAdminOrNull())) return { ok: false, error: "forbidden" };
  const provider = providerSchema.safeParse(input?.provider);
  if (!provider.success) return { ok: false, error: "validation" };
  const client = await oauthClientFor(provider.data);
  const endpoint = client ? await probeClient(PROVIDERS[provider.data], client, oauthRedirectUri(provider.data)) : null;
  if (client?.source === "console" && endpoint) await writeProviderAppCheck(provider.data, endpoint);
  logEvent(endpoint === "ok" ? "info" : "warn", "integration_app.checked", { provider: provider.data, outcome: endpoint ?? "not_configured" });
  refresh();
  return {
    ok: true,
    data: { source: client?.source ?? null, keyConfigured: integrationsConfigured(), appUrlIssue: appUrlIssue(serverEnv().NEXT_PUBLIC_APP_URL), endpoint },
  };
}

import "server-only";
import { logEvent } from "@/lib/log";
import { simulatedIntegrationsEnabled } from "@/lib/env";
import type { MemberContext } from "@/lib/auth/guards";
import { hasScope } from "@/lib/auth/context";
import { capability, isProviderId, PROVIDERS, scopesFor, type ProviderDef, type ProviderId } from "../providers";
import { oauthClientFor, oauthClients } from "./clients";
import { integrationsConfigured } from "./crypto";
import { caller, EXECUTORS, ProviderCallError } from "./executors";
import { fetchWithTimeout, isTimeout, TOKEN_TIMEOUT_MS } from "./http";
import { OAuthError, refreshTokens, type OAuthClient } from "./oauth";
import { claimRefresh, companyBeingDeleted, loadConnection, loadTokens, logIntegration, markUsed, readDisabledProviders, releaseRefresh, saveTokens, setStatus, type ConnectionRow } from "./store";

/**
 * Who may connect, see and use what, and the one door every use goes through (`runCapability`):
 * the connection belongs to the person's company, is theirs (personal) or the company's, is active,
 * its provider is allowed by the company, and the capability's app was granted. Tokens are refreshed
 * here, one refresh at a time (`refreshOnce`); only a refusal by the provider marks the connection
 * "expired" (reconnect) — a timeout or a refresh still running elsewhere never does.
 */

/** Owner, or an Admin with the "models" scope (AI and tools settings): company connections and governance. */
export function canGovernIntegrations(ctx: MemberContext): boolean {
  return ctx.active.role === "owner" || hasScope(ctx.active, "models");
}

export type ProviderAvailability = {
  id: ProviderId;
  ready: boolean;
  reason: "soon" | "not_configured" | "no_key" | "disabled" | "deleting" | null;
  /** The company's own choice, whatever our setup (the Owner's switch shows it). */
  companyDisabled: boolean;
};

/**
 * Whether each provider can be connected here: built, set up by our team (in our console's Plugins, or
 * the environment as a fallback), allowed by the company, the company not being deleted (Mission 07 part 2).
 */
export async function providerAvailability(companyId: string): Promise<ProviderAvailability[]> {
  const [disabledList, clients, deleting] = await Promise.all([readDisabledProviders(companyId), oauthClients(), companyBeingDeleted(companyId)]);
  const disabled = new Set(disabledList);
  const keyReady = integrationsConfigured();
  return Object.values(PROVIDERS).map((p) => {
    // The simulated provider of the automated tests is "soon" everywhere but in test mode (never listed then).
    const built = p.status === "available" || (p.status === "test" && simulatedIntegrationsEnabled());
    // A company being deleted: every app stopped, whatever its setup (the first thing the Plugins page says).
    const reason = !built ? "soon" : deleting ? "deleting" : !clients.get(p.id) ? "not_configured" : !keyReady ? "no_key" : disabled.has(p.id) ? "disabled" : null;
    return { id: p.id, ready: reason === null, reason, companyDisabled: disabled.has(p.id) };
  });
}

/** May this person use this connection? (Read with our server's rights; the rules are checked here.) */
export async function usableConnection(ctx: MemberContext, connectionId: string): Promise<{ row: ConnectionRow; provider: ProviderDef } | null> {
  const row = await loadConnection(connectionId);
  if (!row || row.company_id !== ctx.active.companyId || !isProviderId(row.provider)) return null;
  if (row.scope === "personal" && row.owner_id !== ctx.user.id) return null;
  const availability = (await providerAvailability(ctx.active.companyId)).find((a) => a.id === row.provider);
  if (!availability?.ready) return null;
  return { row, provider: PROVIDERS[row.provider] };
}

export type RunError = "not_found" | "inactive" | "not_granted" | "expired" | "forbidden" | "rate_limited" | "provider_error" | "unsupported_file" | "validation";

/** Runs one capability with a connection. Write actions are logged (ids only); errors come back as codes. */
export async function runCapability(ctx: MemberContext, connectionId: string, capabilityId: string, input: unknown): Promise<{ ok: true; data: unknown } | { ok: false; error: RunError }> {
  const found = await usableConnection(ctx, connectionId);
  if (!found) return { ok: false, error: "not_found" };
  const { row, provider } = found;
  if (row.status === "revoked") return { ok: false, error: "not_found" };
  if (row.status === "expired") return { ok: false, error: "expired" };
  const cap = capability(provider, capabilityId);
  if (!cap || !row.apps.includes(cap.app)) return { ok: false, error: "not_granted" };
  const client = await oauthClientFor(provider.id);
  const executor = EXECUTORS[provider.id]?.run[capabilityId];
  if (!client || !executor) return { ok: false, error: "inactive" };

  let tokens = await loadTokens(row.id);
  if (!tokens) return { ok: false, error: "expired" };
  const refresh = async () => {
    tokens = await refreshOnce(row, provider, client, tokens!);
  };
  const started = performance.now();
  const done = (outcome: string) =>
    logEvent(outcome === "ok" ? "info" : "warn", "integration.call", { provider: provider.id, capability: cap.id, kind: cap.kind, outcome, ms: performance.now() - started });
  try {
    if (tokens.expiresAt && Date.parse(tokens.expiresAt) - Date.now() < 60_000) await refresh();
    const run = () => executor(caller(EXECUTORS[provider.id].base, tokens!.accessToken, EXECUTORS[provider.id].headers), input);
    let data: unknown;
    try {
      data = await run();
    } catch (error) {
      if (!(error instanceof ProviderCallError && error.code === "unauthorized" && tokens.refreshToken)) throw error;
      await refresh();
      data = await run();
    }
    await markUsed(row.id);
    if (cap.kind === "write") await logIntegration(ctx.active.companyId, ctx.user.id, "integration.used", row.id, { provider: provider.id, capability: cap.id });
    done("ok");
    return { ok: true, data };
  } catch (error) {
    if (error instanceof OAuthError || (error instanceof ProviderCallError && error.code === "unauthorized")) {
      await setStatus(row.id, "expired", "token_refused");
      done("expired");
      return { ok: false, error: "expired" };
    }
    if (error instanceof ProviderCallError) {
      done(error.code);
      if (cap.kind === "write") await logIntegration(ctx.active.companyId, ctx.user.id, "integration.failed", row.id, { provider: provider.id, capability: cap.id, error: error.code });
      return { ok: false, error: error.code === "unauthorized" ? "expired" : error.code === "not_found" ? "not_found" : error.code };
    }
    if (error instanceof Error && error.name === "ZodError") return { ok: false, error: "validation" };
    // Too slow (our limit) or a refresh still running elsewhere: a passing failure, the connection stays as is.
    done(isTimeout(error) ? "timeout" : error instanceof RefreshBusy ? "refresh_busy" : "provider_error");
    return { ok: false, error: "provider_error" };
  }
}

type Tokens = NonNullable<Awaited<ReturnType<typeof loadTokens>>>;

/** A refresh held by another request did not finish in time (it may still succeed): try again later. */
class RefreshBusy extends Error {
  constructor() {
    super("refresh_busy");
  }
}

/** Longer than a token request may take (TOKEN_TIMEOUT_MS), so a lease is not lost mid-refresh. */
const REFRESH_LEASE_SECONDS = 30;
/** How long a request waits for someone else's refresh before giving up (a passing error, not "expired"). */
const REFRESH_WAIT_MS = TOKEN_TIMEOUT_MS + 5_000;
const REFRESH_POLL_MS = 150;

/**
 * Renews a connection's tokens once, however many requests need it at the same moment (risk R8).
 * Providers that rotate refresh tokens (Microsoft, Notion, Canva) accept each one only once: two
 * simultaneous refreshes made the second fail and wrongly marked a working connection "expired". The
 * request holding the lease (`integration_claim_refresh`) asks the provider and saves the new tokens
 * (which ends the lease); the others wait and reuse them. Tokens already renewed since `used` was read
 * are reused without asking the provider at all.
 */
export async function refreshOnce(row: ConnectionRow, provider: ProviderDef, client: OAuthClient, used: Tokens): Promise<Tokens> {
  const deadline = Date.now() + REFRESH_WAIT_MS;
  for (;;) {
    const current = await loadTokens(row.id);
    if (!current) throw new OAuthError("refresh_failed");
    if (current.accessToken !== used.accessToken) return current;
    if (await claimRefresh(row.id, REFRESH_LEASE_SECONDS)) {
      try {
        // Read again under the lease: a refresh saved between the read above and the claim is reused.
        const fresh = await loadTokens(row.id);
        if (!fresh) throw new OAuthError("refresh_failed");
        if (fresh.accessToken !== used.accessToken) {
          await releaseRefresh(row.id);
          return fresh;
        }
        if (!fresh.refreshToken) throw new OAuthError("refresh_failed");
        const next = await refreshTokens(provider, client, fresh.refreshToken, scopesFor(provider, row.apps));
        await saveTokens(row.id, next);
        return { accessToken: next.accessToken, refreshToken: next.refreshToken, expiresAt: next.expiresAt };
      } catch (error) {
        await releaseRefresh(row.id).catch(() => undefined);
        throw error;
      }
    }
    if (Date.now() >= deadline) throw new RefreshBusy();
    await new Promise((resolve) => setTimeout(resolve, REFRESH_POLL_MS));
  }
}

const PING: Partial<Record<ProviderId, string>> = {
  google: "https://openidconnect.googleapis.com/v1/userinfo",
  microsoft: "https://graph.microsoft.com/v1.0/me?$select=id",
  slack: "https://slack.com/api/auth.test",
  notion: "https://api.notion.com/v1/users/me",
  canva: "https://api.canva.com/rest/v1/users/me",
};

/**
 * "Vérifier": the token still works (refreshed if possible, one refresh at a time); a refusal marks the
 * connection expired. A provider that cannot be reached in time ("unreachable") leaves it as it was.
 */
export async function checkConnection(ctx: MemberContext, connectionId: string): Promise<"active" | "expired" | "not_found" | "unreachable"> {
  const found = await usableConnection(ctx, connectionId);
  if (!found || found.row.status === "revoked") return "not_found";
  const { row, provider } = found;
  const client = await oauthClientFor(provider.id);
  const tokens = await loadTokens(row.id);
  if (!client || !tokens) return "not_found";
  try {
    const access = tokens.refreshToken ? (await refreshOnce(row, provider, client, tokens)).accessToken : tokens.accessToken;
    const url = PING[provider.id];
    if (url) {
      const res = await fetchWithTimeout(url, { headers: { Authorization: `Bearer ${access}`, ...(EXECUTORS[provider.id]?.headers ?? {}) }, cache: "no-store" }, TOKEN_TIMEOUT_MS);
      const body = provider.id === "slack" ? ((await res.json().catch(() => ({}))) as { ok?: boolean }) : null;
      if (!res.ok || body?.ok === false) throw new OAuthError("refresh_failed");
    }
    await setStatus(row.id, "active");
    return "active";
  } catch (error) {
    // Only the provider's refusal means "reconnect"; a timeout, a network failure or a refresh still
    // running elsewhere leaves the connection as it was.
    if (!(error instanceof OAuthError)) return "unreachable";
    await setStatus(row.id, "expired", "token_refused");
    return "expired";
  }
}

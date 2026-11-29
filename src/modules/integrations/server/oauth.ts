import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { ProviderDef, ProviderId } from "../providers";
import { fetchWithTimeout, TOKEN_TIMEOUT_MS } from "./http";
import { simulatedExchange, simulatedRefresh } from "./simulated";

/**
 * OAuth 2.0 with each provider's official endpoints: the authorize address (with PKCE where the
 * provider supports it), the code exchange, the refresh, the revocation and the connected account.
 * No provider SDK: plain HTTPS, so every request is visible here and testable.
 */

export type OAuthClient = { clientId: string; clientSecret: string };

export type TokenSet = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  grantedScopes: string[];
  account: { id: string | null; label: string | null };
};

export class OAuthError extends Error {
  constructor(readonly code: "exchange_failed" | "refresh_failed" | "account_failed" | "invalid_grant") {
    super(code);
  }
}

const base64url = (b: Buffer) => b.toString("base64url");

export function newState(): string {
  return base64url(randomBytes(32));
}

export function newCodeVerifier(): string {
  return base64url(randomBytes(48));
}

export function codeChallenge(verifier: string): string {
  return base64url(createHash("sha256").update(verifier).digest());
}

/** Where the person is sent to allow access. */
export function authorizeUrl(provider: ProviderDef, client: OAuthClient, input: { redirectUri: string; state: string; scopes: string[]; codeVerifier: string }): string {
  const oauth = provider.oauth!;
  const url = new URL(oauth.authorizeUrl);
  url.searchParams.set("client_id", client.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", input.state);
  if (oauth.scopeParam && input.scopes.length) url.searchParams.set(oauth.scopeParam, input.scopes.join(oauth.scopeSeparator));
  if (oauth.pkce) {
    url.searchParams.set("code_challenge", codeChallenge(input.codeVerifier));
    url.searchParams.set("code_challenge_method", "S256");
  }
  for (const [k, v] of Object.entries(oauth.extraParams ?? {})) url.searchParams.set(k, v);
  return url.toString();
}

/** The token endpoint request, built the provider's own way (shared by the exchange, the refresh and the setup check). */
function tokenRequestInit(provider: ProviderDef, client: OAuthClient, params: Record<string, string>): { url: string; init: RequestInit } {
  const oauth = provider.oauth!;
  const headers: Record<string, string> = { Accept: "application/json" };
  const body: Record<string, string> = { ...params };
  if (oauth.clientAuth === "basic") {
    headers.Authorization = `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString("base64")}`;
  } else {
    body.client_id = client.clientId;
    body.client_secret = client.clientSecret;
  }
  let payload: string;
  if (oauth.tokenBody === "json") {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  } else {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    payload = new URLSearchParams(body).toString();
  }
  return { url: oauth.tokenUrl, init: { method: "POST", headers, body: payload, cache: "no-store" } };
}

async function tokenRequest(provider: ProviderDef, client: OAuthClient, params: Record<string, string>): Promise<Record<string, unknown>> {
  const { url, init } = tokenRequestInit(provider, client, params);
  const res = await fetchWithTimeout(url, init, TOKEN_TIMEOUT_MS);
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  // Slack answers 200 with ok:false; the others use HTTP errors.
  if (!res.ok || json.ok === false || typeof json.access_token !== "string") {
    if (json.error === "invalid_grant") throw new OAuthError("invalid_grant");
    throw new OAuthError(params.grant_type === "refresh_token" ? "refresh_failed" : "exchange_failed");
  }
  return json;
}

function readTokens(provider: ProviderDef, json: Record<string, unknown>, previousRefresh: string | null, requested: string[]): Omit<TokenSet, "account"> {
  const expiresIn = typeof json.expires_in === "number" ? json.expires_in : Number(json.expires_in) || null;
  const scope = typeof json.scope === "string" ? json.scope : "";
  const granted = scope ? scope.split(/[ ,]+/).filter(Boolean) : requested;
  return {
    accessToken: json.access_token as string,
    // Some providers send a new refresh token on each refresh (Canva, Notion: single use); others keep the old one.
    refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : previousRefresh,
    expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null,
    grantedScopes: provider.id === "notion" ? [] : granted,
  };
}

/** The connected account, to show which mailbox or workspace a connection is. */
async function accountOf(provider: ProviderId, accessToken: string, json: Record<string, unknown>): Promise<TokenSet["account"]> {
  const get = async (url: string) => {
    const res = await fetchWithTimeout(url, { headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" }, cache: "no-store" }, TOKEN_TIMEOUT_MS);
    if (!res.ok) throw new OAuthError("account_failed");
    return (await res.json()) as Record<string, unknown>;
  };
  const str = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 200) : null);
  switch (provider) {
    case "google": {
      const me = await get("https://openidconnect.googleapis.com/v1/userinfo");
      return { id: str(me.sub), label: str(me.email) };
    }
    case "microsoft": {
      const me = await get("https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName");
      return { id: str(me.id), label: str(me.mail) ?? str(me.userPrincipalName) };
    }
    case "slack": {
      const team = (json.team ?? {}) as Record<string, unknown>;
      return { id: str(team.id), label: str(team.name) };
    }
    case "notion":
      return { id: str(json.workspace_id), label: str(json.workspace_name) };
    case "canva": {
      const profile = await get("https://api.canva.com/rest/v1/users/me/profile");
      const me = await get("https://api.canva.com/rest/v1/users/me");
      const teamUser = (me.team_user ?? {}) as Record<string, unknown>;
      return { id: str(teamUser.user_id), label: str((profile.profile as Record<string, unknown> | undefined)?.display_name) };
    }
    default:
      return { id: null, label: null };
  }
}

/** The code the provider sent back, exchanged for tokens; then who the account is. */
export async function exchangeCode(provider: ProviderDef, client: OAuthClient, input: { code: string; redirectUri: string; codeVerifier: string; scopes: string[] }): Promise<TokenSet> {
  // Test mode only: the simulated provider answers on our server (it refuses outside test mode).
  if (provider.id === "simulated") {
    try {
      return simulatedExchange(input.code, input.scopes);
    } catch {
      throw new OAuthError("exchange_failed");
    }
  }
  const params: Record<string, string> = { grant_type: "authorization_code", code: input.code, redirect_uri: input.redirectUri };
  if (provider.oauth!.pkce) params.code_verifier = input.codeVerifier;
  const json = await tokenRequest(provider, client, params);
  const tokens = readTokens(provider, json, null, input.scopes);
  return { ...tokens, account: await accountOf(provider.id, tokens.accessToken, json) };
}

export async function refreshTokens(provider: ProviderDef, client: OAuthClient, refreshToken: string, scopes: string[]): Promise<Omit<TokenSet, "account">> {
  if (provider.id === "simulated") {
    const next = await simulatedRefresh(refreshToken, scopes).catch(() => "invalid_grant" as const);
    if (next === "invalid_grant") throw new OAuthError("invalid_grant");
    return next;
  }
  const json = await tokenRequest(provider, client, { grant_type: "refresh_token", refresh_token: refreshToken });
  return readTokens(provider, json, refreshToken, scopes);
}

/**
 * Asks the provider to cancel the tokens, where it offers that. Microsoft has no per-app revocation
 * endpoint: the tokens are deleted on our side and the person can remove the app from their account.
 */
export async function revokeTokens(provider: ProviderDef, client: OAuthClient, tokens: { accessToken: string; refreshToken: string | null }): Promise<boolean> {
  if (provider.id === "simulated") return true;
  const url = provider.oauth?.revokeUrl;
  if (!url) return false;
  const token = tokens.refreshToken ?? tokens.accessToken;
  try {
    let res: Response;
    switch (provider.id) {
      case "google":
        res = await fetchWithTimeout(`${url}?token=${encodeURIComponent(token)}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } }, TOKEN_TIMEOUT_MS);
        break;
      case "slack":
        res = await fetchWithTimeout(url, { method: "POST", headers: { Authorization: `Bearer ${tokens.accessToken}` } }, TOKEN_TIMEOUT_MS);
        break;
      case "notion":
        res = await fetchWithTimeout(
          url,
          {
            method: "POST",
            headers: { Authorization: `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString("base64")}`, "Content-Type": "application/json", "Notion-Version": "2022-06-28" },
            body: JSON.stringify({ token: tokens.accessToken }),
          },
          TOKEN_TIMEOUT_MS,
        );
        break;
      case "canva":
        res = await fetchWithTimeout(
          url,
          {
            method: "POST",
            headers: { Authorization: `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ token }).toString(),
          },
          TOKEN_TIMEOUT_MS,
        );
        break;
      default:
        return false;
    }
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * What our console's "Vérifier" can learn without anyone's account: the provider's token endpoint is
 * sent a made-up authorization code with our app's real credentials, exactly as a real exchange would be.
 * A provider that knows the app refuses the code ("invalid_grant", Slack's "invalid_code"); one that does
 * not know it, or not that secret, refuses the client. Nothing is stored, and the answer is reduced to a code.
 */
export type ProbeResult = "ok" | "client_refused" | "redirect_refused" | "unreachable" | "unexpected";

const CLIENT_REFUSED = new Set(["invalid_client", "unauthorized_client", "invalid_client_id", "bad_client_secret", "invalid_client_secret"]);
const REDIRECT_REFUSED = new Set(["redirect_uri_mismatch", "bad_redirect_uri", "invalid_redirect_uri"]);
const CODE_REFUSED = new Set(["invalid_grant", "invalid_code", "code_already_used", "code_expired"]);

/** Reads a token endpoint's answer to the setup check (HTTP status and the provider's error code only). */
export function classifyProbe(status: number, json: unknown): ProbeResult {
  if (status >= 500 || status === 0) return "unreachable";
  const error = json && typeof json === "object" ? (json as Record<string, unknown>).error : undefined;
  const code = typeof error === "string" ? error.toLowerCase() : "";
  if (CLIENT_REFUSED.has(code)) return "client_refused";
  if (REDIRECT_REFUSED.has(code)) return "redirect_refused";
  if (CODE_REFUSED.has(code)) return "ok";
  // Without a code, an HTTP 401 means the client's credentials were refused.
  if (!code && status === 401) return "client_refused";
  return "unexpected";
}

export async function probeClient(provider: ProviderDef, client: OAuthClient, redirectUri: string, timeoutMs = 8000): Promise<ProbeResult> {
  if (!provider.oauth) return "unexpected";
  const params: Record<string, string> = { grant_type: "authorization_code", code: `cendr-setup-check-${newState()}`, redirect_uri: redirectUri };
  if (provider.oauth.pkce) params.code_verifier = newCodeVerifier();
  const { url, init } = tokenRequestInit(provider, client, params);
  try {
    const res = await fetchWithTimeout(url, init, timeoutMs);
    return classifyProbe(res.status, await res.json().catch(() => null));
  } catch {
    return "unreachable";
  }
}

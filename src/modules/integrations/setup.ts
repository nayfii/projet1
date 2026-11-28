import { PROVIDER_LIST, scopesFor, type ProviderDef, type ProviderId } from "./providers";

/**
 * What our team needs to register Cendr with each provider (our console → Plugins, docs/INTEGRATIONS.md):
 * the provider's developer portal, how many plain-language steps the console shows
 * (`platformPlugins.steps.<provider>.s1…`), and the permissions to declare there. No secret here.
 */
export type ProviderSetup = { portalUrl: string; steps: number; scopesLabel: "scopes" | "botScopes" | "none" };

export const PROVIDER_SETUP: Partial<Record<ProviderId, ProviderSetup>> = {
  google: { portalUrl: "https://console.cloud.google.com/apis/credentials", steps: 6, scopesLabel: "scopes" },
  microsoft: { portalUrl: "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade", steps: 6, scopesLabel: "scopes" },
  slack: { portalUrl: "https://api.slack.com/apps", steps: 5, scopesLabel: "botScopes" },
  notion: { portalUrl: "https://www.notion.so/profile/integrations", steps: 5, scopesLabel: "none" },
  canva: { portalUrl: "https://www.canva.com/developers/integrations", steps: 5, scopesLabel: "scopes" },
};

/** The providers our team can set up (built, with OAuth), in the catalogue's order. */
export const CONFIGURABLE_PROVIDERS: ProviderDef[] = PROVIDER_LIST.filter((p) => p.status === "available" && p.oauth && PROVIDER_SETUP[p.id]);

/** Every permission Cendr may ask a provider for (all apps together): what to declare when registering. */
export function declaredScopes(provider: ProviderDef): string[] {
  return scopesFor(provider, provider.apps.map((a) => a.id));
}

/**
 * Whether the providers will accept our app's address in their redirect URLs: https, or a local address
 * while developing. A missing or local address in production would send people to the wrong place.
 */
export function appUrlIssue(appUrl: string): "invalid" | "local" | "not_https" | null {
  let url: URL;
  try {
    url = new URL(appUrl);
  } catch {
    return "invalid";
  }
  if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return "local";
  if (url.protocol !== "https:") return "not_https";
  return null;
}

/** A client id as the providers issue them: printable, no spaces, at most 300 characters. */
export function cleanClientId(value: string): string | null {
  const v = value.trim();
  return v.length >= 1 && v.length <= 300 && /^[\x21-\x7e]+$/.test(v) ? v : null;
}

/** A client secret as pasted: surrounding spaces dropped, printable, at most 2,000 characters. */
export function cleanClientSecret(value: string): string | null {
  const v = value.trim();
  return v.length >= 1 && v.length <= 2000 && /^[\x21-\x7e]+$/.test(v) ? v : null;
}

import "server-only";
import { oauthClient as envClient } from "@/lib/env";
import { isProviderId, PROVIDERS, type ProviderId } from "../providers";
import type { OAuthClient } from "./oauth";
import { simulatedClient } from "./simulated";
import { readProviderAppClients } from "./store";

/**
 * Which OAuth app Cendr uses with each provider: the one our team entered in our console (Plugins)
 * first, else the environment variables (`<PROVIDER>_OAUTH_CLIENT_ID` / `_SECRET`, the former way).
 * Read on our server for each request (a small table), so a change in our console applies at once.
 */
export type ClientSource = "console" | "env";
export type ResolvedClient = OAuthClient & { source: ClientSource };

/** The precedence rule, on its own: our console's app, then the environment's, else none. */
export function pickClient(saved: OAuthClient | null | undefined, env: OAuthClient | null | undefined): ResolvedClient | null {
  if (saved?.clientId && saved.clientSecret) return { clientId: saved.clientId, clientSecret: saved.clientSecret, source: "console" };
  if (env?.clientId && env.clientSecret) return { clientId: env.clientId, clientSecret: env.clientSecret, source: "env" };
  return null;
}

/** Every provider's app as Cendr will use it (null: not set up). One database read for all of them. */
export async function oauthClients(): Promise<Map<ProviderId, ResolvedClient | null>> {
  // A database without the migration (a preview) or not answering: the environment still works.
  const saved = await readProviderAppClients().catch(() => []);
  const byProvider = new Map(saved.filter((s) => isProviderId(s.provider)).map((s) => [s.provider as ProviderId, s]));
  return new Map(
    Object.values(PROVIDERS).map((p) => {
      // The simulated provider of the automated tests has its own client, and only in test mode.
      if (p.status === "test") {
        const sim = simulatedClient();
        return [p.id, sim ? { ...sim, source: "env" as const } : null] as const;
      }
      return [p.id, p.oauth && p.status === "available" ? pickClient(byProvider.get(p.id), p.env ? envClient(p.env) : null) : null] as const;
    }),
  );
}

export async function oauthClientFor(provider: ProviderId): Promise<ResolvedClient | null> {
  return (await oauthClients()).get(provider) ?? null;
}

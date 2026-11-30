import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ProviderId } from "../providers";
import type { TokenSet } from "./oauth";
import { openClientSecret, openToken, sealClientSecret, sealToken } from "./crypto";

/**
 * The only place that touches OAuth states, tokens and our team's provider apps (service role: no
 * signed-in person can read those tables). Callers check permissions first (server/access.ts,
 * server/provider-apps.ts). Tokens and client secrets are sealed before writing.
 */

/** A connection's sign-in state is refused after this (and deleted by our maintenance, `lifecycle`). */
export const STATE_TTL_MS = 10 * 60 * 1000;

export type ConnectionRow = {
  id: string;
  company_id: string;
  provider: string;
  scope: "personal" | "company";
  owner_id: string;
  account_label: string | null;
  apps: string[];
  granted_scopes: string[];
  status: "active" | "expired" | "revoked" | "error";
};

export async function saveOAuthState(row: { state: string; companyId: string; userId: string; provider: ProviderId; scope: "personal" | "company"; apps: string[]; codeVerifier: string }) {
  const admin = createAdminClient();
  // Old attempts of this person are cleaned on the way.
  await admin.from("integration_oauth_states").delete().lt("created_at", new Date(Date.now() - STATE_TTL_MS).toISOString());
  const { error } = await admin.from("integration_oauth_states").insert({
    state: row.state,
    company_id: row.companyId,
    user_id: row.userId,
    provider: row.provider,
    scope: row.scope,
    apps: row.apps,
    code_verifier: sealToken(row.codeVerifier),
  });
  if (error) throw error;
}

/** The state comes back once: it is deleted as it is read, and refused when older than ten minutes. */
export async function takeOAuthState(state: string) {
  const { data } = await createAdminClient().from("integration_oauth_states").delete().eq("state", state).select().maybeSingle();
  if (!data || Date.now() - new Date(data.created_at).getTime() > STATE_TTL_MS) return null;
  return { companyId: data.company_id, userId: data.user_id, provider: data.provider, scope: data.scope as "personal" | "company", apps: data.apps, codeVerifier: openToken(data.code_verifier) };
}

/** A new connection, or the same person's live one for that provider renewed (reconnection). */
export async function saveConnection(input: { companyId: string; ownerId: string; provider: ProviderId; scope: "personal" | "company"; apps: string[]; tokens: TokenSet }): Promise<string> {
  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("integration_connections")
    .select("id")
    .eq("company_id", input.companyId)
    .eq("provider", input.provider)
    .eq("scope", input.scope)
    .eq("owner_id", input.ownerId)
    .neq("status", "revoked")
    .maybeSingle();
  const fields = {
    account_label: input.tokens.account.label,
    account_id: input.tokens.account.id,
    apps: input.apps,
    granted_scopes: input.tokens.grantedScopes,
    status: "active",
    last_error: null,
  };
  let id = existing?.id;
  if (id) {
    const { error } = await admin.from("integration_connections").update(fields).eq("id", id);
    if (error) throw error;
  } else {
    const { data, error } = await admin
      .from("integration_connections")
      .insert({ company_id: input.companyId, provider: input.provider, scope: input.scope, owner_id: input.ownerId, ...fields })
      .select("id")
      .single();
    if (error || !data) throw error ?? new Error("insert failed");
    id = data.id;
  }
  await saveTokens(id, input.tokens);
  return id;
}

/** Saves a connection's tokens; a refresh lease held on them ends here (the new tokens are out). */
export async function saveTokens(connectionId: string, tokens: { accessToken: string; refreshToken: string | null; expiresAt: string | null }) {
  const { error } = await createAdminClient()
    .from("integration_tokens")
    .upsert({
      connection_id: connectionId,
      access_token: sealToken(tokens.accessToken),
      refresh_token: tokens.refreshToken ? sealToken(tokens.refreshToken) : null,
      expires_at: tokens.expiresAt,
      updated_at: new Date().toISOString(),
      refresh_lease_until: null,
    });
  if (error) throw error;
}

/** Takes the connection's refresh lease (one refresh at a time); false when someone else holds it. */
export async function claimRefresh(connectionId: string, seconds: number): Promise<boolean> {
  const { data, error } = await createAdminClient().rpc("integration_claim_refresh", { p_connection: connectionId, p_seconds: seconds });
  if (error) throw error;
  return data === true;
}

/** Gives the lease back after a refresh that did not save new tokens. */
export async function releaseRefresh(connectionId: string) {
  await createAdminClient().rpc("integration_release_refresh", { p_connection: connectionId });
}

export async function loadConnection(connectionId: string): Promise<ConnectionRow | null> {
  const { data } = await createAdminClient()
    .from("integration_connections")
    .select("id, company_id, provider, scope, owner_id, account_label, apps, granted_scopes, status")
    .eq("id", connectionId)
    .maybeSingle();
  return (data as ConnectionRow | null) ?? null;
}

export async function loadTokens(connectionId: string): Promise<{ accessToken: string; refreshToken: string | null; expiresAt: string | null } | null> {
  const { data } = await createAdminClient().from("integration_tokens").select("access_token, refresh_token, expires_at").eq("connection_id", connectionId).maybeSingle();
  if (!data) return null;
  return { accessToken: openToken(data.access_token), refreshToken: data.refresh_token ? openToken(data.refresh_token) : null, expiresAt: data.expires_at };
}

/** A revoked connection stays revoked (a call finishing after the revocation cannot bring it back). */
export async function setStatus(connectionId: string, status: "active" | "expired" | "error", error: string | null = null) {
  await createAdminClient().from("integration_connections").update({ status, last_error: error }).eq("id", connectionId).neq("status", "revoked");
}

export async function markUsed(connectionId: string) {
  await createAdminClient().from("integration_connections").update({ last_used_at: new Date().toISOString() }).eq("id", connectionId);
}

/** Revoked: the tokens are deleted at once; the connection stays as history (who, when). */
export async function markRevoked(connectionId: string) {
  const admin = createAdminClient();
  await admin.from("integration_tokens").delete().eq("connection_id", connectionId);
  await admin.from("integration_connections").update({ status: "revoked", revoked_at: new Date().toISOString() }).eq("id", connectionId);
}

export async function setDisabledProviders(companyId: string, userId: string, disabled: string[]) {
  const { error } = await createAdminClient()
    .from("company_integration_settings")
    .upsert({ company_id: companyId, disabled_providers: disabled, updated_by: userId, updated_at: new Date().toISOString() });
  if (error) throw error;
}

/** Company activity log: who connected, used or revoked what (ids and names only, never content). */
export async function logIntegration(
  companyId: string,
  actorId: string,
  action: "integration.connected" | "integration.revoked" | "integration.used" | "integration.failed" | "integration.settings" | "integration.proposed" | "integration.cancelled",
  connectionId: string | null,
  metadata: Record<string, string | string[] | number | boolean | null>,
) {
  await createAdminClient().from("audit_log").insert({ scope: "company", company_id: companyId, actor_id: actorId, action, target_type: "integration", target_id: connectionId, metadata });
}

// ─── Writes proposed in the chat (Mission 18): the person confirms each one ───────────────────────

export type PluginActionRow = {
  id: string;
  company_id: string;
  /** The chat answer it hangs on; null for a card on a meeting (`meeting_id`, Mission 25). */
  conversation_id: string | null;
  message_id: string | null;
  meeting_id?: string | null;
  requester_id: string;
  connection_id: string;
  provider: string;
  capability: string;
  input: Record<string, unknown>;
  spans: Record<string, { start: number; end: number; category: string }[]>;
  status: "pending" | "running" | "done" | "failed" | "cancelled" | "expired";
  result: { id?: string | null; link?: string | null } | null;
  error: string | null;
  expires_at: string;
  created_at: string;
};

const ACTION_COLUMNS = "id, company_id, conversation_id, message_id, requester_id, connection_id, provider, capability, input, spans, status, result, error, expires_at, created_at";

/**
 * A write proposed by the AI under an answer, or asked by the person from a meeting (its follow-up sent
 * through their mailbox, Mission 25): stored, never run (the person confirms it on its card). `running`: an app's
 * run at level "execute" (Mission 23) runs it at once — recorded first, as running, then finished by the caller.
 */
export async function insertPluginAction(row: {
  companyId: string;
  place: { conversationId: string; messageId: string } | { meetingId: string };
  requesterId: string;
  connectionId: string;
  provider: string;
  capability: string;
  input: Record<string, unknown>;
  spans: PluginActionRow["spans"];
  running?: boolean;
}): Promise<PluginActionRow> {
  const place = "meetingId" in row.place ? { meeting_id: row.place.meetingId } : { conversation_id: row.place.conversationId, message_id: row.place.messageId };
  const { data, error } = await createAdminClient()
    .from("chat_plugin_actions")
    .insert({
      company_id: row.companyId,
      ...place,
      requester_id: row.requesterId,
      connection_id: row.connectionId,
      provider: row.provider,
      capability: row.capability,
      input: row.input as never,
      spans: row.spans as never,
      ...(row.running ? { status: "running", decided_at: new Date().toISOString() } : {}),
    })
    .select(ACTION_COLUMNS)
    .single();
  if (error || !data) throw error ?? new Error("insert failed");
  return data as unknown as PluginActionRow;
}

/**
 * Takes a pending write for its requester, once: only while pending and not expired (two clicks, two tabs:
 * one wins). The caller has already read it with the person's own session (RLS: theirs, conversation open).
 */
export async function claimPluginAction(id: string, requesterId: string): Promise<PluginActionRow | null> {
  const { data } = await createAdminClient()
    .from("chat_plugin_actions")
    .update({ status: "running", decided_at: new Date().toISOString() })
    .eq("id", id)
    .eq("requester_id", requesterId)
    .eq("status", "pending")
    .gt("expires_at", new Date().toISOString())
    .select(ACTION_COLUMNS)
    .maybeSingle();
  return (data as unknown as PluginActionRow | null) ?? null;
}

export async function finishPluginAction(id: string, outcome: { status: "done" | "failed" | "cancelled" | "expired"; result?: { id?: string | null; link?: string | null } | null; error?: string | null }) {
  const update: Record<string, unknown> = { status: outcome.status, result: outcome.result ?? null, error: outcome.error ?? null };
  if (outcome.status === "cancelled" || outcome.status === "expired") update.decided_at = new Date().toISOString();
  await createAdminClient().from("chat_plugin_actions").update(update as never).eq("id", id);
}

/** Cancels a pending write of its requester (once). False when it was no longer pending. */
export async function cancelPluginAction(id: string, requesterId: string): Promise<boolean> {
  const { data } = await createAdminClient()
    .from("chat_plugin_actions")
    .update({ status: "cancelled", decided_at: new Date().toISOString() })
    .eq("id", id)
    .eq("requester_id", requesterId)
    .eq("status", "pending")
    .select("id");
  return (data ?? []).length > 0;
}

/** Providers the company switched off (not sensitive: read with our server's rights, also for workflows). */
export async function readDisabledProviders(companyId: string): Promise<string[]> {
  const { data } = await createAdminClient().from("company_integration_settings").select("disabled_providers").eq("company_id", companyId).maybeSingle();
  return data?.disabled_providers ?? [];
}

/**
 * Whether the company's Owner scheduled its deletion (Mission 07 part 2): its connected apps are stopped until
 * then — no connection, no read, no write, from the chat, a meeting or a workflow (`providerAvailability`).
 */
export async function companyBeingDeleted(companyId: string): Promise<boolean> {
  const { data } = await createAdminClient().from("companies").select("deletion_due_at").eq("id", companyId).maybeSingle();
  return Boolean(data?.deletion_due_at);
}

// ─── Our team's provider apps (Plugins, our console) ───────────────────────────────────────────────

/** What our console may show about a provider app: never the secret, sealed or not. */
export type ProviderAppMeta = {
  provider: string;
  clientId: string;
  secretUpdatedAt: string;
  checkedAt: string | null;
  checkResult: string | null;
  updatedAt: string;
};

export async function readProviderAppsMeta(): Promise<ProviderAppMeta[]> {
  const { data, error } = await createAdminClient()
    .from("integration_provider_apps")
    .select("provider, client_id, secret_updated_at, checked_at, check_result, updated_at")
    .order("provider");
  if (error) throw error;
  return (data ?? []).map((r) => ({ provider: r.provider, clientId: r.client_id, secretUpdatedAt: r.secret_updated_at, checkedAt: r.checked_at, checkResult: r.check_result, updatedAt: r.updated_at }));
}

/**
 * The provider apps' credentials, opened for our server's OAuth requests only. A secret that cannot be
 * opened (the encryption key changed) is left out, so that provider reads as not set up.
 */
export async function readProviderAppClients(): Promise<{ provider: string; clientId: string; clientSecret: string }[]> {
  const { data, error } = await createAdminClient().from("integration_provider_apps").select("provider, client_id, client_secret");
  if (error) throw error;
  return (data ?? []).flatMap((r) => {
    try {
      return [{ provider: r.provider, clientId: r.client_id, clientSecret: openClientSecret(r.client_secret) }];
    } catch {
      return [];
    }
  });
}

/** Saves a provider app; the secret is sealed here. Without a new secret, the stored one is kept. */
export async function writeProviderApp(input: { provider: ProviderId; clientId: string; clientSecret: string | null; actorId: string }): Promise<{ created: boolean; clientIdChanged: boolean }> {
  const admin = createAdminClient();
  const { data: existing } = await admin.from("integration_provider_apps").select("client_id").eq("provider", input.provider).maybeSingle();
  const now = new Date().toISOString();
  const secret = input.clientSecret ? { client_secret: sealClientSecret(input.clientSecret), secret_updated_at: now } : {};
  // Another app or secret: the last check no longer says anything about it.
  const recheck = !existing || existing.client_id !== input.clientId || input.clientSecret ? { checked_at: null, check_result: null } : {};
  if (existing) {
    const { error } = await admin
      .from("integration_provider_apps")
      .update({ client_id: input.clientId, updated_by: input.actorId, ...secret, ...recheck })
      .eq("provider", input.provider);
    if (error) throw error;
  } else {
    if (!input.clientSecret) throw new Error("secret_required");
    const { error } = await admin.from("integration_provider_apps").insert({ provider: input.provider, client_id: input.clientId, client_secret: sealClientSecret(input.clientSecret), updated_by: input.actorId });
    if (error) throw error;
  }
  return { created: !existing, clientIdChanged: !!existing && existing.client_id !== input.clientId };
}

export async function deleteProviderApp(provider: ProviderId): Promise<boolean> {
  const { data, error } = await createAdminClient().from("integration_provider_apps").delete().eq("provider", provider).select("provider");
  if (error) throw error;
  return (data ?? []).length > 0;
}

export async function writeProviderAppCheck(provider: ProviderId, result: string) {
  await createAdminClient().from("integration_provider_apps").update({ checked_at: new Date().toISOString(), check_result: result }).eq("provider", provider);
}

/** Our platform activity log: what changed in our team's setup (provider and kind of change, never a value). */
export async function logPlatformIntegration(actorId: string, action: "integration_app.saved" | "integration_app.removed", provider: ProviderId, metadata: Record<string, string | boolean>) {
  await createAdminClient().from("audit_log").insert({ scope: "platform", company_id: null, actor_id: actorId, action, target_type: "integration_provider", target_id: provider, metadata: { provider, ...metadata } });
}

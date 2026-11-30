import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { canGovernIntegrations, providerAvailability, type ProviderAvailability } from "./access";
import { integrationsConfigured } from "./crypto";

export type ConnectionView = {
  id: string;
  provider: string;
  scope: "personal" | "company";
  ownerId: string;
  ownerName: string | null;
  mine: boolean;
  accountLabel: string | null;
  apps: string[];
  status: "active" | "expired" | "error";
  lastUsedAt: string | null;
  createdAt: string;
};

/** A pending request to allow a plugin (Mission 20): the person's own, or every one for those who decide. */
export type PluginRequestView = { id: string; provider: string; requesterName: string | null; mine: boolean; createdAt: string };

/** The catalogue: providers and whether they can be connected here, and the connections this person may see. */
export async function integrationsPageData(ctx: MemberContext) {
  const supabase = await createClient();
  const [availability, { data: rows, error }, { data: requestRows }] = await Promise.all([
    providerAvailability(ctx.active.companyId),
    supabase
      .from("integration_connections")
      .select("id, provider, scope, owner_id, account_label, apps, status, last_used_at, created_at")
      .eq("company_id", ctx.active.companyId)
      .neq("status", "revoked")
      .order("created_at"),
    // RLS: a member sees their own requests, the Owner and "models" Admins all of the company's. A database
    // without the table yet (a preview) shows none.
    supabase
      .from("integration_requests")
      .select("id, provider, requested_by, created_at")
      .eq("company_id", ctx.active.companyId)
      .eq("status", "pending")
      .order("created_at")
      .limit(100),
  ]);
  const ownerIds = [...new Set([...(rows ?? []).map((r) => r.owner_id), ...(requestRows ?? []).map((r) => r.requested_by)])];
  const { data: profiles } = ownerIds.length ? await supabase.from("profiles").select("id, full_name, email").in("id", ownerIds) : { data: [] };
  const names = new Map((profiles ?? []).map((p) => [p.id, p.full_name ?? p.email]));
  const connections: ConnectionView[] = (rows ?? []).map((r) => ({
    id: r.id,
    provider: r.provider,
    scope: r.scope as ConnectionView["scope"],
    ownerId: r.owner_id,
    ownerName: names.get(r.owner_id) ?? null,
    mine: r.owner_id === ctx.user.id,
    accountLabel: r.account_label,
    apps: r.apps,
    status: r.status as ConnectionView["status"],
    lastUsedAt: r.last_used_at,
    createdAt: r.created_at,
  }));
  const requests: PluginRequestView[] = (requestRows ?? []).map((r) => ({ id: r.id, provider: r.provider, requesterName: names.get(r.requested_by) ?? null, mine: r.requested_by === ctx.user.id, createdAt: r.created_at }));
  return {
    // A database without the V1.1 migration (a preview): the page says it is coming.
    ready: !error,
    requests,
    keyConfigured: integrationsConfigured(),
    availability: availability as ProviderAvailability[],
    connections,
    canGovern: canGovernIntegrations(ctx),
  };
}

/** A write the AI proposed that waits for this person's "Confirmer" (Mission 18), for the home page's "Aujourd'hui". */
export type PendingPluginAction = {
  id: string;
  provider: string;
  capability: string;
  expiresAt: string;
  createdAt: string;
  conversationId: string | null;
  meetingId: string | null;
  sourceTitle: string | null;
};

/** A confirmation card as `public.my_pending_plugin_actions` returns it (migration 20261130700001). */
type PendingPluginActionRow = {
  id: string;
  provider: string;
  capability: string;
  expires_at: string;
  created_at: string;
  conversation_id: string | null;
  meeting_id: string | null;
  conversation: { title: string | null } | null;
  meeting: { title: string } | null;
};

/** The rows of `public.my_pending_plugin_actions` (also read inside the home page's "Aujourd'hui"). */
export function pendingPluginActionsFrom(rows: Json | null | undefined): PendingPluginAction[] {
  return ((rows ?? []) as unknown as PendingPluginActionRow[]).map((a) => ({
    id: a.id,
    provider: a.provider,
    capability: a.capability,
    expiresAt: a.expires_at,
    createdAt: a.created_at,
    conversationId: a.conversation_id,
    meetingId: a.meeting_id,
    sourceTitle: a.conversation?.title ?? a.meeting?.title ?? null,
  }));
}

/**
 * The confirmation cards waiting for this person, not expired, newest first, bounded. Read with their session
 * (`public.my_pending_plugin_actions`, security invoker): a card is readable by the person who asked only, while they
 * may still open its conversation or meeting.
 */
export async function myPendingPluginActions(ctx: MemberContext, limit = 10): Promise<PendingPluginAction[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_pending_plugin_actions", { p_company: ctx.active.companyId, p_limit: limit });
  return pendingPluginActionsFrom(data);
}

/** This person's own connections that need them, expired (reconnect) or in error: the rows of `public.my_connection_problems`. */
export function connectionProblemsFrom(rows: Json | null | undefined): { id: string; provider: string; status: "expired" | "error"; accountLabel: string | null }[] {
  return ((rows ?? []) as unknown as { id: string; provider: string; status: string; account_label: string | null }[]).map((c) => ({
    id: c.id,
    provider: c.provider,
    status: c.status as "expired" | "error",
    accountLabel: c.account_label,
  }));
}

/** Connections this person may read files through (picker in the chat and in memories). */
export async function readableConnections(ctx: MemberContext, capability: "search" = "search"): Promise<{ id: string; provider: string; accountLabel: string | null; apps: string[] }[]> {
  void capability;
  const { connections, availability } = await integrationsPageData(ctx);
  const ready = new Set(availability.filter((a) => a.ready).map((a) => a.id as string));
  return connections
    .filter((c) => c.status === "active" && ready.has(c.provider) && (c.mine || c.scope === "company"))
    .filter((c) => c.apps.some((a) => ["drive", "onedrive", "notion"].includes(a)))
    .map((c) => ({ id: c.id, provider: c.provider, accountLabel: c.accountLabel, apps: c.apps }));
}

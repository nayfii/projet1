import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/database.types";

/**
 * Clients visible to the signed-in user. RLS returns only what they may see:
 * Owner → all; members → Open clients + Restricted clients they are assigned to;
 * Admins with the "clients" scope → all (to manage them).
 */
export async function listClients(companyId: string, { includeArchived = false } = {}) {
  const supabase = await createClient();
  // One request (SQL `clients_list`, also read inside the chat screen's `chat_page_data`): by name, 1,000 at most.
  const { data } = await supabase.rpc("clients_list", { p_company: companyId, p_archived: includeArchived });
  return clientsFrom(data);
}

type ClientListRow = {
  id: string;
  name: string;
  visibility: Database["public"]["Enums"]["client_visibility"];
  sector: string | null;
  description: string | null;
  created_at: string;
  archived_at: string | null;
  assignments: { user_id: string; profile: { full_name: string | null; email: string; avatar_url: string | null } | null }[] | null;
};

/** Rows of `clients_list` as the clients' list. */
export function clientsFrom(rows: Json | null | undefined) {
  return ((rows ?? []) as ClientListRow[]).map((c) => ({
    id: c.id,
    name: c.name,
    visibility: c.visibility,
    sector: c.sector,
    description: c.description,
    createdAt: c.created_at,
    archivedAt: c.archived_at,
    assignees: (c.assignments ?? []).map((a) => ({
      userId: a.user_id,
      fullName: a.profile?.full_name ?? null,
      email: a.profile?.email ?? "",
      avatarUrl: a.profile?.avatar_url ?? null,
    })),
  }));
}

export type ClientRow = Awaited<ReturnType<typeof listClients>>[number];

/** Clients this person can open (RLS), for the sidebar, pickers and client detection in the chat. */
export const listClientsLite = cache(async function listClientsLite(companyId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("clients")
    .select("id, name, visibility")
    .eq("company_id", companyId)
    .is("archived_at", null)
    .order("name")
    .limit(500);
  return (data ?? []).map((c) => ({ id: c.id, name: c.name, visibility: c.visibility }));
});

/**
 * The clients worked on lately first (from the person's recent conversations), then the others by name: the
 * sidebar's Clients and the home page's "Reprendre" (Mission 26).
 */
export function recentClientsFirst<C extends { id: string }>(clients: C[], conversations: { clientId: string | null }[], limit: number): C[] {
  const recentIds = [...new Set(conversations.flatMap((c) => (c.clientId ? [c.clientId] : [])))];
  const byId = new Map(clients.map((c) => [c.id, c]));
  const recent = recentIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  return [...recent, ...clients.filter((c) => !recentIds.includes(c.id))].slice(0, limit);
}

export type ClientLite = Awaited<ReturnType<typeof listClientsLite>>[number];

/** Loaded once per request (the page and its title both need it). */
export const getClientById = cache(async function getClientById(clientId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("clients")
    .select("id, company_id, name, visibility, sector, description, created_at, archived_at")
    .eq("id", clientId)
    .maybeSingle();
  return data;
});

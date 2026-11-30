import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

/**
 * Clients visible to the signed-in user. RLS returns only what they may see:
 * Owner → all; members → Open clients + Restricted clients they are assigned to;
 * Admins with the "clients" scope → all (to manage them).
 */
export async function listClients(companyId: string, { includeArchived = false } = {}) {
  const supabase = await createClient();
  let query = supabase
    .from("clients")
    .select(
      "id, name, visibility, sector, description, created_at, archived_at, assignments:client_assignments(user_id, profile:profiles!client_assignments_user_id_fkey(full_name, email, avatar_url))",
    )
    .eq("company_id", companyId)
    .order("name");
  if (!includeArchived) query = query.is("archived_at", null);
  const { data } = await query;
  return (data ?? []).map((c) => ({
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

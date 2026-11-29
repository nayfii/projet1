import "server-only";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";
import type { ModelHealthRow } from "../health";

type ModelRow = Database["public"]["Tables"]["ai_models"]["Row"];

/**
 * The model catalogue with our price estimates. Customers may not read the dollar prices (credits
 * only, CLAUDE.md §11): the server reads them with its own key. The catalogue holds no customer data.
 * Read once per request.
 */
export const readCatalog = cache(async (): Promise<ModelRow[]> => {
  const { data } = await createAdminClient().from("ai_models").select("*").order("sort_order");
  return data ?? [];
});

/**
 * Recent counts per model, platform-wide (Mission 09: `model_health_snapshot`, counts and times only, no
 * customer data — like the catalogue, read with the server's key). Callers keep the result in memory.
 */
export async function readModelHealthRows(minutes: number): Promise<ModelHealthRow[]> {
  const { data, error } = await createAdminClient().rpc("model_health_snapshot", { p_minutes: minutes });
  if (error) throw error;
  return ((data ?? []) as unknown as ModelHealthRow[]).map((r) => ({
    ...r,
    requests: Number(r.requests),
    ok: Number(r.ok),
    outages: Number(r.outages),
    first_token_p50_ms: r.first_token_p50_ms === null ? null : Number(r.first_token_p50_ms),
  }));
}

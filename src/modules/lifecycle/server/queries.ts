import "server-only";
import { createClient, type UserClient } from "@/lib/supabase/server";
import type { ExportKind } from "../export-format";
import { toExportView, type ExportView } from "../export-view";

/** The person's latest export of this kind (in this company), if any. Never anyone else's (RLS). */
export async function myLatestExport(companyId: string, userId: string, kind: ExportKind, supabase?: UserClient): Promise<ExportView | null> {
  const client = supabase ?? (await createClient());
  const { data } = await client
    .from("data_exports")
    .select("id, kind, status, created_at, expires_at, files, error_code")
    .eq("company_id", companyId)
    .eq("user_id", userId)
    .eq("kind", kind)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? toExportView(data) : null;
}

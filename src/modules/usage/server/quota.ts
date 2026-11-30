import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { evaluateQuota, type QuotaState, type QuotaStatus } from "../quota";

/**
 * The signed-in user's credits this month (company and personal), read through an RPC that checks membership.
 * While the company's deletion is scheduled (Mission 07 part 2) the database gives it no credits; the state says
 * so (`deleting`), read beside it, so the page tells the real reason rather than "limit reached".
 */
export async function getMyQuota(companyId: string, known?: { deletionDueAt: string | null }): Promise<{ status: QuotaStatus; state: QuotaState } | null> {
  const supabase = await createClient();
  // A page that already holds the request's membership passes its deletion date (one read fewer: the home page and a
  // conversation's page).
  const [{ data, error }, company] = await Promise.all([
    supabase.rpc("my_quota_status", { p_company: companyId }),
    known ? Promise.resolve({ data: { deletion_due_at: known.deletionDueAt } }) : supabase.from("companies").select("deletion_due_at").eq("id", companyId).maybeSingle(),
  ]);
  return error ? null : quotaFrom(data?.[0], company.data?.deletion_due_at ?? null);
}

type QuotaRow = { period_start: string; company_limit: number; company_used: number; user_limit: number | null; user_used: number };

/** A row of `my_quota_status` (also read inside the home page's "À regarder") and the company's deletion date, as `getMyQuota` gives them. */
export function quotaFrom(value: Json | QuotaRow | null | undefined, deletionDueAt: string | null): { status: QuotaStatus; state: QuotaState } | null {
  const row = value as QuotaRow | null | undefined;
  if (!row) return null;
  const status: QuotaStatus = {
    periodStart: row.period_start,
    companyLimit: Number(row.company_limit),
    companyUsed: Number(row.company_used),
    userLimit: row.user_limit === null ? null : Number(row.user_limit),
    userUsed: Number(row.user_used),
  };
  const state = evaluateQuota(status);
  return { status, state: deletionDueAt ? { ...state, state: "blocked", scope: "company", deleting: true } : state };
}

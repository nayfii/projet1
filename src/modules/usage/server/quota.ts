import "server-only";
import { createClient } from "@/lib/supabase/server";
import { evaluateQuota, type QuotaState, type QuotaStatus } from "../quota";

/**
 * The signed-in user's credits this month (company and personal), read through an RPC that checks membership.
 * While the company's deletion is scheduled (Mission 07 part 2) the database gives it no credits; the state says
 * so (`deleting`), read beside it, so the page tells the real reason rather than "limit reached".
 */
export async function getMyQuota(companyId: string, known?: { deletionDueAt: string | null }): Promise<{ status: QuotaStatus; state: QuotaState } | null> {
  const supabase = await createClient();
  // A page that already holds the request's membership passes its deletion date (one read fewer: the home page).
  const [{ data, error }, company] = await Promise.all([
    supabase.rpc("my_quota_status", { p_company: companyId }),
    known ? Promise.resolve({ data: { deletion_due_at: known.deletionDueAt } }) : supabase.from("companies").select("deletion_due_at").eq("id", companyId).maybeSingle(),
  ]);
  const row = data?.[0];
  if (error || !row) return null;
  const status: QuotaStatus = {
    periodStart: row.period_start,
    companyLimit: Number(row.company_limit),
    companyUsed: Number(row.company_used),
    userLimit: row.user_limit === null ? null : Number(row.user_limit),
    userUsed: Number(row.user_used),
  };
  const state = evaluateQuota(status);
  return { status, state: company.data?.deletion_due_at ? { ...state, state: "blocked", scope: "company", deleting: true } : state };
}

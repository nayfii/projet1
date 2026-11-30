import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import { hasScope, isCompanyAdmin } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getMemberCredits } from "@/modules/usage/server/queries";
import { QUOTA_WARNING_RATIO, type QuotaStatus } from "@/modules/usage/quota";
import { companyTodos, type CompanyTodo } from "../company-todos";
import { getCompanyPlan, listMembers } from "./queries";

/**
 * The administration's "À faire" for the home page (Mission 26): read with the person's session and only what
 * their scopes already show on the administration's overview (tools: "agents"; credits: "usage" or "quotas";
 * seats: "members"). A Member or a Manager gets nothing here. `quota` is the page's own read of the credits.
 */
export async function loadCompanyTodos(
  ctx: MemberContext,
  quota: Promise<{ status: QuotaStatus } | null>,
  members: (companyId: string) => ReturnType<typeof listMembers>,
): Promise<CompanyTodo[]> {
  if (!isCompanyAdmin(ctx.active)) return [];
  const companyId = ctx.active.companyId;
  const canMembers = hasScope(ctx.active, "members");
  const canCredits = hasScope(ctx.active, "usage") || hasScope(ctx.active, "quotas");
  const canAgents = hasScope(ctx.active, "agents");
  if (!canMembers && !canCredits && !canAgents) return [];
  const supabase = await createClient();
  const [people, plan, credits, video, memberCredits, pendingTools] = await Promise.all([
    canMembers || canCredits ? members(companyId) : Promise.resolve([]),
    canMembers ? getCompanyPlan(companyId) : Promise.resolve(null),
    canCredits ? quota : Promise.resolve(null),
    canCredits ? supabase.rpc("my_video_credits", { p_company: companyId }).then(({ data }) => data?.[0] ?? null) : Promise.resolve(null),
    canCredits ? getMemberCredits(companyId) : Promise.resolve([]),
    canAgents
      ? supabase
          .from("agents")
          .select("id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("visibility", "company")
          .eq("publication", "pending")
          .then(({ count }) => count ?? 0)
      : Promise.resolve(0),
  ]);
  const active = people.filter((m) => m.status === "active");
  const names = new Map(active.map((m) => [m.userId, m.fullName || m.email]));
  return companyTodos({
    pendingTools,
    credits: credits ? { used: credits.status.companyUsed, limit: credits.status.companyLimit } : null,
    video: video ? { used: Number(video.video_used) + Number(video.video_reserved), limit: Number(video.video_limit) } : null,
    nearLimit: memberCredits.filter((c) => c.limit !== null && names.has(c.userId) && c.used >= c.limit * QUOTA_WARNING_RATIO).map((c) => names.get(c.userId) ?? ""),
    seats: canMembers ? { limit: plan?.seat_limit ?? null, active: active.length } : null,
  });
}

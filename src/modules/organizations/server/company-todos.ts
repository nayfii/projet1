import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import { hasScope, isCompanyAdmin } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { memberCreditsFrom } from "@/modules/usage/server/queries";
import { QUOTA_WARNING_RATIO, type QuotaStatus } from "@/modules/usage/quota";
import { companyTodos, type CompanyTodo } from "../company-todos";
import { companyPlanFrom, type listMembers } from "./queries";

/**
 * Which parts of the administration's "À faire" this person's scopes show (as on the administration's overview):
 * seats ("members"), credits ("usage" or "quotas"), tools waiting for publication ("agents"). Null: none — a Member
 * or a Manager, or an Admin without those scopes.
 */
export function companyTodoScopes(ctx: MemberContext): { seats: boolean; credits: boolean; tools: boolean } | null {
  if (!isCompanyAdmin(ctx.active)) return null;
  const scopes = { seats: hasScope(ctx.active, "members"), credits: hasScope(ctx.active, "usage") || hasScope(ctx.active, "quotas"), tools: hasScope(ctx.active, "agents") };
  return scopes.seats || scopes.credits || scopes.tools ? scopes : null;
}

/**
 * The administration's "À faire" for the home page (Mission 26): read with the person's session and only what
 * their scopes already show on the administration's overview (`companyTodoScopes`). A Member or a Manager gets
 * nothing here. `quota` is the page's own read of the credits; `reads`, what `public.company_todo_reads` returned
 * when the caller read it with the rest of its section (else it is read here, in one request).
 */
export async function loadCompanyTodos(
  ctx: MemberContext,
  quota: Promise<{ status: QuotaStatus } | null>,
  members: (companyId: string) => ReturnType<typeof listMembers>,
  reads?: Promise<Json | null>,
): Promise<CompanyTodo[]> {
  const scopes = companyTodoScopes(ctx);
  if (!scopes) return [];
  const companyId = ctx.active.companyId;
  const readAlone = async () => {
    const { data } = await (await createClient()).rpc("company_todo_reads", { p_company: companyId, p_seats: scopes.seats, p_credits: scopes.credits, p_tools: scopes.tools });
    return data;
  };
  const [people, credits, raw] = await Promise.all([
    scopes.seats || scopes.credits ? members(companyId) : Promise.resolve([]),
    scopes.credits ? quota : Promise.resolve(null),
    reads ?? readAlone(),
  ]);
  const read = (raw ?? {}) as { plan?: Json; video?: { video_used: number; video_reserved: number; video_limit: number } | null; member_credits?: Json; pending_tools?: number };
  const plan = scopes.seats ? companyPlanFrom(read.plan) : null;
  const video = scopes.credits ? (read.video ?? null) : null;
  const memberCredits = scopes.credits ? memberCreditsFrom(read.member_credits) : [];
  const active = people.filter((m) => m.status === "active");
  const names = new Map(active.map((m) => [m.userId, m.fullName || m.email]));
  return companyTodos({
    pendingTools: scopes.tools ? Number(read.pending_tools ?? 0) : 0,
    credits: credits ? { used: credits.status.companyUsed, limit: credits.status.companyLimit } : null,
    video: video ? { used: Number(video.video_used) + Number(video.video_reserved), limit: Number(video.video_limit) } : null,
    nearLimit: memberCredits.filter((c) => c.limit !== null && names.has(c.userId) && c.used >= c.limit * QUOTA_WARNING_RATIO).map((c) => names.get(c.userId) ?? ""),
    seats: scopes.seats ? { limit: plan?.seat_limit ?? null, active: active.length } : null,
  });
}

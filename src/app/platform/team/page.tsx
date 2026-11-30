import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requirePlatformAdmin } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { readPages } from "@/lib/supabase/pages";
import { publicEnv } from "@/lib/public-env";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { TeamManager } from "@/modules/platform/ui/team-manager";
import { CONSOLE_PAGE, queryOf, shownOf } from "@/modules/platform/server/queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("platformNav");
  return { title: t("team") };
}

/**
 * Our team: who has the console (never customer content), managed here instead of a hosting setting. The newest
 * first, 50 at a time, with a search by name or address (`?q=`, `?shown=`): every member was sent to the page
 * (2.3 MB of HTML with 1,100 local test accounts, Mission 28 pass 2).
 */
export default async function PlatformTeamPage({ searchParams }: PageProps<"/platform/team">) {
  const ctx = await requirePlatformAdmin();
  const t = await getTranslations("platformTeam");
  const params = await searchParams;
  const query = queryOf(params.q).toLocaleLowerCase();
  const shown = shownOf(params.shown);
  const supabase = await createClient();
  // Every member, page after page: the API returns at most 1,000 rows per request.
  const [members, { data: invites }] = await Promise.all([
    readPages((from, to) => supabase.rpc("platform_team").order("added_at").order("user_id").range(from, to)),
    supabase.from("platform_admin_invites").select("email, created_at").order("created_at"),
  ]);
  const newestFirst = members.reverse();
  const matching = query ? newestFirst.filter((m) => `${m.full_name ?? ""} ${m.email}`.toLocaleLowerCase().includes(query)) : newestFirst;
  return (
    <PageContainer className="max-w-3xl">
      <PageHeader title={t("title")} description={t("description")} />
      <TeamManager
        list={{ query: queryOf(params.q), shown, step: CONSOLE_PAGE, matching: matching.length, total: members.length }}
        members={matching.slice(0, shown).map((m) => ({ userId: m.user_id, email: m.email, name: m.full_name, addedAt: m.added_at, inCompany: m.in_company, me: m.user_id === ctx.user.id }))}
        invites={(invites ?? []).map((i) => ({ email: i.email, createdAt: i.created_at }))}
        appUrl={publicEnv.appUrl}
      />
    </PageContainer>
  );
}

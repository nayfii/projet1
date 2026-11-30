import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requirePlatformAdmin } from "@/lib/auth/guards";
import { PageContainer } from "@/components/ui/page-header";
import { CONSOLE_PAGE, listCompaniesForPlatform, listPlans, queryOf, shownOf } from "@/modules/platform/server/queries";
import { getPlatformCompanyCredits } from "@/modules/usage/server/queries";
import { CompaniesManager } from "@/modules/platform/ui/companies-manager";
import { SignupSwitch } from "@/modules/platform/ui/signup-switch";
import { DeletionGrace } from "@/modules/platform/ui/deletion-grace";
import { createClient } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("platformNav");
  return { title: t("companies") };
}

/**
 * Our companies (CLAUDE.md §4.9): read page by page with the search on the server (`?q=`, `?shown=`), 50 rows at a
 * time, with this month's credits of the rows shown only (Mission 28 pass 2: every company and every company's
 * credits were read and sent to the page, ~4 s and 2.3 MB of HTML with 4,000 local test companies).
 */
export default async function PlatformCompaniesPage({ searchParams }: PageProps<"/platform/companies">) {
  await requirePlatformAdmin();
  const params = await searchParams;
  const startWithNew = params.new === "1";
  const query = queryOf(params.q);
  const shown = shownOf(params.shown);
  const t = await getTranslations("platform");
  const supabase = await createClient();
  const [page, plans, { data: settings }] = await Promise.all([
    listCompaniesForPlatform({ query, limit: shown }),
    listPlans(),
    supabase.from("platform_settings").select("open_signup, company_deletion_grace_days").maybeSingle(),
  ]);
  const credits = await getPlatformCompanyCredits(page.rows.map((c) => c.id));
  return (
    <PageContainer className="max-w-6xl">
      <CompaniesManager
        header={{ title: t("companiesTitle"), description: t("companiesDescription") }}
        list={{ query, shown, step: CONSOLE_PAGE, total: page.total }}
        companies={page.rows.map((c) => ({
          id: c.id,
          name: c.name,
          status: c.status,
          planId: c.plan_id,
          planName: c.plan_name,
          seatLimit: c.seat_limit,
          activeSeats: Number(c.active_seats),
          pendingInvitations: Number(c.pending_invitations),
          ownerEmail: c.owner_email,
          createdAt: c.created_at,
          deletionDueAt: c.deletion_due_at ?? null,
          credits: credits.get(c.id) ?? null,
        }))}
        plans={plans.filter((p) => p.is_active).map((p) => ({ id: p.id, name: p.name }))}
        startWithNew={startWithNew}
      />
      <div className="mt-6">
        <SignupSwitch open={settings?.open_signup ?? false} />
      </div>
      <div className="mt-3">
        <DeletionGrace days={settings?.company_deletion_grace_days ?? 30} />
      </div>
    </PageContainer>
  );
}

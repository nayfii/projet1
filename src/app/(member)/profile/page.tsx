import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { requireMember } from "@/lib/auth/guards";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { getMyMemberCard } from "@/modules/organizations/server/queries";
import { ProfileForms } from "@/modules/identity/ui/profile-forms";
import { AvatarStudio } from "@/modules/avatars/ui/avatar-studio";
import { avatarRate } from "@/modules/avatars/server/store";
import { fakeProviderEnabled } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { PersonalMemory } from "@/modules/memory/ui/personal-memory";
import { PasswordCard } from "@/modules/identity/ui/password-forms";
import { TwoStepCard } from "@/modules/identity/ui/two-step";
import { twoStepEnabled } from "@/modules/identity/server/two-step";
import { needsCurrentPassword } from "@/modules/identity/server/password-actions";
import { AppearanceSettings } from "@/components/appearance/appearance-settings";
import { myLatestExport } from "@/modules/lifecycle/server/queries";
import { DataExportCard } from "@/modules/lifecycle/ui/data-export-card";
import { DeleteAccount } from "@/modules/lifecycle/ui/delete-account";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("profile");
  return { title: t("title") };
}

export default async function ProfilePage() {
  const ctx = await requireMember();
  const t = await getTranslations("profile");
  const tAvatar = await getTranslations("avatar");
  const tImport = await getTranslations("knowledgeImport");
  const tData = await getTranslations("dataRights");
  const supabase = await createClient();
  const [card, rate, { data: notes }, needsCurrent, latestExport, twoStep] = await Promise.all([
    getMyMemberCard(ctx.active.companyId, ctx.user.id),
    avatarRate(),
    supabase.from("personal_memory").select("id, content").eq("company_id", ctx.active.companyId).eq("user_id", ctx.user.id).order("created_at"),
    needsCurrentPassword(),
    myLatestExport(ctx.active.companyId, ctx.user.id, "personal", supabase),
    twoStepEnabled(),
  ]);
  // An Owner's account cannot be deleted alone (the company would have nobody to run it).
  const ownerOf = ctx.memberships.find((m) => m.role === "owner")?.companyName ?? null;
  return (
    <PageContainer className="max-w-2xl">
      <PageHeader title={t("title")} description={t("description")} />
      <section aria-labelledby="avatar-title" className="glass-standard mb-6 rounded-2xl border px-5 py-8">
        <h2 id="avatar-title" className="text-center text-[15px] font-semibold tracking-tight">
          {tAvatar("title")}
        </h2>
        <p className="mx-auto mt-1 mb-8 max-w-sm text-center text-sm text-muted-foreground">{tAvatar("description")}</p>
        <AvatarStudio name={ctx.profile.fullName ?? ctx.user.email} currentUrl={ctx.profile.avatarUrl} credits={rate.credits} testMode={fakeProviderEnabled()} />
      </section>
      <PersonalMemory notes={notes ?? []} />
      <section aria-labelledby="consciousness-settings" className="glass-standard mb-6 flex flex-col gap-3 rounded-2xl border p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 id="consciousness-settings" className="text-[15px] font-semibold tracking-tight">
            {tImport("profileTitle")}
          </h2>
          <p className="text-sm text-muted-foreground">{tImport("profileBody")}</p>
        </div>
        <Button asChild variant="outline" size="sm" className="shrink-0">
          <Link href="/memory/import">{tImport("profileAction")}</Link>
        </Button>
      </section>
      <ProfileForms
        email={ctx.user.email}
        fullName={ctx.profile.fullName ?? ""}
        locale={(await getLocale()) as "fr" | "en"}
        jobTitle={card?.job_title ?? ""}
        expertise={(card?.expertise ?? []).join(", ")}
        optOut={card?.who_can_help_opt_out ?? false}
      />
      <div className="mt-6">
        <PasswordCard hasPassword={Boolean(ctx.profile.passwordSetAt)} needsCurrent={needsCurrent === true} />
        <TwoStepCard enabled={twoStep} required={ctx.isPlatformAdmin} />
      </div>
      <div className="mt-6">
        <AppearanceSettings />
      </div>
      {/* Vos données (Mission 07 part 2): a copy of everything that is the person's, or their account deleted. */}
      <section id="data" aria-labelledby="data-title" className="glass-standard mt-6 space-y-5 rounded-2xl border p-5">
        <div className="space-y-1">
          <h2 id="data-title" className="text-[15px] font-semibold tracking-tight">
            {tData("title")}
          </h2>
          <p className="text-sm text-muted-foreground">{tData("description")}</p>
        </div>
        <DataExportCard kind="personal" initial={latestExport} />
        <div className="border-t pt-5">
          <DeleteAccount email={ctx.user.email} twoStep={twoStep} ownerOf={ownerOf} />
        </div>
      </section>
    </PageContainer>
  );
}

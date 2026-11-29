import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireScope } from "@/lib/auth/guards";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { getCompany } from "@/modules/organizations/server/queries";
import { CompanyProfileForm } from "@/modules/organizations/ui/company-profile-form";
import { createClient } from "@/lib/supabase/server";
import { twoStepEnabled } from "@/modules/identity/server/two-step";
import { myLatestExport } from "@/modules/lifecycle/server/queries";
import { DataExportCard } from "@/modules/lifecycle/ui/data-export-card";
import { CompanyDeletion } from "@/modules/lifecycle/ui/company-deletion";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("adminNav");
  return { title: t("company") };
}

export default async function AdminCompanyPage() {
  const ctx = await requireScope("company");
  const t = await getTranslations("company");
  const tData = await getTranslations("dataRights");
  const owner = ctx.active.role === "owner";
  const supabase = await createClient();
  // The company's data (export, deletion) is the Owner's alone: an Admin with the "company" scope sees neither.
  const [company, latestExport, graceDays, twoStep] = await Promise.all([
    getCompany(ctx.active.companyId),
    owner ? myLatestExport(ctx.active.companyId, ctx.user.id, "company", supabase) : Promise.resolve(null),
    owner ? supabase.rpc("company_deletion_grace_days").then((r) => Number(r.data ?? 30)) : Promise.resolve(30),
    owner ? twoStepEnabled() : Promise.resolve(false),
  ]);
  if (!company) return null;
  return (
    <PageContainer className="max-w-2xl">
      <PageHeader title={t("title")} description={t("pageDescription")} />
      <Card>
        <CardContent>
          <CompanyProfileForm
            submitLabel={t("save")}
            initial={{
              name: company.name,
              industry: company.industry,
              sizeRange: company.size_range,
              website: company.website,
              description: company.description,
            }}
          />
        </CardContent>
      </Card>
      {owner ? (
        <section id="data" aria-labelledby="company-data-title" className="glass-standard mt-6 space-y-5 rounded-2xl border p-5">
          <div className="space-y-1">
            <h2 id="company-data-title" className="text-[15px] font-semibold tracking-tight">
              {tData("companyTitle")}
            </h2>
            <p className="text-sm text-muted-foreground">{tData("companyDescription")}</p>
          </div>
          <DataExportCard kind="company" initial={latestExport} />
          <div className="border-t pt-5">
            <CompanyDeletion companyName={company.name} dueAt={ctx.active.deletionDueAt ?? null} graceDays={graceDays} twoStep={twoStep} />
          </div>
        </section>
      ) : null}
    </PageContainer>
  );
}

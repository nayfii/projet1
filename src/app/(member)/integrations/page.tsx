import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireMember } from "@/lib/auth/guards";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { ComingSoon } from "@/components/ui/coming-soon";
import { isProviderId, PROVIDERS } from "@/modules/integrations/providers";
import { integrationsPageData } from "@/modules/integrations/server/queries";
import { ConnectResult, IntegrationsCatalog } from "@/modules/integrations/ui/catalog";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("integrations");
  return { title: t("title") };
}

const ERRORS = ["state", "denied", "forbidden", "exchange_failed", "not_configured", "no_key", "disabled", "deleting", "soon", "no_app", "not_found"] as const;

/**
 * Plugins (CLAUDE.md §12): the apps the company works with (Google, Microsoft, Slack, Notion, Canva),
 * connected in one click and used by the chat, Conscience and workflows. Our team sets each provider up
 * once in our console (Workspace → Plugins); until then its card says "Bientôt disponible".
 */
export default async function IntegrationsPage({ searchParams }: PageProps<"/integrations">) {
  const ctx = await requireMember();
  const params = await searchParams;
  const [t, data] = await Promise.all([getTranslations("integrations"), integrationsPageData(ctx)]);
  const connected = typeof params.connected === "string" && isProviderId(params.connected) ? PROVIDERS[params.connected].name : null;
  const error = typeof params.error === "string" ? ((ERRORS as readonly string[]).includes(params.error) ? params.error : "exchange_failed") : null;

  return (
    <PageContainer className="max-w-5xl">
      <PageHeader title={t("title")} description={t("description")} />
      {!data.ready ? (
        <div className="flex items-center gap-3 rounded-2xl border bg-card p-5 text-sm text-muted-foreground">
          <ComingSoon />
          {t("notReady")}
        </div>
      ) : (
        <div className="space-y-6">
          <ConnectResult connected={connected} error={error} />
          <IntegrationsCatalog availability={data.availability} connections={data.connections} canGovern={data.canGovern} requests={data.requests} />
        </div>
      )}
      {/* The page's largest text (a long note): it rises without fading, so the page counts as drawn at once (MOTION principle 6). */}
      {data.ready ? <p className="motion-rise mt-6 text-xs text-muted-foreground">{t("footer")}</p> : null}
    </PageContainer>
  );
}

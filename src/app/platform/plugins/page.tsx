import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requirePlatformAdmin } from "@/lib/auth/guards";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { pluginsSetupOverview } from "@/modules/integrations/server/provider-apps";
import { PluginsSetupManager } from "@/modules/integrations/ui/plugins-setup";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("platformNav");
  return { title: t("plugins") };
}

/**
 * Workspace → Plugins (CLAUDE.md §12): our team registers Cendr once with each provider (Google,
 * Microsoft, Slack, Notion, Canva) and enters the app here; customers then connect in one click.
 * No customer data, and no secret ever sent back to the browser.
 */
export default async function PlatformPluginsPage() {
  await requirePlatformAdmin();
  const t = await getTranslations("platformPlugins");
  const setup = await pluginsSetupOverview();
  if (!setup) notFound();
  return (
    <PageContainer className="max-w-4xl">
      <PageHeader title={t("title")} description={t("description")} />
      <PluginsSetupManager setup={setup} />
    </PageContainer>
  );
}

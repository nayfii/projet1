import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requirePlatformAdmin } from "@/lib/auth/guards";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { MotionPreview } from "@/modules/platform/ui/motion-preview";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("motionPreview");
  return { title: t("title") };
}

/** Our team's view of Cendr's motion system (docs/MOTION.md): every token and pattern, to replay. No customer data. */
export default async function PlatformMotionPage() {
  await requirePlatformAdmin();
  const t = await getTranslations("motionPreview");
  return (
    <PageContainer className="max-w-5xl">
      <PageHeader title={t("title")} description={t("description")} />
      <MotionPreview />
    </PageContainer>
  );
}

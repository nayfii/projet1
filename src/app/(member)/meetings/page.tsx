import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireMember } from "@/lib/auth/guards";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { listMeetings, transcriptionAvailability } from "@/modules/meetings/server/queries";
import { MeetingsList, NewMeetingButtons } from "@/modules/meetings/ui/meetings-home";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meetings");
  return { title: t("title") };
}

/**
 * Cendr Meeting (Mission 24): record a meeting here or import one; it is transcribed and summarised in
 * the background, then people ask about it in the chat. Lists what this person may read.
 */
export default async function MeetingsPage() {
  const ctx = await requireMember();
  const [t, meetings] = await Promise.all([getTranslations("meetings"), listMeetings(ctx)]);
  const availability = transcriptionAvailability();
  return (
    <PageContainer className="max-w-4xl">
      <PageHeader title={t("title")} description={t("description")} actions={<NewMeetingButtons availability={availability} />} />
      {availability === "missing" ? (
        <p role="note" className="mb-6 rounded-xl border bg-card px-4 py-3 text-[13px] text-muted-foreground">
          {t("noTranscription")}
        </p>
      ) : null}
      <MeetingsList meetings={meetings} />
    </PageContainer>
  );
}

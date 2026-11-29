import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireMember } from "@/lib/auth/guards";
import { PageContainer } from "@/components/ui/page-header";
import { getMeeting, linkTargets, shareTargets, transcriptionAvailability } from "@/modules/meetings/server/queries";
import { MeetingView } from "@/modules/meetings/ui/meeting-view";

export async function generateMetadata({ params }: PageProps<"/meetings/[id]">): Promise<Metadata> {
  const { id } = await params;
  const t = await getTranslations("meetings");
  const ctx = await requireMember();
  const meeting = /^[0-9a-f-]{36}$/i.test(id) ? await getMeeting(ctx, id) : null;
  return { title: meeting?.title ?? t("title") };
}

/** One meeting: recording controls (its creator, while it records), progress, report, transcript, questions. */
export default async function MeetingPage({ params }: PageProps<"/meetings/[id]">) {
  const ctx = await requireMember();
  const { id } = await params;
  // RLS returns nothing for a meeting the person may not read: a 404 that does not confirm it exists.
  const meeting = /^[0-9a-f-]{36}$/i.test(id) ? await getMeeting(ctx, id) : null;
  if (!meeting) notFound();
  const [targets, colleagues] = meeting.mine ? await Promise.all([linkTargets(ctx), shareTargets(ctx)]) : [{ clients: [], projects: [] }, []];
  return (
    <PageContainer className="max-w-4xl">
      <MeetingView meeting={meeting} availability={transcriptionAvailability()} targets={targets} colleagues={colleagues} />
    </PageContainer>
  );
}

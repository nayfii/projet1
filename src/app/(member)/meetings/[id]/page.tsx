import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireMember } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { PageContainer } from "@/components/ui/page-header";
import { meetingWriteOffers } from "@/modules/integrations/server/meeting-writes";
import {
  actionAssignees,
  getMeeting,
  linkTargets,
  listMeetings,
  logMeetingView,
  shareTargets,
  speakerSeparation,
  transcriptionAvailability,
} from "@/modules/meetings/server/queries";
import { MeetingView } from "@/modules/meetings/ui/meeting-view";

export async function generateMetadata({ params }: PageProps<"/meetings/[id]">): Promise<Metadata> {
  const { id } = await params;
  const t = await getTranslations("meetings");
  const ctx = await requireMember();
  const meeting = /^[0-9a-f-]{36}$/i.test(id) ? await getMeeting(ctx, id) : null;
  return { title: meeting?.title ?? t("title") };
}

/**
 * One meeting: recording controls (its creator, while it records), progress, report and its actions,
 * what to do after it (follow-up, next meeting, comparison), transcript with its speakers, questions.
 */
export default async function MeetingPage({ params }: PageProps<"/meetings/[id]">) {
  const ctx = await requireMember();
  const { id } = await params;
  // RLS returns nothing for a meeting the person may not read: a 404 that does not confirm it exists.
  const meeting = /^[0-9a-f-]{36}$/i.test(id) ? await getMeeting(ctx, id) : null;
  if (!meeting) notFound();
  const supabase = await createClient();
  const [targets, colleagues, assignees, others, offers] = await Promise.all([
    meeting.mine ? linkTargets(ctx) : { clients: [], projects: [] },
    meeting.mine ? shareTargets(ctx) : [],
    meeting.mine && meeting.report ? actionAssignees(meeting.id) : [],
    meeting.report ? listMeetings(ctx) : [],
    meeting.report ? meetingWriteOffers(supabase, ctx) : [],
    // Access audit: a colleague opening the meeting is logged (ids only, at most once an hour).
    meeting.mine ? null : logMeetingView(meeting.id),
  ]);
  const candidates = others.filter((m) => m.id !== meeting.id && m.hasReport).map((m) => ({ id: m.id, title: m.title, startedAt: m.startedAt }));
  return (
    <PageContainer className="max-w-4xl">
      <MeetingView
        meeting={meeting}
        availability={transcriptionAvailability()}
        separation={speakerSeparation()}
        targets={targets}
        colleagues={colleagues}
        assignees={assignees}
        candidates={candidates}
        offers={offers}
      />
    </PageContainer>
  );
}

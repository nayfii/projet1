import "server-only";
import type { UserClient } from "@/lib/supabase/server";
import { keywordQuery } from "@/modules/memory/keywords";
import type { KnowledgePassage } from "@/modules/memory/types";
import type { MeetingReport } from "../rules";

/**
 * A conversation about a meeting (Cendr Meeting, "Poser une question"): its transcript is a source the
 * AI reads at each answer, like a document the asker may read — through the same Source Proof, so an
 * answer links back to the passage it used. Read with the asker's own session (RLS: `can_read_meeting`);
 * in a group, only when every participant may read the meeting (`conversation_meeting`), otherwise
 * nothing is given and the answer says its context was limited.
 */

export type MeetingLink = { meetingId: string; readable: boolean };

/** The meeting this conversation asks about, if any (started with the turn's other reads). */
export async function readMeetingLink(supabase: UserClient, conversationId: string): Promise<MeetingLink | null> {
  const { data, error } = await supabase.rpc("conversation_meeting", { p_conversation: conversationId });
  // A database without Cendr Meeting yet: no meeting.
  if (error) return null;
  const row = data?.[0];
  return row?.meeting_id ? { meetingId: row.meeting_id, readable: row.readable === true } : null;
}

/** A short meeting is given whole; a longer one by the passages that hold the question's words. */
const WHOLE_CHARS = 12_000;
const WHOLE_PASSAGES = 20;
const FOUND = 8;
/** When no word matches (a "summarise it" question): its first passages, with the report. */
const OPENING = 4;

/**
 * The meeting's passages for this question: the transcript (whole when short, else what matches), then
 * its report. Numbered by the caller with the memory's passages, the meeting's first.
 */
export async function meetingKnowledge(
  supabase: UserClient,
  link: Promise<MeetingLink | null> | MeetingLink | null,
  query: string,
): Promise<{ passages: KnowledgePassage[]; limited: boolean }> {
  const found = await link;
  if (!found) return { passages: [], limited: false };
  if (!found.readable) return { passages: [], limited: true };
  const { data: meeting } = await supabase.from("meetings").select("id, title, started_at, report, status").eq("id", found.meetingId).maybeSingle();
  if (!meeting) return { passages: [], limited: true };

  type Row = { id: string; start_ms: number | null; approximate: boolean; speaker?: string | null; content: string };
  const { data: head, count } = await supabase
    .from("meeting_segments")
    .select("id, start_ms, approximate, speaker, content", { count: "exact" })
    .eq("meeting_id", meeting.id)
    .order("part_seq")
    .order("idx")
    .limit(WHOLE_PASSAGES + 1);
  let rows: Row[] = (head ?? []) as Row[];
  const whole = (count ?? rows.length) <= WHOLE_PASSAGES && rows.reduce((sum, r) => sum + r.content.length, 0) <= WHOLE_CHARS;
  if (!whole) {
    const keywords = keywordQuery(query);
    const { data: matched } = keywords
      ? await supabase.rpc("match_meeting_segments", { p_meeting: meeting.id, p_keywords: keywords, p_limit: FOUND })
      : { data: [] };
    rows = matched?.length ? (matched as Row[]) : rows.slice(0, OPENING);
    // Who said each passage found by its words (Mission 25: speakers).
    if (matched?.length) {
      const { data: speakers } = await supabase.from("meeting_segments").select("id, speaker").in("id", rows.map((r) => r.id));
      const by = new Map((speakers ?? []).map((s) => [s.id, s.speaker]));
      rows = rows.map((r) => ({ ...r, speaker: by.get(r.id) ?? null }));
    }
  }

  const base = {
    position: 0,
    documentId: null,
    spaceId: null,
    spaceKind: null,
    clientName: null,
    title: meeting.title,
    page: null,
    charStart: null,
    charEnd: null,
    sourceDate: meeting.started_at,
    reason: "search" as const,
  };
  const passages: KnowledgePassage[] = rows.map((r) => ({
    ...base,
    sourceType: "meeting_segment",
    id: r.id,
    // With its speaker when one is known, so "who said…?" can be answered from the passage itself.
    content: r.speaker ? `${r.speaker}: ${r.content}` : r.content,
    meeting: { id: meeting.id, segmentId: r.id, startMs: r.start_ms, approximate: r.approximate },
  }));
  const report = meeting.report as MeetingReport | null;
  if (report) {
    passages.push({
      ...base,
      sourceType: "meeting_segment",
      id: `report-${meeting.id}`,
      content: reportText(report),
      meeting: { id: meeting.id, segmentId: null, startMs: null, approximate: false },
    });
  }
  return { passages, limited: false };
}

/** The report as one passage (what the AI reads; the page shows it as sections). */
export function reportText(report: MeetingReport): string {
  return [
    report.summary,
    report.decisions.length ? `Decisions:\n${report.decisions.map((d) => `- ${d}`).join("\n")}` : "",
    report.actions.length ? `Actions:\n${report.actions.map((a) => `- ${a.action} (${a.owner ?? "?"}, ${a.due ?? "?"})`).join("\n")}` : "",
    report.questions.length ? `Open questions:\n${report.questions.map((q) => `- ${q}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 4000);
}
